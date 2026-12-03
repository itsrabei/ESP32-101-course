#include "Audio.h"
#include <ESP_I2S.h>
#include <math.h>
#include "config.h"
#include "Display.h"

namespace {

constexpr size_t WavHeaderBytes = 44;
constexpr size_t BlockFrames = 256;
constexpr size_t MaxRecordFrames = MaxRecordSeconds * MicSampleRate;
// ESP_I2S uses 6 DMA descriptors x 240 frames = 1440 frames; 7 blocks (1792 frames)
// flushes the entire DMA ring cleanly.
constexpr int DmaFlushBlocks = 7;

enum class AutoLatch : uint8_t { Unknown = 0, Left = 1, Right = 2 };

I2SClass micBus;
I2SClass speakerBus;
bool micOpen = false;
bool speakerOpen = false;

uint8_t *recordBuffer = nullptr;   // WAV header + PCM
uint8_t *ttsBuf = nullptr;
size_t ttsCap = 0;
uint8_t volumePercent = DEFAULT_VOLUME;
Audio::MicChannel channelMode = Audio::MicChannel::Auto;
AutoLatch autoLatch = AutoLatch::Unknown;

void putLe16(uint8_t *p, uint16_t v) { p[0] = v; p[1] = v >> 8; }
void putLe32(uint8_t *p, uint32_t v) {
  p[0] = v; p[1] = v >> 8; p[2] = v >> 16; p[3] = v >> 24;
}

void writeWavHeader(uint8_t *h, size_t dataBytes) {
  memcpy(h, "RIFF", 4);
  putLe32(h + 4, 36 + dataBytes);
  memcpy(h + 8, "WAVEfmt ", 8);
  putLe32(h + 16, 16);
  putLe16(h + 20, 1);                    // PCM
  putLe16(h + 22, 1);                    // mono
  putLe32(h + 24, MicSampleRate);
  putLe32(h + 28, MicSampleRate * 2);
  putLe16(h + 32, 2);
  putLe16(h + 34, 16);
  memcpy(h + 36, "data", 4);
  putLe32(h + 40, dataBytes);
}

bool ensureMicOpen() {
  if (micOpen) return true;
  micBus.setPort(I2S_NUM_0);
  micBus.setTimeout(500);
  micBus.setPins(MicClock, MicWs, -1, MicData);
  micOpen = micBus.begin(I2S_MODE_STD, MicSampleRate,
                         I2S_DATA_BIT_WIDTH_32BIT, I2S_SLOT_MODE_STEREO);
  return micOpen;
}

bool ensureSpeakerOpen(uint32_t sampleRate) {
  if (!speakerOpen) {
    speakerBus.setPort(I2S_NUM_1);
    speakerBus.setTimeout(500);
    speakerBus.setPins(SpeakerBclk, SpeakerWs, SpeakerData);
    speakerOpen = speakerBus.begin(I2S_MODE_STD, sampleRate,
                                   I2S_DATA_BIT_WIDTH_16BIT, I2S_SLOT_MODE_STEREO);
    return speakerOpen;
  }
  return speakerBus.configureTX(sampleRate, I2S_DATA_BIT_WIDTH_16BIT, I2S_SLOT_MODE_STEREO);
}

float calcAcRms(const int16_t *s, size_t n) {
  if (!n) return 0;
  int64_t sum = 0, sq = 0;
  for (size_t i = 0; i < n; ++i) { sum += s[i]; sq += int64_t(s[i]) * s[i]; }
  const double mean = double(sum) / n;
  const double var = double(sq) / n - mean * mean;
  return sqrt(var > 0.0 ? var : 0.0);
}

// Reads one block of stereo I2S data and extracts Left, Right, and selected mono channel.
// Uses a symmetric 3-state latch in Auto mode so silent pauses never flip channels
// and inject MEMS DC-offset clicks.
size_t readMicStereo(int16_t *monoOut, size_t frames, float &leftRms, float &rightRms) {
  static int32_t stereo[2 * BlockFrames];
  static int16_t leftBuf[BlockFrames];
  static int16_t rightBuf[BlockFrames];

  const size_t want = frames * 2 * sizeof(int32_t);
  const size_t got = micBus.readBytes(reinterpret_cast<char *>(stereo), want);
  if (got != want) return 0;

  for (size_t i = 0; i < frames; ++i) {
    leftBuf[i]  = static_cast<int16_t>(stereo[2 * i] >> 16);
    rightBuf[i] = static_cast<int16_t>(stereo[2 * i + 1] >> 16);
  }
  leftRms  = calcAcRms(leftBuf, frames);
  rightRms = calcAcRms(rightBuf, frames);

  bool useRight = false;
  if (channelMode == Audio::MicChannel::Right) {
    useRight = true;
  } else if (channelMode == Audio::MicChannel::Left) {
    useRight = false;
  } else {
    if (rightRms > 30.0f && rightRms > leftRms * 2.5f) autoLatch = AutoLatch::Right;
    else if (leftRms > 30.0f && leftRms > rightRms * 2.5f) autoLatch = AutoLatch::Left;

    if (autoLatch == AutoLatch::Right) useRight = true;
    else if (autoLatch == AutoLatch::Left) useRight = false;
    else useRight = (rightRms > leftRms * 1.5f);
  }

  if (monoOut) {
    memcpy(monoOut, useRight ? rightBuf : leftBuf, frames * sizeof(int16_t));
  }
  return frames;
}

// Removes DC offset and boosts quiet recordings without over-amplifying dead silence.
void normalise(int16_t *s, size_t n) {
  if (!n) return;
  int64_t sum = 0;
  for (size_t i = 0; i < n; ++i) sum += s[i];
  const int32_t dc = sum / int64_t(n);
  int32_t peak = 1;
  for (size_t i = 0; i < n; ++i) {
    const int32_t v = abs(int32_t(s[i]) - dc);
    if (v > peak) peak = v;
  }
  float gain = (peak > 80) ? (26000.0f / peak) : 1.0f;
  if (gain > 12.0f) gain = 12.0f;
  if (gain < 1.0f) gain = 1.0f;
  for (size_t i = 0; i < n; ++i) {
    int32_t v = lroundf((int32_t(s[i]) - dc) * gain);
    s[i] = constrain(v, -32767, 32767);
  }
}

void playTones(const uint16_t *freqs, const uint16_t *ms, size_t count) {
  size_t total = 0;
  for (size_t i = 0; i < count; ++i) total += TTS_SAMPLE_RATE * ms[i] / 1000;
  int16_t *buf = static_cast<int16_t *>(ps_malloc(total * sizeof(int16_t)));
  if (!buf) return;
  size_t pos = 0;
  for (size_t t = 0; t < count; ++t) {
    const size_t n = TTS_SAMPLE_RATE * ms[t] / 1000;
    for (size_t i = 0; i < n; ++i) {
      const size_t edge = min(i, n - 1 - i);
      const float env = min(edge, size_t{200}) / 200.0f;
      buf[pos++] = freqs[t] == 0 ? 0 :
        int16_t(8500 * env * sinf(2.0f * PI * freqs[t] * i / TTS_SAMPLE_RATE));
    }
  }
  Audio::play(buf, total, TTS_SAMPLE_RATE);
  free(buf);
}

}  // namespace

namespace Audio {

bool begin() {
  pinMode(AmpEnable, OUTPUT);
  digitalWrite(AmpEnable, LOW);
  pinMode(TalkButton, INPUT_PULLUP);

  if (!psramFound()) return false;
  recordBuffer = static_cast<uint8_t *>(
    ps_malloc(WavHeaderBytes + MaxRecordFrames * sizeof(int16_t)));
  ttsCap = MaxTtsSeconds * TTS_SAMPLE_RATE * sizeof(int16_t);
  ttsBuf = static_cast<uint8_t *>(ps_malloc(ttsCap));
  if (!recordBuffer || !ttsBuf) return false;

  // Pre-allocate both I2S DMA buses in internal DMA SRAM at boot before Wi-Fi/TLS
  // starts, keeping MEMS MicClock continuous (zero wake-up transient) and avoiding
  // mid-session DMA fragmentation.
  if (!ensureMicOpen()) {
    Serial.println("WARN: microphone I2S init deferred.");
  }
  if (!ensureSpeakerOpen(TTS_SAMPLE_RATE)) {
    Serial.println("WARN: speaker I2S init deferred.");
  }
  return true;
}

bool talkPressed() { return digitalRead(TalkButton) == LOW; }

bool record(StopMode mode, const uint8_t *&wav, size_t &wavBytes, uint32_t pressStartedMs) {
  int16_t *pcm = reinterpret_cast<int16_t *>(recordBuffer + WavHeaderBytes);
  if (!ensureMicOpen()) {
    Serial.println("ERROR: microphone initialization failed.");
    return false;
  }

  // Drain stale frames already buffered in the continuous RX DMA ring (< 3 ms).
  float lRms = 0, rRms = 0;
  for (int i = 0; i < DmaFlushBlocks; ++i) {
    if (!readMicStereo(pcm, BlockFrames, lRms, rRms)) break;
  }

  bool holdMode = (mode == StopMode::ButtonSmart && talkPressed());
  Serial.println(holdMode
    ? "Listening... (hold BOOT while speaking, or release quickly for hands-free)"
    : "Listening... (speak now)");

  const uint32_t recordStart = millis();
  const uint32_t tapRef = pressStartedMs ? pressStartedMs : recordStart;
  uint32_t lastVoice = 0;
  uint32_t releasedAt = 0;
  bool heardSpeech = false;
  float noiseFloor = float(MinSpeechRms) / SpeechOverNoise;
  float peakRms = 0;
  size_t frames = 0;
  size_t firstVoiceFrame = 0;
  size_t voiceEndFrame = 0;
  bool ok = true;

  while (frames + BlockFrames <= MaxRecordFrames) {
    if (!readMicStereo(pcm + frames, BlockFrames, lRms, rRms)) {
      Serial.println("ERROR: incomplete microphone data.");
      ok = false;
      break;
    }
    const float rms = calcAcRms(pcm + frames, BlockFrames);
    if (rms > peakRms) peakRms = rms;
    Display::setAudioLevel(uint8_t(constrain(int(rms / 32.0f), 0, 100)));
    frames += BlockFrames;
    const uint32_t now = millis();

    if (rms < noiseFloor) {
      noiseFloor = 0.8f * noiseFloor + 0.2f * rms;
    } else if (!heardSpeech && rms < float(MinSpeechRms) * 1.5f) {
      noiseFloor = 0.95f * noiseFloor + 0.05f * rms;
    }
    const float threshold = max(float(MinSpeechRms), min(noiseFloor * SpeechOverNoise, 900.0f));

    if (rms > threshold) {
      if (!heardSpeech) firstVoiceFrame = frames - BlockFrames;
      voiceEndFrame = frames;
      heardSpeech = true;
      lastVoice = now;
    }

    if (holdMode) {
      if (!talkPressed()) {
        // Short tap (< TapThresholdMs from physical button press): hands-free mode!
        if (uint32_t(now - tapRef) < TapThresholdMs) {
          holdMode = false;
          Serial.println("Button tapped -> hands-free mode (stops automatically after you pause).");
        } else {
          if (!releasedAt) releasedAt = now;
          if (uint32_t(now - releasedAt) > 150) break;   // capture trailing consonant
        }
      } else {
        releasedAt = 0;
      }
    } else {
      // In hands-free silence mode, pressing BOOT again stops recording immediately.
      if (uint32_t(now - recordStart) > 450 && talkPressed()) {
        while (talkPressed()) delay(10);
        break;
      }
      if (heardSpeech && uint32_t(now - lastVoice) > SilenceStopMs) break;
      if (!heardSpeech && uint32_t(now - recordStart) > NoSpeechTimeoutMs) break;
    }
  }
  Display::setAudioLevel(0);

  if (!ok) return false;

  // Accept deliberate hold (>= 0.45 s) even on soft whispers, as long as peakRms > dead zero.
  const bool deliberateHold = holdMode && (frames >= (MicSampleRate * 9) / 20) && (peakRms >= 55.0f);
  if ((!heardSpeech && !deliberateHold) || frames < MicSampleRate / 3) {
    Serial.printf("No speech detected (peak RMS %.0f, ch %s). Speak closer or run 'meter'.\n",
                  peakRms, micChannelName());
    return false;
  }

  if (!holdMode && heardSpeech) {
    constexpr size_t padding = MicSampleRate / 5;
    const size_t start = firstVoiceFrame > padding ? firstVoiceFrame - padding : 0;
    const size_t end = min(frames, voiceEndFrame + padding);
    frames = end - start;
    if (start) memmove(pcm, pcm + start, frames * sizeof(*pcm));
  }
  normalise(pcm, frames);
  wavBytes = WavHeaderBytes + frames * sizeof(int16_t);
  writeWavHeader(recordBuffer, frames * sizeof(int16_t));
  wav = recordBuffer;
  Serial.printf("Captured %.1f s of audio (peak RMS %.0f, mic %s).\n",
                float(frames) / MicSampleRate, peakRms, micChannelName());
  return true;
}

void meter(uint32_t seconds) {
  if (!ensureMicOpen()) {
    Serial.println("ERROR: microphone initialization failed.");
    return;
  }
  int16_t block[BlockFrames];
  float dl = 0, dr = 0;
  for (int i = 0; i < DmaFlushBlocks; ++i) readMicStereo(block, BlockFrames, dl, dr);

  Serial.printf("Mic levels for %u s (mode: %s, floor: %d):\n",
                unsigned(seconds), micChannelName(), int(MinSpeechRms));
  const size_t blocksPerPrint = MicSampleRate / 2 / BlockFrames;
  for (uint32_t n = 0; n < seconds * 2; ++n) {
    float lAcc = 0, rAcc = 0;
    for (size_t b = 0; b < blocksPerPrint; ++b) {
      float l = 0, r = 0;
      if (!readMicStereo(block, BlockFrames, l, r)) break;
      lAcc += l;
      rAcc += r;
    }
    const int lLvl = int(lAcc / blocksPerPrint);
    const int rLvl = int(rAcc / blocksPerPrint);
    const int best = max(lLvl, rLvl);
    Serial.printf("L:%5d  R:%5d  [%s] |", lLvl, rLvl, micChannelName());
    for (int i = 0; i < min(best / 80, 50); ++i) Serial.print('#');
    Serial.println();
  }
}

bool play(const int16_t *samples, size_t frames, uint32_t sampleRate) {
  if (!ensureSpeakerOpen(sampleRate)) {
    Serial.println("ERROR: speaker initialization failed.");
    return false;
  }

  static int16_t stereo[2 * BlockFrames];
  memset(stereo, 0, sizeof(stereo));
  bool ok = speakerBus.write(reinterpret_cast<uint8_t *>(stereo), sizeof(stereo)) == sizeof(stereo);
  if (ok) {
    digitalWrite(AmpEnable, HIGH);
    delay(15);
    const int32_t vol = volumePercent;
    for (size_t off = 0; off < frames; off += BlockFrames) {
      const size_t count = min(BlockFrames, frames - off);
      int32_t blockPeak = 0;
      for (size_t i = 0; i < count; ++i) {
        const int32_t raw = samples[off + i];
        const int32_t a = abs(raw);
        if (a > blockPeak) blockPeak = a;
        const int16_t s = int16_t(raw * vol / 100);
        stereo[2 * i] = s;
        stereo[2 * i + 1] = s;
      }
      Display::setAudioLevel(uint8_t(constrain(int(blockPeak / 190), 0, 100)));
      const size_t bytes = count * 2 * sizeof(int16_t);
      if (speakerBus.write(reinterpret_cast<uint8_t *>(stereo), bytes) != bytes) {
        ok = false;
        break;
      }
      // Pressing the talk button after 0.5 s of speech interrupts the answer.
      if (frames > sampleRate && off > sampleRate / 2 && talkPressed()) {
        Serial.println("[audio] interrupted by button.");
        while (talkPressed()) delay(10);
        break;
      }
    }
  }
  memset(stereo, 0, sizeof(stereo));
  for (int b = 0; ok && b < DmaFlushBlocks; ++b) {
    speakerBus.write(reinterpret_cast<uint8_t *>(stereo), sizeof(stereo));
  }
  digitalWrite(AmpEnable, LOW);
  Display::setAudioLevel(0);
  if (!ok) Serial.println("ERROR: speaker data transfer failed.");
  return ok;
}

uint8_t *ttsBuffer() { return ttsBuf; }
size_t ttsCapacity() { return ttsCap; }

void chimeReaction(uint8_t mood) {
  // Happy arpeggio, playful wink, warm love chord played in sequence, sleepy descent.
  static const uint16_t notes[][3] = {
    {523, 659, 784}, {880, 0, 1175}, {440, 554, 659}, {392, 330, 262}
  };
  static const uint16_t durations[][3] = {
    {65, 65, 120}, {60, 35, 80}, {95, 100, 150}, {90, 110, 170}
  };
  if (mood < 1 || mood > 4 || volumePercent == 0) return;
  playTones(notes[mood - 1], durations[mood - 1], 3);
}

void chimeListening() {
  const uint16_t f[] = {660, 990};
  const uint16_t d[] = {40, 55};
  playTones(f, d, 2);
}

void chimeThinking() {
  const uint16_t f[] = {880};
  const uint16_t d[] = {35};
  playTones(f, d, 1);
}

void chimeError() {
  const uint16_t f[] = {400, 0, 300};
  const uint16_t d[] = {100, 30, 160};
  playTones(f, d, 3);
}

void setVolume(uint8_t p) { volumePercent = min<uint8_t>(p, 100); }
uint8_t volume() { return volumePercent; }

void cycleMicChannel() {
  if (channelMode == MicChannel::Auto) channelMode = MicChannel::Left;
  else if (channelMode == MicChannel::Left) channelMode = MicChannel::Right;
  else channelMode = MicChannel::Auto;
}

MicChannel micChannel() { return channelMode; }

const char *micChannelName() {
  if (channelMode == MicChannel::Left) return "left";
  if (channelMode == MicChannel::Right) return "right";
  if (autoLatch == AutoLatch::Right) return "auto(right)";
  if (autoLatch == AutoLatch::Left) return "auto(left)";
  return "auto";
}

}  // namespace Audio

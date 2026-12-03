#include <Arduino.h>
#include <ESP_I2S.h>
#include <math.h>

#ifndef CONFIG_IDF_TARGET_ESP32S3
#error "Select ESP32S3 Dev Module."
#endif

#if !ARDUINO_USB_CDC_ON_BOOT
#error "Enable Tools > USB CDC On Boot and upload again."
#endif

constexpr int SpeakerBclk = 15;
constexpr int SpeakerWs = 16;
constexpr int SpeakerData = 7;
constexpr int AmpEnable = 17;

// Candidate microphone pins for this board revision.
constexpr int MicClock = 5;
constexpr int MicWs = 4;
constexpr int MicData = 6;

constexpr uint32_t SampleRate = 16000;
constexpr size_t BlockFrames = 128;
constexpr size_t RecordingFrames = 5 * SampleRate;
constexpr size_t NoteFrames = SampleRate / 4;

// Previous melody amplitude was 8000.
constexpr int16_t MelodyAmplitude = 16000;

constexpr uint16_t MaryNotes[] = {
  330, 294, 262, 294, 330, 330, 330, 0,
  294, 294, 294, 0, 330, 392, 392, 0,
  330, 294, 262, 294, 330, 330, 330, 330,
  294, 294, 330, 294, 262, 262
};

bool micRight = false;
bool menuShown = false;
String command;
bool commandOverflow = false;

void showHelp() {
  Serial.println();
  Serial.println("XH-S3E AUDIO TEST");
  Serial.println("record / r  - Record 5 seconds and replay");
  Serial.println("play   / p  - Play melody once");
  Serial.println("meter  / m  - Check microphone levels");
  Serial.println("channel/ c  - Switch microphone channel");
  Serial.println("help        - Show this menu");
  Serial.println("Select New Line, enter a command, then Send.");
  Serial.println("Ready.");
}

int16_t melodySample(size_t frame) {
  const uint16_t frequency = MaryNotes[frame / NoteFrames];
  const size_t position = frame % NoteFrames;
  const size_t soundingFrames = NoteFrames - 480;

  if (frequency == 0 || position >= soundingFrames) {
    return 0;
  }

  const size_t edge = min(position, soundingFrames - position);
  const float envelope = min(edge, size_t{128}) / 128.0f;

  return static_cast<int16_t>(
    MelodyAmplitude * envelope *
    sinf(2.0f * PI * frequency * position / SampleRate)
  );
}

bool playAudio(const int16_t *recording, size_t frames) {
  I2SClass speaker;
  speaker.setTimeout(500);
  speaker.setPins(SpeakerBclk, SpeakerWs, SpeakerData);

  if (!speaker.begin(
        I2S_MODE_STD, SampleRate,
        I2S_DATA_BIT_WIDTH_16BIT, I2S_SLOT_MODE_STEREO)) {
    Serial.println("ERROR: speaker initialization failed.");
    return false;
  }

  int16_t stereo[2 * BlockFrames] = {};
  bool success =
    speaker.write(stereo, sizeof(stereo)) == sizeof(stereo);

  if (success) {
    digitalWrite(AmpEnable, HIGH);
    delay(20);

    for (size_t offset = 0; offset < frames; offset += BlockFrames) {
      const size_t count = min(BlockFrames, frames - offset);

      for (size_t i = 0; i < count; ++i) {
        // Previous voice playback divided each sample by two.
        // Full-amplitude playback doubles that previous signal level.
        const int16_t sample = recording
          ? recording[offset + i]
          : melodySample(offset + i);

        stereo[2 * i] = sample;
        stereo[2 * i + 1] = sample;
      }

      const size_t bytes = count * 2 * sizeof(int16_t);

      if (speaker.write(stereo, bytes) != bytes) {
        success = false;
        break;
      }

      delay(1);
    }
  }

  // Drain queued audio before muting the amplifier.
  memset(stereo, 0, sizeof(stereo));

  if (success) {
    for (int block = 0; block < 20; ++block) {
      if (speaker.write(stereo, sizeof(stereo)) != sizeof(stereo)) {
        success = false;
        break;
      }
    }
  }

  digitalWrite(AmpEnable, LOW);
  speaker.end();

  if (!success) {
    Serial.println("ERROR: speaker data transfer failed.");
  }

  return success;
}

void captureAudio(bool replay) {
  int16_t *recording = nullptr;

  if (replay) {
    recording = static_cast<int16_t *>(
      malloc(RecordingFrames * sizeof(int16_t))
    );

    if (!recording) {
      Serial.println("ERROR: insufficient memory for 5 seconds.");
      return;
    }
  }

  I2SClass mic;
  mic.setTimeout(500);
  mic.setPins(MicClock, MicWs, -1, MicData);

  if (!mic.begin(
        I2S_MODE_STD, SampleRate,
        I2S_DATA_BIT_WIDTH_32BIT, I2S_SLOT_MODE_STEREO)) {
    Serial.println("ERROR: microphone initialization failed.");
    free(recording);
    return;
  }

  Serial.printf(
    "%s Selected channel: %s.\n",
    replay ? "Speak now. Recording for 5 seconds."
           : "Speak now. Checking levels for 5 seconds.",
    micRight ? "right" : "left"
  );

  const uint32_t started = millis();
  size_t captured = 0;
  size_t measured = 0;
  int64_t sum[2] = {};
  int64_t squares[2] = {};
  int32_t stereo[2 * BlockFrames];
  bool success = true;

  while (captured < RecordingFrames) {
    if (millis() - started > 8000) {
      Serial.println("ERROR: microphone capture took too long.");
      success = false;
      break;
    }

    const size_t frames = min(
      BlockFrames, RecordingFrames - captured
    );
    const size_t requestedBytes = frames * 2 * sizeof(int32_t);

    const size_t bytes = mic.readBytes(
      reinterpret_cast<char *>(stereo), requestedBytes
    );

    if (bytes != requestedBytes) {
      Serial.println("ERROR: incomplete microphone data.");
      success = false;
      break;
    }

    for (size_t i = 0; i < frames; ++i) {
      for (size_t slot = 0; slot < 2; ++slot) {
        const int32_t sample = stereo[2 * i + slot] >> 16;

        sum[slot] += sample;
        squares[slot] += static_cast<int64_t>(sample) * sample;

        if (recording && slot == static_cast<size_t>(micRight)) {
          recording[captured + i] = static_cast<int16_t>(sample);
        }
      }
    }

    captured += frames;
    measured += frames;

    if (!replay &&
        (measured >= SampleRate / 2 || captured == RecordingFrames)) {
      double rms[2];

      for (size_t slot = 0; slot < 2; ++slot) {
        const double mean = static_cast<double>(sum[slot]) / measured;
        const double variance =
          static_cast<double>(squares[slot]) / measured - mean * mean;

        rms[slot] = sqrt(max(0.0, variance));
        sum[slot] = 0;
        squares[slot] = 0;
      }

      Serial.printf("Left: %.1f   Right: %.1f\n", rms[0], rms[1]);
      measured = 0;
    }

    delay(1);
  }

  mic.end();

  if (success && replay) {
    Serial.println("Recording complete. Playing your voice...");
    success = playAudio(recording, captured);
  }

  free(recording);

  if (success) {
    Serial.println("Done. Ready.");
  }
}

void handleCommand(String text) {
  text.trim();
  text.toLowerCase();

  if (text.isEmpty()) {
    return;
  }

  if (text == "help" || text == "h" || text == "?") {
    showHelp();
  } else if (text == "record" || text == "r") {
    captureAudio(true);
  } else if (text == "meter" || text == "m") {
    captureAudio(false);
  } else if (text == "play" || text == "p") {
    Serial.println("Playing melody...");

    const size_t frames =
      sizeof(MaryNotes) / sizeof(MaryNotes[0]) * NoteFrames;

    if (playAudio(nullptr, frames)) {
      Serial.println("Done. Ready.");
    }
  } else if (text == "channel" || text == "c") {
    micRight = !micRight;
    Serial.printf(
      "Recording channel changed to %s.\n",
      micRight ? "right" : "left"
    );
  } else {
    Serial.println("Unknown command. Enter help.");
  }
}

void setup() {
  pinMode(AmpEnable, OUTPUT);
  digitalWrite(AmpEnable, LOW);

  Serial.begin(115200);
  command.reserve(40);
}

void loop() {
  // Show the menu once when the USB monitor first connects.
  if (!menuShown && Serial) {
    showHelp();
    menuShown = true;
  }

  while (Serial.available()) {
    const char character = static_cast<char>(Serial.read());

    if (character == '\n' || character == '\r') {
      if (commandOverflow) {
        Serial.println("Command too long. Enter help.");
      } else {
        handleCommand(command);
      }

      command = "";
      commandOverflow = false;
    } else if (!commandOverflow) {
      if (command.length() >= 40) {
        commandOverflow = true;
      } else {
        command += character;
      }
    }
  }

  delay(5);
}
#pragma once
#include <Arduino.h>

namespace Audio {

enum class StopMode {
  ButtonSmart,     // hold BOOT to push-to-talk, OR tap BOOT (<450ms) for hands-free silence stop
  Silence          // record until the speaker stops talking
};

enum class MicChannel {
  Auto,            // automatically pick and latch Left or Right based on active signal
  Left,
  Right
};

// Allocates PSRAM buffers and opens persistent I2S0 (mic) + I2S1 (speaker) DMA buses.
bool begin();

// Records speech. `pressStartedMs` (optional) is millis() when BOOT was first pressed
// so TapThresholdMs is measured accurately across the start chime.
bool record(StopMode mode, const uint8_t *&wav, size_t &wavBytes, uint32_t pressStartedMs = 0);

// Prints BOTH Left and Right microphone levels for tuning.
void meter(uint32_t seconds);

// Plays 16-bit mono PCM through the persistent speaker I2S bus.
bool play(const int16_t *samples, size_t frames, uint32_t sampleRate);

// Buffer used for spoken answers (MaxTtsSeconds of TTS audio).
uint8_t *ttsBuffer();
size_t ttsCapacity();

void chimeReaction(uint8_t mood);
void chimeListening();
void chimeThinking();
void chimeError();

void setVolume(uint8_t percent);
uint8_t volume();

void cycleMicChannel();
MicChannel micChannel();
const char *micChannelName();

bool talkPressed();

}  // namespace Audio

#pragma once
#include <Arduino.h>

namespace Display {

enum class State : uint8_t {
  Booting,
  Connecting,
  Idle,
  Listening,      // recording user speech (live mic equalizer)
  Processing,     // uploading / transcribing audio
  Thinking,       // AI reasoning / generating answer
  Searching,      // live You.com web search
  Synthesizing,   // generating spoken voice audio (TTS)
  Speaking,       // answering aloud (real-time lip-sync) or muted text answer
  Error           // transient error expression
};

// Persistent small HUD indicator shown when an API call had a problem;
// automatically clears as soon as that service succeeds again.
enum class ApiIssue : uint8_t {
  None = 0,
  AuthKey,        // 400/401/403 API key or permission error -> [!KEY]
  Quota,          // 429 rate limit / quota exceeded         -> [!QTA]
  ApiDown,        // 5xx / timeout / connection error        -> [!API]
  TtsError,       // TTS speech synthesis failed             -> [!TTS]
  SearchError     // You.com web search failed               -> [!WEB]
};

// Auto-detects the 1.3" I2C OLED on IO41/IO42 (and IO8/IO9) and starts
// a ~30 FPS background animation task on Core 0.
bool begin();

// Thread-safe, non-blocking state & indicator updates.
void setState(State state, const char *subtitle = nullptr);
State state();
// 0=Mochi, 1=Pixel Cat, 2=Astro. Preview does not invoke audio or network.
void setCharacter(uint8_t character);
uint8_t cycleCharacter();
bool isPixelCat();
// Random temporary reaction; returns 0 if busy, 1..4 for the selected mood.
uint8_t react();
// expression: 0=auto, 1=happy, 2=wink, 3=love, 4=sleepy (idle only).
void preview(State state, uint8_t expression = 0, const char *subtitle = nullptr);

// Sets or clears the persistent small API alert badge in the top HUD bar.
void setApiIssue(ApiIssue issue);
void clearChatApiIssues();
void clearApiIssue(ApiIssue issue);
ApiIssue apiIssue();

// Live 0..100 audio energy from mic (Listening) or speaker (Speaking lip-sync).
void setAudioLevel(uint8_t level);

// Updates mute badge and optionally flashes a volume bar overlay for 1.8 s.
void setVolumeOverlay(uint8_t volumePercent, bool muted, bool showPopup);

// Runtime OLED controls ("oled", "oled flip", "oled driver", "oled scan", "oled scan txrx").
bool ready();
bool toggleFlip();
bool toggleDriver();
bool rescan(bool includeTxRx = false);
String statusText();

}  // namespace Display

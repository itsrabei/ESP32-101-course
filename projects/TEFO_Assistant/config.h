#pragma once
// =====================================================================
//  TEFO Assistant - user configuration
//  Edit this file to personalise TEFO. Keys/passwords go in secrets.h.
// =====================================================================

// ---------- Identity ----------
#define ASSISTANT_NAME     "TEFO"
#define OWNER_NAME         "my friend"          // what TEFO calls you, e.g. "Ahmad"
#define OWNER_LOCATION     "Hebron, Palestine"  // default place for weather / local questions
#define EMERGENCY_NUMBERS  "in Palestine: 100 for police, 101 for Red Crescent ambulance, 102 for civil defense and fire"

// POSIX timezone string for Palestine (Asia/Hebron: UTC+2 winter, UTC+3 summer)
#define TIMEZONE_POSIX     "EET-2EEST,M3.5.6/2,M10.4.6/2"

// ---------- AI models (Google Gemini, verified live) ----------
// Primary fast models + automatic fallback chains in Gemini.cpp if a model hits 503/429.
#define GEMINI_CHAT_MODEL  "gemini-3.1-flash-lite"      // ~1.1s audio + chat + web-search tools
#define GEMINI_TTS_MODEL   "gemini-3.8-flash-lite-tts"  // ~3.0s natural English & Arabic speech
// Voices: Puck (upbeat), Kore (firm), Charon, Fenrir, Aoede, Zephyr, Leda, Orus ...
#define GEMINI_TTS_VOICE   "Puck"
#define TTS_SAMPLE_RATE    24000      // Default PCM rate when TTS returns raw L16 (WAV headers auto-parsed)

// ---------- Behaviour ----------
#define HISTORY_TURNS      6          // remembered exchanges (user+assistant pairs)
#define MAX_TOOL_ROUNDS    3          // max web searches per question
#define SEARCH_RESULTS     5          // You.com results per search
#define MAX_REPLY_TOKENS   700
#define DEFAULT_VOLUME     100        // 0..100 %

// ---------- Audio Pins (XH-S3E board, verified by XH_S3E_Audio_Test) ----------
constexpr int SpeakerBclk = 15;
constexpr int SpeakerWs   = 16;
constexpr int SpeakerData = 7;
constexpr int AmpEnable   = 17;

constexpr int MicClock    = 5;
constexpr int MicWs       = 4;
constexpr int MicData     = 6;

constexpr int CharacterButton = 40;  // onboard +, active LOW
constexpr int CharacterLedPin = 48;  // XH-S3E-AI onboard WS2812 data
constexpr int ReactionButton  = 39;  // onboard -, active LOW
constexpr int TalkButton  = 0;        // BOOT button, LOW when pressed

// ---------- 1.3" I2C OLED Display (Robot Face) ----------
// XH-S3E-AI V1.0 has dedicated silkscreened OLED I2C pins: IO41 (SDA) & IO42 (SCL)!
// Using IO41/IO42 is cleaner than TX/RX (no boot serial chatter). Display::begin()
// probes IO41/IO42 first (both orders), then falls back to TX(43)/RX(44).
constexpr int OledDefaultSda   = 41;      // Board "IO41" (SDA) -> OLED SDA
constexpr int OledDefaultScl   = 42;      // Board "IO42" (SCL) -> OLED SCK/SCL
constexpr uint32_t OledBusHz   = 400000;  // 400 kHz fast I2C for smooth ~30 FPS face
constexpr bool OledStartSh1106 = true;    // true = 1.3" SH1106 (04_OLED_1_3inch), false = SSD1306
constexpr bool OledFlip180     = false;   // toggle anytime with Serial command: "oled flip"

// ---------- Recording ----------
constexpr uint32_t MicSampleRate      = 16000;
constexpr uint32_t MaxRecordSeconds   = 12;
constexpr uint32_t TapThresholdMs     = 450;   // release BOOT within 450 ms -> hands-free silence mode
constexpr uint32_t SilenceStopMs      = 1300;  // auto mode: stop after this much silence
constexpr uint32_t NoSpeechTimeoutMs  = 6500;  // auto mode: give up if nobody speaks
constexpr int32_t  MinSpeechRms       = 180;   // speech threshold floor (see "meter" command)
constexpr float    SpeechOverNoise    = 2.6f;  // speech must exceed noise floor by this factor
constexpr uint32_t MaxTtsSeconds      = 60;    // longest spoken answer kept in PSRAM

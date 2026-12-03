// =====================================================================
//  TEFO - personal AI voice assistant for the XH-S3E (ESP32-S3) board
//
//  Tap BOOT (hands-free) or hold BOOT (push-to-talk), or type in Serial Monitor.
//  Brain + voice: Google Gemini.   Live web search: You.com.
//  Display: 1.3" I2C OLED (SH1106 / SSD1306) interactive robot face on IO41/IO42.
//
//  Arduino IDE settings (Tools menu):
//    Board ............ ESP32S3 Dev Module
//    USB CDC On Boot .. Enabled
//    Flash Size ....... 16MB (128Mb)
//    Partition Scheme . 16M Flash (3MB APP/9.9MB FATFS)
//    PSRAM ............ OPI PSRAM
//  Libraries: ArduinoJson (v7), U8g2
// =====================================================================
#include <Arduino.h>
#include <WiFi.h>
#include <time.h>
#include "config.h"
#include "secrets.h"
#include "Audio.h"
#include "Display.h"
#include "FaceInteraction.h"
#include "Gemini.h"
#include "YouSearch.h"

#ifndef CONFIG_IDF_TARGET_ESP32S3
#error "Select Tools > Board > ESP32S3 Dev Module."
#endif
#if !ARDUINO_USB_CDC_ON_BOOT
#error "Enable Tools > USB CDC On Boot and upload again."
#endif
#ifndef BOARD_HAS_PSRAM
#error "Enable Tools > PSRAM > OPI PSRAM (the board is N16R8)."
#endif

// Give loopTask 20 KB stack (default is 8 KB) for nested Gemini -> YouSearch -> Mbed TLS 3.6
SET_LOOP_TASK_STACK_SIZE(20 * 1024);

String line;
bool speechEnabled = true;
bool menuShown = false;
bool ntpConfigured = false;
FaceInteraction::Button characterKey, reactionKey;
const char *const CharacterNames[] = {"Mochi", "Pixel Cat", "Astro"};
const char *const MoodNames[] = {"Busy", "Happy", "Wink", "Love", "Sleepy"};
void nextCharacter() {
  Serial.printf("[face] Character: %s\n",
                CharacterNames[Display::cycleCharacter()]);
}
void randomReaction() {
  const uint8_t mood = Display::react();
  Serial.printf("[face] Reaction: %s\n", MoodNames[mood]);
  if (speechEnabled && mood) Audio::chimeReaction(mood);
}
void resetFaceButtons() {
  const uint32_t now = millis();
  characterKey.reset(digitalRead(CharacterButton) == LOW, now);
  reactionKey.reset(digitalRead(ReactionButton) == LOW, now);
}
void pollFaceButtons() {
  const uint32_t now = millis();
  if (characterKey.update(digitalRead(CharacterButton) == LOW, now))
    nextCharacter();
  if (reactionKey.update(digitalRead(ReactionButton) == LOW, now))
    randomReaction();
}

void showHelp() {
  Serial.println();
  Serial.println("=========== " ASSISTANT_NAME " personal assistant ===========");
  Serial.println("Tap BOOT once (hands-free) OR hold BOOT while speaking (push-to-talk).");
  Serial.println("Press BOOT while TEFO is talking to interrupt.");
  Serial.println("Or type any question and press Enter. Commands:");
  Serial.println("  talk / t        listen now (stops automatically when you pause)");
  Serial.println("  reset           forget the conversation");
  Serial.println("  volume <0-100>  speaker volume");
  Serial.println("  voice <name>    Puck, Kore, Charon, Fenrir, Aoede, Zephyr, Leda...");
  Serial.println("  mute            toggle spoken answers (text only)");
  Serial.println("  mic             cycle microphone channel: auto -> left -> right");
  Serial.println("  meter           show live Left & Right microphone levels");
  Serial.println("  oled            show OLED status (oled scan | oled scan txrx | oled flip | oled driver)");
  Serial.println("  face <mode>     boot | connect | idle | listen | proc | think | search | voice | speak | error");
  Serial.println("  + button: next character | - button: random reaction");
  Serial.println("  face next / face react   test the two buttons without hardware");
  Serial.println("  face <mood>     happy | wink | love | sleepy (idle expressions)");
  Serial.println("  face style <name>  mochi | cat | astro");
  Serial.println("  search <query>  raw You.com search test");
  Serial.println("  status          WiFi, OLED, time, memory and settings");
  Serial.println("  help            this menu");
  Serial.println("==================================================");
}

bool keyMissing(const char *key) {
  return !key || !*key || strncmp(key, "YOUR_", 5) == 0;
}

void ensureNtpStarted() {
  if (!ntpConfigured && WiFi.status() == WL_CONNECTED) {
    configTzTime(TIMEZONE_POSIX, "pool.ntp.org", "time.google.com");
    ntpConfigured = true;
  }
}

bool ensureWifi() {
  if (WiFi.status() == WL_CONNECTED) {
    ensureNtpStarted();
    return true;
  }
  if (keyMissing(WIFI_SSID)) {
    Serial.println("ERROR: set WIFI_SSID / WIFI_PASSWORD in secrets.h");
    Display::setState(Display::State::Error, "Set WiFi in secrets.h");
    return false;
  }
  Display::setState(Display::State::Connecting, "WiFi: " WIFI_SSID);
  Serial.printf("Connecting to WiFi \"%s\"", WIFI_SSID);
  WiFi.persistent(false);
  WiFi.mode(WIFI_STA);
  WiFi.setSleep(false);
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  const uint32_t t0 = millis();
  while (WiFi.status() != WL_CONNECTED && uint32_t(millis() - t0) < 15000) {
    delay(250);
    Serial.print('.');
  }
  Serial.println();
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("ERROR: WiFi connection failed. Check 2.4 GHz network & password.");
    Display::setState(Display::State::Error, "WiFi failed");
    return false;
  }
  Serial.printf("WiFi OK, IP %s, RSSI %d dBm\n",
                WiFi.localIP().toString().c_str(), WiFi.RSSI());
  ensureNtpStarted();
  Display::setState(Display::State::Idle);
  return true;
}

void sayReply(const String &reply) {
  Serial.printf("\n%s: %s\n\n", ASSISTANT_NAME, reply.c_str());
  if (!speechEnabled) {
    Display::setState(Display::State::Speaking, reply.c_str());
    return;
  }
  Display::setState(Display::State::Synthesizing);
  const int16_t *pcm = nullptr;
  size_t frames = 0;
  uint32_t sampleRate = TTS_SAMPLE_RATE;
  if (Gemini::speak(reply, pcm, frames, sampleRate)) {
    Display::setState(Display::State::Speaking);
    Audio::play(pcm, frames, sampleRate);
    Display::setState(Display::State::Idle);
  } else {
    Serial.printf("Voice unavailable: %s\n", Gemini::lastError().c_str());
    Display::setState(Display::State::Error, "TTS voice error");
    Audio::chimeError();
  }
}

bool readyForAi() {
  if (keyMissing(GEMINI_API_KEY)) {
    Serial.println("ERROR: set GEMINI_API_KEY in secrets.h");
    Display::setApiIssue(Display::ApiIssue::AuthKey);
    Display::setState(Display::State::Error, "Missing API key");
    return false;
  }
  return ensureWifi();
}

void handleVoice(Audio::StopMode mode, uint32_t pressStartedMs = 0) {
  if (!readyForAi()) { Audio::chimeError(); return; }
  Display::setState(Display::State::Listening);
  Audio::chimeListening();

  const uint8_t *wav = nullptr;
  size_t wavBytes = 0;
  if (!Audio::record(mode, wav, wavBytes, pressStartedMs)) {
    Display::setState(Display::State::Error, "Didn't catch that");
    Audio::chimeError();
    return;
  }

  Serial.println("Processing & thinking...");
  Display::setState(Display::State::Processing);
  Audio::chimeThinking();
  String heard, reply;
  if (!Gemini::ask(wav, wavBytes, "", heard, reply)) {
    Serial.printf("ERROR: %s\n", Gemini::lastError().c_str());
    Display::setState(Display::State::Error, "API problem");
    Audio::chimeError();
    return;
  }
  if (heard.length()) Serial.printf("You said: %s\n", heard.c_str());
  sayReply(reply);
  Serial.println("Ready.");
}

void handleText(const String &text) {
  if (!readyForAi()) return;
  Serial.printf("You: %s\nThinking...\n", text.c_str());
  Display::setState(Display::State::Thinking);
  String heard, reply;
  if (!Gemini::ask(nullptr, 0, text, heard, reply)) {
    Serial.printf("ERROR: %s\n", Gemini::lastError().c_str());
    Display::setState(Display::State::Error, "API problem");
    Audio::chimeError();
    return;
  }
  sayReply(reply);
  Serial.println("Ready.");
}

void showStatus() {
  Serial.printf("Location: %s\n", OWNER_LOCATION);
  Serial.printf("WiFi: %s", WiFi.status() == WL_CONNECTED ? "connected" : "offline");
  if (WiFi.status() == WL_CONNECTED) Serial.printf(" (%s, %d dBm)", WIFI_SSID, WiFi.RSSI());
  Serial.println();
  Serial.printf("OLED: %s\n", Display::statusText().c_str());
  const time_t now = time(nullptr);
  Serial.printf("Time: %s", now > 1700000000 ? ctime(&now) : "not synced yet\n");
  Serial.printf("SRAM: %lu free (max block %lu), PSRAM: %lu free\n",
                (unsigned long)ESP.getFreeHeap(),
                (unsigned long)ESP.getMaxAllocHeap(),
                (unsigned long)ESP.getFreePsram());
  Serial.printf("Volume %u%%, voice %s, speech %s, mic %s, memory %u turns\n",
                Audio::volume(), Gemini::voice().c_str(), speechEnabled ? "on" : "off",
                Audio::micChannelName(), unsigned(Gemini::historySize()));
  Serial.printf("Primary models: %s / %s (+ auto fallback)\n",
                GEMINI_CHAT_MODEL, GEMINI_TTS_MODEL);
}

void handleOledCommand(String sub) {
  sub.trim();
  sub.toLowerCase();
  if (sub == "flip") {
    const bool flipped = Display::toggleFlip();
    Serial.printf("OLED rotation: %s\n", flipped ? "180 deg" : "0 deg");
  } else if (sub == "driver") {
    const bool sh = Display::toggleDriver();
    Serial.printf("OLED driver switched to %s\n", sh ? "SH1106 (1.3\")" : "SSD1306");
  } else if (sub == "scan") {
    Display::rescan(false);
    Serial.printf("OLED: %s\n", Display::statusText().c_str());
  } else if (sub == "scan txrx") {
    Display::rescan(true);
    Serial.printf("OLED: %s\n", Display::statusText().c_str());
  } else {
    Serial.printf("OLED: %s\n", Display::statusText().c_str());
    Serial.println("Subcommands: oled scan | oled scan txrx | oled flip | oled driver");
  }
}

void handleFacePreview(String mood) {
  mood.trim();
  mood.toLowerCase();
  if (mood == "next") {
    nextCharacter();
    return;
  }
  if (mood == "react") {
    randomReaction();
    return;
  }
  if (mood == "style mochi" || mood == "style cat" || mood == "style astro") {
    Display::setCharacter(mood == "style cat"     ? 1
                          : mood == "style astro" ? 2
                                                  : 0);
  } else if (mood == "boot")
    Display::preview(Display::State::Booting);
  else if (mood == "connect")
    Display::preview(Display::State::Connecting);
  else if (mood == "idle")
    Display::preview(Display::State::Idle);
  else if (mood == "listen")
    Display::preview(Display::State::Listening);
  else if (mood == "proc" || mood == "process")
    Display::preview(Display::State::Processing);
  else if (mood == "think")
    Display::preview(Display::State::Thinking);
  else if (mood == "search")
    Display::preview(Display::State::Searching);
  else if (mood == "voice" || mood == "synth")
    Display::preview(Display::State::Synthesizing);
  else if (mood == "speak")
    Display::preview(Display::State::Speaking);
  else if (mood == "error")
    Display::preview(Display::State::Error);
  else if (mood == "happy")
    Display::preview(Display::State::Idle, 1);
  else if (mood == "wink")
    Display::preview(Display::State::Idle, 2);
  else if (mood == "love")
    Display::preview(Display::State::Idle, 3);
  else if (mood == "sleepy")
    Display::preview(Display::State::Idle, 4);
  else {
    Serial.println("Unknown face command. Type help.");
    return;
  }
  Serial.printf("Face preview: %s\n", mood.c_str());
}

bool parseVolumeArg(String arg, uint8_t &outVol) {
  arg.trim();
  if (arg.isEmpty()) return false;
  for (size_t i = 0; i < arg.length(); ++i) {
    if (!isdigit(static_cast<unsigned char>(arg[i]))) return false;
  }
  const long val = arg.toInt();
  if (val < 0 || val > 100) return false;
  outVol = uint8_t(val);
  return true;
}

bool isValidSingleWord(const String &s) {
  if (s.length() < 2 || s.length() > 20) return false;
  for (size_t i = 0; i < s.length(); ++i) {
    if (!isalpha(static_cast<unsigned char>(s[i]))) return false;
  }
  return true;
}

void handleLine(String text) {
  text.trim();
  if (text.isEmpty()) return;
  String cmd = text;
  cmd.toLowerCase();

  uint8_t parsedVol = 0;
  String voiceCandidate = cmd.startsWith("voice ") ? text.substring(6) : "";
  voiceCandidate.trim();

  if (cmd == "help" || cmd == "?") {
    showHelp();
  } else if (cmd == "talk" || cmd == "t") {
    handleVoice(Audio::StopMode::Silence);
  } else if (cmd == "reset") {
    Gemini::clearHistory();
    Serial.println("Conversation memory cleared.");
  } else if (cmd == "volume") {
    Serial.printf("Current volume: %u%% (use 'volume 0-100' to change)\n", Audio::volume());
  } else if (cmd.startsWith("volume ") && parseVolumeArg(text.substring(7), parsedVol)) {
    Audio::setVolume(parsedVol);
    Display::setVolumeOverlay(Audio::volume(), !speechEnabled, true);
    Serial.printf("Volume %u%%\n", Audio::volume());
    Audio::chimeThinking();
  } else if (cmd.startsWith("voice ") && isValidSingleWord(voiceCandidate)) {
    voiceCandidate.toLowerCase();
    voiceCandidate[0] = toupper(voiceCandidate[0]);
    Gemini::setVoice(voiceCandidate);
    Serial.printf("Voice set to %s\n", voiceCandidate.c_str());
  } else if (cmd == "mute") {
    speechEnabled = !speechEnabled;
    Display::setVolumeOverlay(Audio::volume(), !speechEnabled, true);
    Serial.printf("Spoken answers %s\n", speechEnabled ? "ON" : "OFF");
  } else if (cmd == "mic") {
    Audio::cycleMicChannel();
    Serial.printf("Microphone channel mode: %s\n", Audio::micChannelName());
  } else if (cmd == "meter") {
    Audio::meter(5);
  } else if (cmd == "oled" || cmd.startsWith("oled ")) {
    handleOledCommand(cmd.length() > 4 ? text.substring(5) : "");
  } else if (cmd.startsWith("face ")) {
    handleFacePreview(text.substring(5));
  } else if (cmd.startsWith("search ")) {
    if (ensureWifi()) {
      Display::setState(Display::State::Searching, text.substring(7).c_str());
      Serial.println(YouSearch::search(text.substring(7), SEARCH_RESULTS));
      Display::setState(Display::State::Idle);
    }
  } else if (cmd == "status") {
    showStatus();
  } else {
    handleText(text);
  }
}

void setup() {
  Serial.begin(115200);
  line.reserve(512);
  pinMode(CharacterButton, INPUT_PULLUP);
  pinMode(ReactionButton, INPUT_PULLUP);

  Display::begin();
  Display::setVolumeOverlay(DEFAULT_VOLUME, false, false);

  if (!Audio::begin()) {
    Display::setState(Display::State::Error, "Enable OPI PSRAM!");
    while (true) {
      Serial.println("FATAL: PSRAM not available. Set Tools > PSRAM > OPI PSRAM.");
      delay(3000);
    }
  }
  if (ensureWifi()) {
    Audio::chimeListening();
  }
  resetFaceButtons();
}

void loop() {
  if (!menuShown && Serial) {
    delay(200);
    showHelp();
    showStatus();
    menuShown = true;
  }

  ensureNtpStarted();

  while (Serial.available()) {
    const char c = Serial.read();
    if (c == '\n' || c == '\r') {
      if (line.length()) { handleLine(line); resetFaceButtons(); }
      line = "";
    } else if (line.length() < 500) {
      line += c;
    }
  }

  if (Audio::talkPressed()) {
    const uint32_t pressedAt = millis();
    delay(25);                                   // debounce
    if (Audio::talkPressed()) {
      handleVoice(Audio::StopMode::ButtonSmart, pressedAt);
      while (Audio::talkPressed()) delay(10);    // ensure released
      resetFaceButtons();
    }
  }

  pollFaceButtons();

  // Background Wi-Fi watchdog: if connection drops, trigger non-blocking reconnect
  // every 12 s while the OLED shows the [!W] offline indicator.
  static uint32_t lastReconnectAttempt = 0;
  if (WiFi.status() != WL_CONNECTED && !keyMissing(WIFI_SSID) &&
      uint32_t(millis() - lastReconnectAttempt) > 12000) {
    lastReconnectAttempt = millis();
    WiFi.reconnect();
  }

  delay(5);
}

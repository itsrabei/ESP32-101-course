#include "Display.h"
#include <Wire.h>
#include <U8g2lib.h>
#include <WiFi.h>
#include <math.h>
#include <time.h>
#include "config.h"
#include "FaceArt.h"
#include "FaceInteraction.h"
#include <esp_random.h>

namespace {

struct PinPair {
  int sda;
  int scl;
  const char *label;
  bool isTxRx;
};

// Boot scan checks dedicated IO41/IO42 (both orders) and IO8/IO9 without touching
// UART0 TX(43)/RX(44). "oled scan txrx" also probes TX(43)/RX(44) on demand.
constexpr PinPair Candidates[] = {
  {OledDefaultSda, OledDefaultScl, "IO41=SDA, IO42=SCL", false},
  {OledDefaultScl, OledDefaultSda, "IO42=SDA, IO41=SCL", false},
  {8,  9,  "IO8=SDA, IO9=SCL",   false},
  {43, 44, "TX(43)=SDA, RX(44)=SCL", true},
  {44, 43, "RX(44)=SDA, TX(43)=SCL", true}
};

U8G2 *oled = nullptr;
SemaphoreHandle_t oledMutex = nullptr;
TaskHandle_t taskHandle = nullptr;
portMUX_TYPE stateMux = portMUX_INITIALIZER_UNLOCKED;

bool isReady = false;
bool useSh1106 = OledStartSh1106;
bool flip180 = OledFlip180;
int activeSda = -1;
int activeScl = -1;
uint8_t activeAddr = 0x3C;
const char *activeLabel = "none";

volatile Display::State currentState = Display::State::Booting;
volatile Display::ApiIssue currentApiIssue = Display::ApiIssue::None;
volatile uint8_t audioLevel = 0;
volatile uint8_t cachedVolume = DEFAULT_VOLUME;
volatile bool cachedMuted = false;
volatile uint32_t volumePopupUntil = 0;
volatile bool volumePopupActive = false;
volatile uint32_t errorHoldUntil = 0;
volatile bool errorHoldActive = false;
volatile bool everConnectedWifi = false;
char subtitleBuf[48] = "";

// State timing and character preferences are guarded by stateMux.
FaceArt::Canvas faceCanvas;
int faceStyle = 0;
int faceExpression = 0;
FaceInteraction::Mood idleMood;
bool facePreview = false;
uint32_t stateStartedMs = 0;
int smoothAudio = 0;
uint32_t lastRssiMs = 0;
int cachedRssi = -60;
uint32_t lastClockMs = 0;
char cachedClock[8] = "";

// Copies only clean printable ASCII into dst (26 chars fit the shared 3x5 font).
// Returns false if `src` is empty or contains UTF-8 non-ASCII (e.g. Arabic), avoiding mojibake.
bool makeSafeAsciiSubtitle(const char *src, char *dst, size_t maxChars) {
  dst[0] = '\0';
  if (!src || !*src) return false;
  size_t j = 0;
  for (size_t i = 0; src[i] != '\0' && j < maxChars; ++i) {
    const uint8_t c = static_cast<uint8_t>(src[i]);
    if (c >= 0x80) {
      dst[0] = '\0';
      return false;
    }
    if (c >= 32 && c <= 126) dst[j++] = char(c);
  }
  dst[j] = '\0';
  return j > 0;
}

bool probeBus(int sda, int scl, uint8_t &foundAddr) {
  Wire.end();
  if (!Wire.begin(sda, scl, 100000)) return false;
  delay(8);
  for (uint8_t addr = 0x3C; addr <= 0x3D; ++addr) {
    Wire.beginTransmission(addr);
    if (Wire.endTransmission() == 0) {
      foundAddr = addr;
      Wire.end();
      return true;
    }
  }
  Wire.end();
  return false;
}

bool initDriver(int sda, int scl, uint8_t addr) {
  if (oled) {
    delete oled;
    oled = nullptr;
  }
  Wire.end();   // ensure clean bus state before U8g2 calls Wire.begin(sda, scl)
  const u8g2_cb_t *rot = flip180 ? U8G2_R2 : U8G2_R0;
  if (useSh1106) {
    oled = new U8G2_SH1106_128X64_NONAME_F_HW_I2C(rot, U8X8_PIN_NONE, scl, sda);
  } else {
    oled = new U8G2_SSD1306_128X64_NONAME_F_HW_I2C(rot, U8X8_PIN_NONE, scl, sda);
  }
  if (!oled) return false;
  oled->setI2CAddress(addr << 1);
  oled->setBusClock(OledBusHz);
  oled->begin();
  oled->setContrast(255);
  return true;
}

bool detectAndInit(bool includeTxRx) {
  for (const PinPair &c : Candidates) {
    if (c.isTxRx && !includeTxRx) continue;
    uint8_t addr = 0x3C;
    if (probeBus(c.sda, c.scl, addr)) {
      if (initDriver(c.sda, c.scl, addr)) {
        activeSda = c.sda;
        activeScl = c.scl;
        activeAddr = addr;
        activeLabel = c.label;
        isReady = true;
        Serial.printf("[oled] %s ready at 0x%02X (%s)\n",
                      useSh1106 ? "SH1106 1.3\"" : "SSD1306",
                      activeAddr, activeLabel);
        return true;
      }
    }
  }
  isReady = false;
  Serial.println("[oled] No OLED detected on IO41/42. Run 'oled scan' (or 'oled scan txrx') after wiring.");
  return false;
}

// Render the same bit-packed framebuffer as the standalone HTML simulator.
void updateCharacterLed(Display::State state, int expression, int level, bool muted, uint32_t elapsed) {
  uint8_t red = 0, green = 0, blue = 0;
  if (state == Display::State::Speaking && !muted) {
    green = level / 3;
    blue = level / 2;
  } else if (state == Display::State::Idle && expression != FaceArt::Auto) {
    const uint8_t glow = 10 + FaceArt::tri(elapsed, 1400, 24);
    switch (expression) {
      case FaceArt::Happy: red = glow; green = glow / 2; break;
      case FaceArt::Wink: green = glow; break;
      case FaceArt::Love: red = glow; blue = glow / 3; break;
      case FaceArt::Sleepy: red = glow / 4; blue = glow / 2; break;
    }
  }
  static uint32_t previous = UINT32_MAX;
  const uint32_t color = (uint32_t(red) << 16) | (uint32_t(green) << 8) | blue;
  if (color != previous) {
    rgbLedWrite(CharacterLedPin, red, green, blue);
    previous = color;
  }
}

void updateAndRenderFrame() {
  const uint32_t now = millis();
  const bool wifiOk = WiFi.status() == WL_CONNECTED;
  if (wifiOk) {
    everConnectedWifi = true;
    if (!lastRssiMs || uint32_t(now - lastRssiMs) >= 2000) {
      cachedRssi = WiFi.RSSI();
      lastRssiMs = now ? now : 1;
    }
  }
  if (!lastClockMs || uint32_t(now - lastClockMs) >= 500) {
    lastClockMs = now ? now : 1;
    const time_t epoch = time(nullptr);
    if (epoch > 1700000000) {
      struct tm local;
      localtime_r(&epoch, &local);
      snprintf(cachedClock, sizeof(cachedClock), "%02d:%02d", local.tm_hour,
               local.tm_min);
    } else
      cachedClock[0] = '\0';
  }
  Display::State st;
  Display::ApiIssue issue;
  uint8_t raw, vol;
  bool muted, popup, preview;
  int style, expression;
  uint32_t elapsed;
  char sub[48];
  portENTER_CRITICAL(&stateMux);
  if ((currentState == Display::State::Speaking && !facePreview && subtitleBuf[0] &&
       int32_t(now - stateStartedMs) >= 2160) ||
      (currentState == Display::State::Error && errorHoldActive &&
       int32_t(now - errorHoldUntil) >= 0)) {
    currentState = Display::State::Idle;
    subtitleBuf[0] = '\0';
    errorHoldActive = false;
    stateStartedMs = now;
    idleMood.reset(now);
  }
  if (volumePopupActive && int32_t(now - volumePopupUntil) >= 0)
    volumePopupActive = false;
  st = currentState;
  issue = currentApiIssue;
  raw = audioLevel;
  vol = cachedVolume;
  muted = cachedMuted;
  popup = volumePopupActive;
  preview = facePreview;
  style = faceStyle;
  expression = faceExpression;
  if (st == Display::State::Idle && expression == 0)
    expression = idleMood.tick(now);
  elapsed = int32_t(now - stateStartedMs) < 0 ? 0 : now - stateStartedMs;
  memcpy(sub, subtitleBuf, sizeof(sub));
  portEXIT_CRITICAL(&stateMux);
  if (preview &&
      (st == Display::State::Speaking || st == Display::State::Listening))
    raw = uint8_t((elapsed % 1100 < 170) ? 0
                                         : 15 + FaceArt::tri(elapsed, 310, 80));
  if (st != Display::State::Speaking && st != Display::State::Listening)
    smoothAudio = 0;
  else {
    const int diff = int(raw) - smoothAudio;
    smoothAudio += diff > 0 ? (diff + 1) / 2 : (diff - 3) / 4;
  }
  updateCharacterLed(st, expression, smoothAudio, muted, elapsed);
  if (!isReady || !oled) return;
  char safe[27];
  if (!makeSafeAsciiSubtitle(sub, safe, 26) && st == Display::State::Speaking && sub[0])
    strcpy(safe, "Full reply on Serial");
  const int bars = cachedRssi > -58   ? 4
                   : cachedRssi > -68 ? 3
                   : cachedRssi > -78 ? 2
                                      : 1;
  FaceArt::Input in = {style,      int(st),
                       expression, smoothAudio,
                       elapsed,    wifiOk,
                       muted,      int(issue),
                       bars,       cachedClock,
                       safe,       vol,
                       popup,      !wifiOk && everConnectedWifi};
  FaceArt::render(faceCanvas, in);
  oled->clearBuffer();
  oled->setDrawColor(1);
  oled->drawXBM(0, 0, 128, 64, faceCanvas.pixels);
  oled->sendBuffer();
}

void oledTask(void *) {
  while (true) {
    if (xSemaphoreTake(oledMutex, pdMS_TO_TICKS(50)) == pdTRUE) {
      updateAndRenderFrame();
      xSemaphoreGive(oledMutex);
    }
    vTaskDelay(pdMS_TO_TICKS(30));   // Delay after transfer; actual FPS depends on I2C.
  }
}

}  // namespace

namespace Display {

bool begin() {
  if (!oledMutex) oledMutex = xSemaphoreCreateMutex();
  if (!oledMutex) return false;
  idleMood.seed(esp_random());
  setState(State::Booting, "Waking up...");
  const bool found = detectAndInit(false);
  if (found && oled) {
    updateAndRenderFrame();
  }
  if (!taskHandle) {
    // 6144-byte stack provides ample headroom for I2C HAL error logging & TZ formatting
    xTaskCreatePinnedToCore(oledTask, "tefo_oled", 6144, nullptr, 1, &taskHandle, 0);
  }
  return found;
}

void setState(State s, const char *subtitle) {
  portENTER_CRITICAL(&stateMux);
  currentState = s;
  stateStartedMs = millis();
  facePreview = false; faceExpression = 0; audioLevel = 0;
  if(s==State::Idle) idleMood.reset(stateStartedMs);
  if (s == State::Error) {
    errorHoldUntil = millis() + 3000;
    errorHoldActive = true;
  } else {
    errorHoldActive = false;
  }
  if (subtitle) {
    strncpy(subtitleBuf, subtitle, sizeof(subtitleBuf) - 1);
    subtitleBuf[sizeof(subtitleBuf) - 1] = '\0';
  } else {
    subtitleBuf[0] = '\0';
  }
  portEXIT_CRITICAL(&stateMux);
}

State state() { return currentState; }

bool isPixelCat() {
  portENTER_CRITICAL(&stateMux);
  const bool selected = faceStyle == FaceArt::Cat;
  portEXIT_CRITICAL(&stateMux);
  return selected;
}

uint8_t cycleCharacter() {
  portENTER_CRITICAL(&stateMux);
  faceStyle=(faceStyle+1)%3;
  uint8_t selected=faceStyle;
  portEXIT_CRITICAL(&stateMux);
  return selected;
}

uint8_t react() {
  const uint32_t now = millis();
  portENTER_CRITICAL(&stateMux);
  uint8_t selected = 0;
  if (currentState == State::Idle || facePreview) {
    currentState = State::Idle;
    facePreview = false;
    faceExpression = 0;
    stateStartedMs = now;
    errorHoldActive = false;
    audioLevel = 0;
    subtitleBuf[0] = 0;
    volumePopupActive = false;
    selected = idleMood.react(now);
  }
  portEXIT_CRITICAL(&stateMux);
  return selected;
}

void setCharacter(uint8_t character) {
  portENTER_CRITICAL(&stateMux);
  faceStyle = character <= 2 ? character : 0;
  portEXIT_CRITICAL(&stateMux);
}
void preview(State s, uint8_t expression, const char *subtitle) {
  setState(s, subtitle);
  portENTER_CRITICAL(&stateMux);
  facePreview = true;
  faceExpression = expression <= 4 ? expression : 0;
  errorHoldActive = false; // manually selected error remains until another mode
  portEXIT_CRITICAL(&stateMux);
}

void setApiIssue(ApiIssue issue) {
  portENTER_CRITICAL(&stateMux);
  currentApiIssue = issue;
  portEXIT_CRITICAL(&stateMux);
}

void clearChatApiIssues() {
  portENTER_CRITICAL(&stateMux);
  if (currentApiIssue == ApiIssue::AuthKey ||
      currentApiIssue == ApiIssue::Quota ||
      currentApiIssue == ApiIssue::ApiDown) {
    currentApiIssue = ApiIssue::None;
  }
  portEXIT_CRITICAL(&stateMux);
}

void clearApiIssue(ApiIssue issue) {
  portENTER_CRITICAL(&stateMux);
  if (currentApiIssue == issue) currentApiIssue = ApiIssue::None;
  portEXIT_CRITICAL(&stateMux);
}

ApiIssue apiIssue() { return currentApiIssue; }

void setAudioLevel(uint8_t level) {
  portENTER_CRITICAL(&stateMux);
  audioLevel = (level > 100) ? 100 : level;
  portEXIT_CRITICAL(&stateMux);
}

void setVolumeOverlay(uint8_t volumePercent, bool muted, bool showPopup) {
  portENTER_CRITICAL(&stateMux);
  cachedVolume = volumePercent;
  cachedMuted = muted;
  if (showPopup) {
    volumePopupUntil = millis() + 1800;
    volumePopupActive = true;
  }
  portEXIT_CRITICAL(&stateMux);
}

bool ready() { return isReady; }

bool toggleFlip() {
  if (!oledMutex || xSemaphoreTake(oledMutex, pdMS_TO_TICKS(300)) != pdTRUE) return flip180;
  flip180 = !flip180;
  if (isReady && oled) oled->setDisplayRotation(flip180 ? U8G2_R2 : U8G2_R0);
  xSemaphoreGive(oledMutex);
  return flip180;
}

bool toggleDriver() {
  if (!oledMutex || xSemaphoreTake(oledMutex, pdMS_TO_TICKS(300)) != pdTRUE) return useSh1106;
  useSh1106 = !useSh1106;
  if (isReady) initDriver(activeSda, activeScl, activeAddr);
  xSemaphoreGive(oledMutex);
  return useSh1106;
}

bool rescan(bool includeTxRx) {
  if (!oledMutex || xSemaphoreTake(oledMutex, pdMS_TO_TICKS(500)) != pdTRUE) return false;
  const bool ok = detectAndInit(includeTxRx);
  xSemaphoreGive(oledMutex);
  return ok;
}

String statusText() {
  if (!isReady) {
    return "not detected (wire VCC->3V3, GND->GND, SDA->IO41, SCK->IO42, then run 'oled scan')";
  }
  char buf[104];
  snprintf(buf, sizeof(buf), "%s at 0x%02X (%s, flip %s)",
           useSh1106 ? "SH1106 1.3\"" : "SSD1306",
           activeAddr, activeLabel, flip180 ? "180" : "0");
  return String(buf);
}

}  // namespace Display

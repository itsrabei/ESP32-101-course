#include <SPI.h>
#include <Adafruit_GFX.h>
#include <Adafruit_ST7789.h>
#include "ChapterLogo.h"

Adafruit_ST7789 tft(14, 27, 33); // CS, DC, RES
constexpr uint16_t Red = 0xD103;
constexpr uint16_t Trace = 0x52AB;
constexpr uint32_t BlackDuration = 1600;
constexpr uint32_t WhiteDuration = 1200;
constexpr int CanvasWidth = 224;
constexpr int FieldY = 160;
constexpr int FieldHeight = 112;
GFXcanvas16 animation(CanvasWidth, FieldHeight);
bool lightBackground = false;
uint32_t backgroundChangedAt = 0;

struct Point {
  int16_t x;
  int16_t y;
};

const Point upperTrace[] = {{8, 12}, {44, 12}, {62, 26}, {162, 26},
                            {180, 12}, {215, 12}};
const Point lowerTrace[] = {{8, 60}, {44, 60}, {62, 46}, {162, 46},
                            {180, 60}, {215, 60}};

uint16_t blend565(uint16_t fg, uint16_t bg, uint8_t num, uint8_t den) {
  const uint8_t rFg = (fg >> 11) & 0x1F;
  const uint8_t gFg = (fg >> 5) & 0x3F;
  const uint8_t bFg = fg & 0x1F;
  const uint8_t rBg = (bg >> 11) & 0x1F;
  const uint8_t gBg = (bg >> 5) & 0x3F;
  const uint8_t bBg = bg & 0x1F;

  const uint8_t r = (rFg * num + rBg * (den - num)) / den;
  const uint8_t g = (gFg * num + gBg * (den - num)) / den;
  const uint8_t b = (bFg * num + bBg * (den - num)) / den;
  return (r << 11) | (g << 5) | b;
}

void centreText(Adafruit_GFX &gfx, int width, const char *label, int y,
                uint8_t size, uint16_t colour) {
  gfx.setTextSize(size);
  gfx.setTextColor(colour);
  gfx.setCursor((width - static_cast<int>(strlen(label)) * 6 * size) / 2, y);
  gfx.print(label);
}

void drawBackground(uint16_t background, uint16_t foreground) {
  // Fill around the logo card and the buffered animation area.
  tft.fillRect(0, 0, 240, 8, background);
  tft.fillRect(0, 8, 8, 264, background);
  tft.fillRect(232, 8, 8, 264, background);
  tft.fillRect(8, 130, CanvasWidth, FieldY - 130, background);
  tft.fillRect(0, FieldY + FieldHeight, 240, 280 - FieldY - FieldHeight, background);
  centreText(tft, tft.width(), "ESP32 101", 135, 3, foreground);
}

int16_t traceYAt(const Point (&path)[6], int16_t x) {
  for (int i = 0; i < 5; ++i) {
    if (x <= path[i + 1].x) {
      return path[i].y + (x - path[i].x) * (path[i + 1].y - path[i].y) /
                             (path[i + 1].x - path[i].x);
    }
  }
  return path[5].y;
}

int16_t drawTrace(const Point (&path)[6], uint16_t phase, uint16_t colour,
                  uint16_t background, bool forward) {
  animation.fillCircle(path[0].x, path[0].y, 3, Trace);
  animation.fillCircle(path[5].x, path[5].y, 3, Trace);
  for (int i = 0; i < 5; ++i) {
    animation.drawLine(path[i].x, path[i].y, path[i + 1].x, path[i + 1].y, Trace);
  }

  const int span = path[5].x - path[0].x + 1;
  const int headOffset = forward ? (phase % span) : (span - 1 - (phase % span));
  const int dir = forward ? -1 : 1;

  // Draw 4-point comet tail from oldest to head so head renders on top.
  static constexpr uint8_t radii[4] = {4, 3, 2, 1};
  static constexpr uint8_t weights[4] = {4, 3, 2, 1};
  for (int t = 3; t >= 0; --t) {
    const int offset = (headOffset + dir * t * 6 + span) % span;
    const int16_t x = path[0].x + offset;
    const int16_t y = traceYAt(path, x);
    const uint16_t dotColour =
        (t == 0) ? colour : blend565(colour, background, weights[t], 4);
    animation.fillCircle(x, y, radii[t], dotColour);
  }
  return path[0].x + headOffset;
}

void drawBusTraces() {
  animation.drawLine(18, 36, 86, 36, Trace);
  animation.fillCircle(18, 36, 3, Trace);
  animation.drawLine(138, 36, 206, 36, Trace);
  animation.fillCircle(206, 36, 3, Trace);
}

void drawChip(bool pulseActive, bool ledOn, bool lightBg) {
  const uint16_t pinColour = lightBg ? 0x4208 : 0xBDF7;
  for (int i = 0; i < 4; ++i) {
    const int16_t py = 22 + i * 7;
    animation.fillRect(82, py, 4, 2, pinColour);
    animation.fillRect(138, py, 4, 2, pinColour);
  }
  for (int i = 0; i < 5; ++i) {
    const int16_t px = 94 + i * 8;
    animation.fillRect(px, 12, 2, 4, pinColour);
    animation.fillRect(px, 56, 2, 4, pinColour);
  }

  const uint16_t border =
      pulseActive ? (lightBg ? ST77XX_BLUE : ST77XX_CYAN)
                  : (lightBg ? 0x2104 : ST77XX_WHITE);
  animation.fillRoundRect(86, 16, 52, 40, 5, Red);
  animation.drawRoundRect(86, 16, 52, 40, 5, border);

  const uint16_t ledColour = ledOn ? ST77XX_GREEN : 0x6000;
  animation.fillCircle(130, 22, 2, ledColour);

  animation.setTextSize(1);
  animation.setTextColor(ST77XX_WHITE);
  animation.setCursor(97, 32);
  animation.print("ESP32");
}

void drawCredits(uint16_t phase, uint16_t foreground, uint16_t accent,
                 bool lightBg) {
  // Scanning horizontal divider
  animation.drawLine(10, 74, 213, 74, Trace);
  const int16_t scanX = 10 + (phase * 159) / 207;
  animation.fillRect(scanX, 73, 44, 2, accent);

  centreText(animation, CanvasWidth, "Final Lab Session", 80, 2, foreground);

  const uint16_t pillBg = lightBg ? 0xEF7D : 0x10A2;
  animation.fillRoundRect(60, 97, 104, 13, 6, pillBg);
  animation.drawRoundRect(60, 97, 104, 13, 6, accent);
  centreText(animation, CanvasWidth, "By Ahmed Rabei", 100, 1, accent);
}

void setup() {
  Serial.begin(115200);
  SPI.begin(18, -1, 23, 14); // SCLK, MISO (unused), MOSI, CS
  tft.init(240, 280);
  tft.setRotation(0);
  tft.invertDisplay(true);
  tft.setTextWrap(false);
  tft.fillScreen(ST77XX_BLACK);
  tft.fillRect(8, 8, CanvasWidth, 122, LogoBackground);
  drawChapterLogo(tft, (240 - LogoWidth) / 2, 10);
  centreText(tft, tft.width(), "ESP32 101", 135, 3, ST77XX_WHITE);
  backgroundChangedAt = millis();
  Serial.println(animation.getBuffer() ? "TFT demo started." : "Animation buffer unavailable.");
}

void loop() {
  if (!animation.getBuffer()) {
    delay(1000);
    return;
  }

  static uint32_t lastFrame = 0;
  static uint16_t phase = 0;
  const uint32_t now = millis();
  const uint32_t backgroundDuration = lightBackground ? WhiteDuration : BlackDuration;
  const bool changeBackground = now - backgroundChangedAt >= backgroundDuration;
  if (changeBackground) {
    lightBackground = !lightBackground;
    backgroundChangedAt = now;
  }
  if (!changeBackground && now - lastFrame < 33) {
    delay(1);
    return;
  }
  lastFrame = now;

  const uint16_t background = lightBackground ? ST77XX_WHITE : ST77XX_BLACK;
  const uint16_t foreground = lightBackground ? ST77XX_BLACK : ST77XX_WHITE;
  const uint16_t accent = lightBackground ? Red : ST77XX_CYAN;
  if (changeBackground) drawBackground(background, foreground);

  animation.fillScreen(background);
  drawBusTraces();
  const int16_t upperX = drawTrace(upperTrace, phase,
                                   lightBackground ? ST77XX_BLUE : ST77XX_CYAN,
                                   background, true);
  const int16_t lowerX = drawTrace(lowerTrace, phase,
                                   lightBackground ? Red : ST77XX_YELLOW,
                                   background, false);
  const bool pulseInChip = (upperX >= 86 && upperX <= 138) ||
                           (lowerX >= 86 && lowerX <= 138);
  const bool ledOn = ((phase / 24) % 2) == 0;
  drawChip(pulseInChip, ledOn, lightBackground);
  drawCredits(phase, foreground, accent, lightBackground);

  tft.drawRGBBitmap(8, FieldY, animation.getBuffer(), CanvasWidth, FieldHeight);
  phase = (phase + 3) % 208;
}

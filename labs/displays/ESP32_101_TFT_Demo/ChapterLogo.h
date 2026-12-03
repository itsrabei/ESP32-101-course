#pragma once

// TFT-sized rendering of the supplied chapter logo.
constexpr int LogoWidth = 208;
constexpr int LogoHeight = 118;
constexpr uint16_t LogoBackground = 0xF7BE;

inline void drawChapterLogo(Adafruit_GFX &display, int x, int y) {
  constexpr uint16_t red = 0xC903;
  constexpr uint16_t black = 0x2104;
  constexpr uint16_t white = 0xFFFF;

  display.setTextSize(2);
  display.setTextColor(red);
  display.setCursor(x, y + 2);
  display.print("PPU");
  display.setTextSize(1);
  display.setTextColor(black);
  display.setCursor(x, y + 22);
  display.print("STUDENT CHAPTER");

  display.fillRect(x, y + 33, 174, 61, red);
  display.fillTriangle(x + 173, y + 33, x + 207, y + 33,
                       x + 173, y + 94, red);
  display.fillRect(x, y + 94, 156, 23, black);
  display.fillTriangle(x + 155, y + 94, x + 166, y + 94,
                       x + 155, y + 117, black);

  display.setTextColor(white);
  display.setCursor(x + 10, y + 40);
  display.print("Institution of");
  display.setTextSize(2);
  display.setCursor(x + 10, y + 53);
  display.print("MECHANICAL");
  display.setCursor(x + 10, y + 72);
  display.print("ENGINEERS");

  display.setTextSize(1);
  display.setCursor(x + 8, y + 98);
  display.print("Improving the World");
  display.setCursor(x + 8, y + 107);
  display.print("Through Engineering");
}

#include <Wire.h>
#include <U8g2lib.h>

// SH1106 is the starting choice for your 1.3-inch OLED.
U8G2_SH1106_128X64_NONAME_F_HW_I2C oled(U8G2_R0, U8X8_PIN_NONE, 22, 21);
// For an SSD1306 OLED, replace the line above with:
// U8G2_SSD1306_128X64_NONAME_F_HW_I2C oled(U8G2_R0, U8X8_PIN_NONE, 22, 21);

bool displayReady = false;
int dotX = 7;
int velocity = 2;

void drawCentred(const char *text, int baseline) {
  int x = (128 - oled.getStrWidth(text)) / 2;
  oled.drawStr(x, baseline, text);
}

void setup() {
  Serial.begin(115200);
  if (!Wire.begin(21, 22, 100000)) {
    Serial.println("Could not start I2C.");
    return;
  }

  for (uint8_t address = 0x3C; address <= 0x3D; ++address) {
    Wire.beginTransmission(address);
    if (Wire.endTransmission() == 0) {
      oled.setI2CAddress(address << 1);
      oled.setBusClock(100000);
      oled.begin();
      displayReady = true;
      return;
    }
  }

  Serial.println("OLED not detected at 0x3C or 0x3D. Check wiring.");
}

void loop() {
  if (!displayReady) {
    delay(1000);
    return;
  }

  oled.clearBuffer();

  oled.setFont(u8g2_font_helvB12_tr);
  drawCentred("IMECH PPU", 15);

  oled.setFont(u8g2_font_6x12_tf);
  drawCentred("2026 Chapter", 29);

  oled.setFont(u8g2_font_helvB14_tr);
  drawCentred("ESP32 101", 50);

  oled.drawFrame(3, 55, 122, 9);
  oled.drawDisc(dotX, 59, 2);
  oled.sendBuffer();

  if (dotX == 7 || dotX == 121) {
    velocity = (dotX == 7) ? 2 : -2;
  }
  dotX += velocity;
  delay(25);
}
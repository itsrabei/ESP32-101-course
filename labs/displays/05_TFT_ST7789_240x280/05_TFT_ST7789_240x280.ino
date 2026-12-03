// 1.69-inch ST7789 SPI TFT, 240x280 pixels.
// Arduino libraries: Adafruit GFX Library, Adafruit ST7735 and ST7789 Library.
// Wiring: VCC->3V3, GND->GND, SCL/SCK->GPIO18, SDA/DIN->GPIO23,
//         CS->GPIO14, DC/A0->GPIO27, RES/RST->GPIO33.
//         BLK/BL->3V3 ONLY IF the breakout board specifies a 3.3V backlight input.
#include <SPI.h>
#include <Adafruit_GFX.h>
#include <Adafruit_ST7789.h>

const int TFT_CS = 14;
const int TFT_DC = 27;
const int TFT_RST = 33;
const bool TFT_INVERT = true; // Adafruit ST7789 default; try false for negative colours.
Adafruit_ST7789 tft = Adafruit_ST7789(TFT_CS, TFT_DC, TFT_RST);
const uint16_t colours[] = {ST77XX_RED, ST77XX_GREEN, ST77XX_BLUE,
                            ST77XX_WHITE, ST77XX_BLACK};
const char *names[] = {"RED", "GREEN", "BLUE", "WHITE", "BLACK"};

void setup() {
  Serial.begin(115200);
  delay(700);
  SPI.begin(18, -1, 23, TFT_CS);
  tft.init(240, 280);
  tft.setRotation(0);
  tft.invertDisplay(TFT_INVERT);
  Serial.println("\n=== ST7789 240x280 TFT TEST ===");
  Serial.printf("Display dimensions: %d x %d\n", tft.width(), tft.height());
}

void loop() {
  for (int i = 0; i < 5; ++i) {
    tft.fillScreen(colours[i]);
    Serial.printf("Screen colour: %s\n", names[i]);
    delay(700);
  }

  tft.fillScreen(ST77XX_BLACK);
  tft.drawRect(0, 0, tft.width(), tft.height(), ST77XX_WHITE);
  tft.setTextWrap(false);
  tft.setTextColor(ST77XX_YELLOW);
  tft.setTextSize(2);
  tft.setCursor(10, 20);
  tft.println("ESP32 TFT TEST");
  tft.setTextColor(ST77XX_CYAN);
  tft.setTextSize(2);
  tft.setCursor(10, 55);
  tft.println("ST7789");
  tft.setCursor(10, 85);
  tft.println("240 x 280");
  tft.fillRect(15, 130, 65, 55, ST77XX_RED);
  tft.fillRect(88, 130, 65, 55, ST77XX_GREEN);
  tft.fillRect(161, 130, 65, 55, ST77XX_BLUE);
  tft.drawCircle(120, 225, 30, ST77XX_WHITE);
  tft.fillCircle(120, 225, 20, ST77XX_YELLOW);
  Serial.println("Graphics sent. Check the border, text and colours on the screen.");
  delay(3000);
}

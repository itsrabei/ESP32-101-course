# ESP32 101 TFT Demo

The display shows a compact redraw of the PPU Student Chapter logo, **ESP32 101**, and the **Final Lab Session — By Ahmed Rabei** banner. The background alternates between black for 1600 ms and white for 1200 ms.

## What you need

- Classic ESP32 DevKit V1 and USB data cable
- 1.69-inch 240 x 280 ST7789 SPI TFT module

## Wiring

| TFT | Classic ESP32 |
|---|---|
| GND | GND |
| VCC, BLK | 3V3 |
| SCL | GPIO18 |
| SDA | GPIO23 |
| CS | GPIO14 |
| DC | GPIO27 |
| RES | GPIO33 |

## Upload and run

1. Install **Adafruit ST7735 and ST7789 Library** through Library Manager and accept its dependencies (**Adafruit GFX Library** and **Adafruit BusIO**).
2. Open `ESP32_101_TFT_Demo.ino` in Arduino IDE with `ChapterLogo.h` in the same folder.
3. Select **ESP32 Dev Module** and the ESP32's COM port, then upload.

## Cautions

- Keep `ChapterLogo.h` inside the `ESP32_101_TFT_Demo` folder or the sketch will fail to compile.
- Unplug USB before wiring or adjusting pins on the TFT header.

## Try this prompt

> I want to make an animated splash screen on my 240x280 ST7789 TFT using a classic ESP32 and Arduino IDE (Adafruit GFX and ST7789). It's wired with 3V3 on VCC and BLK, common GND, SCK 18, MOSI 23, CS 14, DC 27, and reset 33. How do I draw moving graphics into a GFXcanvas16 buffer before pushing it to the display so it doesn't flicker?

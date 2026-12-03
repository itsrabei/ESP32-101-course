# 1.3-inch I2C OLED Test

This sketch detects a 1.3-inch OLED at `0x3C` or `0x3D`, draws the course splash screen (`IMECH PPU`, `2026 Chapter`, `ESP32 101`), and bounces a dot inside a bottom progress frame. Use it to confirm the display controller and I2C wiring work before running bigger OLED apps.

## What you need

- Classic ESP32 DevKit V1 and USB data cable
- 1.3-inch 128 x 64 I2C OLED module

## Wiring

| 1.3" OLED pin | ESP32 pin |
|---|---|
| VCC | 3V3 |
| GND | GND |
| SCK (I2C SCL) | GPIO22 |
| SDA | GPIO21 |

## Upload and run

1. Install **U8g2** from Arduino IDE Library Manager.
2. Open `04_OLED_1_3inch.ino`, select **ESP32 Dev Module** and your COM port, then upload.
3. Watch the OLED for text and the bouncing dot. Open Serial Monitor at 115200 baud.
4. If the panel acknowledges I2C but shows garbled pixels, comment out `U8G2_SH1106_...` and uncomment `U8G2_SSD1306_...` at the top of the sketch.

## Cautions

- Check your OLED module's pin order before powering it; some 1.3-inch boards put `GND` first and others put `VCC` first.
- Confirm your OLED is rated for 3.3 V VCC and never feed 5 V back into GPIO21 or GPIO22.
- Unplug USB before moving OLED wires.

## Try this prompt

> I'm connecting a 1.3-inch 128x64 I2C OLED (SH1106) to a classic ESP32 in Arduino IDE with 3V3, GND, SDA on GPIO21 and SCL on GPIO22. Can you write a U8g2 sketch that finds it at 0x3C or 0x3D, writes some text, and animates a bouncing dot? Also, what line do I swap if my screen turns out to be an SSD1306 instead?

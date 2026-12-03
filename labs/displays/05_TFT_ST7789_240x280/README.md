# ST7789 240x280 SPI TFT Test

This sketch tests a 1.69-inch 240 x 280 ST7789 SPI TFT by cycling through five solid colours (`RED`, `GREEN`, `BLUE`, `WHITE`, `BLACK`) and then drawing a white screen border, text, RGB rectangles, and circles. Use it to verify SPI wiring and colour polarity.

## What you need

- Classic ESP32 DevKit V1 and USB data cable
- 1.69-inch 240 x 280 ST7789 SPI TFT module

## Wiring

| ST7789 pin | ESP32 pin |
|---|---|
| GND | GND |
| VCC | 3V3 |
| BLK | 3V3 |
| SCL / SCK | GPIO18 |
| SDA / DIN | GPIO23 |
| CS | GPIO14 |
| DC / A0 | GPIO27 |
| RES / RST | GPIO33 |

## Upload and run

1. Install **Adafruit ST7735 and ST7789 Library** from Library Manager and accept its dependencies (**Adafruit GFX Library** and **Adafruit BusIO**).
2. Open `05_TFT_ST7789_240x280.ino`, select **ESP32 Dev Module** and your COM port, then upload.
3. Open Serial Monitor at 115200 baud to match each colour printout against the screen, and check that the white border touches all four edges.
4. If colours look inverted (for example cyan instead of red), change `TFT_INVERT` from `true` to `false` and upload again.

## Cautions

- On this TFT module, `SDA` is SPI MOSI (`GPIO23`) and `SCL` is SPI SCLK (`GPIO18`) — do not wire them to the I2C pins (`21`/`22`).
- Power VCC and BLK from `3V3` only if your TFT breakout is rated for 3.3 V; never feed 5 V into any ESP32 GPIO.
- Unplug USB before changing display wires.

## Try this prompt

> I have a 240x280 ST7789 SPI screen wired to my classic ESP32: VCC and BLK to 3V3, GND to GND, SCK on 18, MOSI on 23, CS on 14, DC on 27, and RST on 33. I'm using Arduino IDE with Adafruit GFX and ST7789. Can you write a test sketch that fills the screen with solid colours and draws a border and some shapes so I can see if my wiring, rotation, or inverted colours are off?

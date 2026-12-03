# OLED Display Editor

This sketch turns a 128 x 64 I2C OLED into a USB-controlled canvas driven from your browser. You can draw or import images, add text and emojis, threshold monochrome pixels, and upload multi-frame GIF or bitmap loops to play on the board.

## What you need

- Classic ESP32 DevKit V1 (or ESP32-S3) and USB data cable
- 1.3-inch 128 x 64 I2C OLED module
- Desktop Chrome or Edge browser

## Wiring

For classic ESP32 (ESP32-S3 builds use the board's default `SDA`/`SCL` pins):

| 1.3" OLED pin | Classic ESP32 pin |
|---|---|
| VCC | 3V3 |
| GND | GND |
| SCK (I2C SCL) | GPIO22 |
| SDA | GPIO21 |

## Upload and run

1. Install **U8g2** from Arduino IDE Library Manager.
2. Open `OLED_Display_Editor.ino`, select **ESP32 Dev Module** and your COM port, then upload. The OLED should display `Ready for editor`.
3. Close Serial Monitor in Arduino IDE so the COM port is free.
4. Open `OledEditor.html` in desktop Chrome or Edge, click Connect, select the ESP32 port, compose your frame or GIF playlist, and click Send to OLED or Upload loop to board.

## Cautions

- Keep this folder inside `labs/displays` because `OledEditor.html` loads `../display-editor.js` and `../display-frames.js`.
- Only one program can hold the COM port; close Arduino Serial Monitor before clicking Connect in the browser.
- Web Serial requires desktop Chrome or Edge (Firefox and Safari do not support it).
- Uploaded images live in RAM only, so pressing EN/RESET clears them back to `Ready for editor`.

## Try this prompt

> I want to draw text or upload black-and-white images from Chrome onto my 1.3-inch SH1106 I2C OLED over USB. I'm using a classic ESP32 in Arduino IDE with U8g2, wired to 3V3, GND, SDA 21, and SCL 22 (address 0x3C or 0x3D). Can you give me both the ESP32 sketch and a simple HTML page using Web Serial to send frames or GIF loops? How do I verify the serial transfer works?

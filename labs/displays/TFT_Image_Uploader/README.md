# TFT Image Uploader

This sketch displays full-colour 240 x 280 images, custom text/emoji compositions, and GIF playlists sent from your browser over USB Serial.

## What you need

- Classic ESP32 DevKit V1 and USB data cable
- 1.69-inch 240 x 280 ST7789 SPI TFT module
- Desktop Chrome or Edge browser

## Wiring

| ST7789 pin | ESP32 pin |
|---|---|
| GND | GND |
| VCC, BLK | 3V3 |
| SCL | GPIO18 |
| SDA | GPIO23 |
| CS | GPIO14 |
| DC | GPIO27 |
| RES | GPIO33 |

## Upload and run

1. Install **Adafruit ST7735 and ST7789 Library** from Library Manager and accept its dependencies (**Adafruit GFX Library** and **Adafruit BusIO**).
2. Open `TFT_Image_Uploader.ino`, select **ESP32 Dev Module** and your COM port, then upload. The screen will print `Ready for image`.
3. Close Serial Monitor in Arduino IDE so the COM port is free.
4. Open `ImageUploader.html` in desktop Chrome or Edge, click Connect, select the ESP32 port, load or compose your image/GIF, and click Send to TFT or Upload loop to board.

## Cautions

- Keep this folder inside `labs/displays` because `ImageUploader.html` loads `../display-editor.js` and `../display-frames.js`.
- Close Arduino Serial Monitor before connecting in the browser; only one program can open the COM port.
- A full uncompressed TFT frame takes at least 23 seconds at 115200 baud, so leave the browser tab and USB cable connected until transfer finishes.
- Resetting the ESP32 clears uploaded images from RAM.

## Try this prompt

> I want to upload colour images and GIFs from Chrome onto my 240x280 ST7789 TFT over USB at 115200 baud. I'm using a classic ESP32 in Arduino IDE (Adafruit GFX and ST7789) with VCC and BLK on 3V3, common GND, SCK 18, MOSI 23, CS 14, DC 27, and RST 33. Can you make a Web Serial page that resizes and compresses the image to RGB565 plus the matching ESP32 sketch? How can I tell when a frame finishes transferring?

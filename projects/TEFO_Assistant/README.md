# TEFO Personal AI Voice Assistant

TEFO runs standalone over Wi-Fi on an XH-S3E-AI (ESP32-S3 N16R8) board with an animated robot face (Mochi, Pixel Cat, or Astro) on a 1.3-inch I2C OLED. It records speech from the I2S microphone, queries Gemini (with You.com live web search), speaks replies through the speaker with lip-synced animation, and drives the onboard RGB LED on GPIO48.

## What you need

- XH-S3E-AI (ESP32-S3 N16R8) board with speaker connected and USB data cable
- 1.3-inch I2C OLED (`1.3 OLED IIC V2.2`, SH1106 or SSD1306)
- 2.4 GHz Wi-Fi connection, Gemini API key, and You.com Search API key

## Wiring

Use the dedicated silkscreened OLED I2C pins (`IO41` SDA and `IO42` SCL) on the XH-S3E-AI board (the sketch can also auto-detect `TX`/`RX` or swapped wires). Onboard buttons `+` (GPIO40) and `-` (GPIO39) cycle characters and trigger reactions; BOOT (GPIO0) controls voice input.

| 1.3" OLED pin | XH-S3E-AI pin | Notes |
|---|---|---|
| VCC | 3V3 | 3.3 V power rail |
| GND | GND | Common ground |
| SCK (I2C SCL) | IO42 (`SCL`) | Recommended SCL pin |
| SDA | IO41 (`SDA`) | Recommended SDA pin |

## Upload and run

1. Install **ArduinoJson** (v7) and **U8g2** from Arduino IDE Library Manager.
2. Copy `secrets.example.h` to `secrets.h` in this folder and fill in `WIFI_SSID`, `WIFI_PASSWORD`, `GEMINI_API_KEY`, and `YOU_API_KEY`.
3. Open `TEFO_Assistant.ino` and set these Tools menu options:

| Tools menu | Value |
|---|---|
| Board | **ESP32S3 Dev Module** |
| USB CDC On Boot | **Enabled** |
| Flash Size | **16MB (128Mb)** |
| Flash Mode | **QIO 80MHz** |
| Partition Scheme | **16M Flash (3MB APP/9.9MB FATFS)** |
| PSRAM | **OPI PSRAM** |

4. Upload and open Serial Monitor at 115200 baud with **Newline**. Tap BOOT once for hands-free listening, hold BOOT for push-to-talk, or press BOOT while TEFO talks to interrupt. You can also send commands over Serial:

| Command | Action |
|---|---|
| `talk` / `t` | Listen hands-free until you stop speaking |
| `oled` / `oled scan` | Show detected OLED pin pair, address (`0x3C`/`0x3D`), and driver, or re-scan |
| `oled flip` / `oled driver` | Rotate face 180 deg / toggle between SH1106 and SSD1306 |
| `face next` / `face react` | Cycle characters (Mochi, Pixel Cat, Astro) or trigger a reaction |
| `face style mochi` / `cat` / `astro` | Select character until restart |
| `face happy` / `wink` / `love` / `sleepy` | Preview an expression |
| `face <mode>` | Preview `boot`, `connect`, `idle`, `listen`, `proc`, `think`, `search`, `voice`, `speak`, or `error` |
| `volume 0-100` / `mute` | Set speaker volume / toggle spoken answers |
| `voice Kore` | Change TTS voice (`Puck`, `Kore`, `Charon`, `Fenrir`, `Aoede`, `Zephyr`, `Leda`, `Orus`) |
| `mic` / `meter` | Cycle mic channel (`auto`, `left`, `right`) / show live Left & Right levels |
| `search <q>` | Test You.com live web search |
| `reset` / `status` | Clear conversation memory / show Wi-Fi, OLED, synced time, PSRAM, and models |

## Cautions

- Keep `secrets.h` private; never commit it, zip it for others, or share screenshots showing API keys.
- Use 3.3 V only on the OLED; never send 5 V into any ESP32-S3 GPIO pin.
- Live Gemini LLM, Gemini TTS, and You.com requests use your personal API quota and may incur charges depending on your plan.
- **PSRAM: OPI PSRAM** and **16M Flash (3MB APP/9.9MB FATFS)** must both be selected or the firmware will fail to fit or allocate audio buffers.

## Try this prompt

> I'm building a voice assistant in Arduino IDE on an XH-S3E-AI V1.0 (ESP32-S3 N16R8) board. Speaker pins are BCLK 15, WS 16, DOUT 7, amp enable 17 (active high); mic is BCLK 5, WS 4, DIN 6; and a 3.3V SH1106 OLED is on SDA 41, SCL 42 with common GND. I want BOOT for talking, buttons 40/39 to switch faces, RGB on GPIO48 for status, and Wi-Fi to ask Gemini with You.com search and animate the face while speaking (API keys in a separate `secrets.h` file). What sketch structure and Arduino IDE board settings do I need?

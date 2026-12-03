# XH-S3E-AI Audio Test

This sketch tests the onboard I2S speaker amplifier and digital microphone on an XH-S3E-AI V1.0 (ESP32-S3) board. From Serial Monitor you can play a 16 kHz melody, watch live left/right microphone RMS meters, switch channels, and record 5 seconds of audio for playback.

## What you need

- XH-S3E-AI V1.0 (ESP32-S3 N16R8) board with speaker plugged into its speaker connector
- USB data cable

## Wiring

All audio connections are onboard the XH-S3E-AI board:

| Audio signal | XH-S3E-AI GPIO |
|---|---|
| Speaker BCLK / WS / DOUT | GPIO15 / GPIO16 / GPIO7 |
| Speaker Amp Enable (active HIGH) | GPIO17 |
| Microphone BCLK / WS / DIN | GPIO5 / GPIO4 / GPIO6 |

## Upload and run

1. Install **esp32 by Espressif Systems 3.3.x** in Boards Manager (`ESP_I2S` is included).
2. Open `XH_S3E_Audio_Test.ino`, select **ESP32S3 Dev Module**, **Flash Size: 16MB**, **Flash Mode: QIO 80MHz**, **PSRAM: OPI PSRAM**, **USB Mode: Hardware CDC and JTAG**, **USB CDC On Boot: Enabled**, and **Upload Mode: UART0 / Hardware CDC** (see [../Arduino_IDE_2_Guide.md](../Arduino_IDE_2_Guide.md)).
3. Upload, reselect the COM port if it re-enumerates, and open Serial Monitor at 115200 baud with **Newline**.
4. Send `p` (`play`) to hear the melody, `m` (`meter`) while speaking to see which mic channel responds, `c` (`channel`) to switch left/right recording channel, `r` (`record`) to record 5 seconds and replay, or `help`.

## Cautions

- **USB CDC On Boot: Enabled** is enforced by a compile-time check (`#if !ARDUINO_USB_CDC_ON_BOOT`), so native USB uploads will not compile if it is disabled.
- Use only the board's designated speaker connector; do not attach low-impedance speakers directly to GPIO pins.
- Leave **Erase All Flash** disabled when uploading.
- Microphone pinout reports vary across XH-S3E revisions, so always run `m` first to confirm a channel's RMS rises when you speak.

## Try this prompt

> I have an XH-S3E-AI V1.0 (ESP32-S3 N16R8) board and I want to test its speaker and onboard mic in Arduino IDE using ESP_I2S at 16 kHz. The speaker pins are BCLK 15, WS 16, DOUT 7 with amp enable on 17 (active high), and the mic is on BCLK 5, WS 4, DIN 6. Can you write a sketch where I can send commands in Serial Monitor to play a melody, watch the left/right mic levels, and record 5 seconds to play back? How can I tell if the mic is actually picking up my voice?

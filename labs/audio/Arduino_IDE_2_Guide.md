# XH-S3E-AI V1.0 audio test

1. In Arduino IDE 2, install **esp32 by Espressif Systems 3.3.x** in Boards Manager. The ESP_I2S library is included.
2. Open `XH_S3E_Audio_Test/XH_S3E_Audio_Test.ino`. Select **ESP32S3 Dev Module**, **Flash Size: 16MB**, **Flash Mode: QIO 80MHz**, and **PSRAM: OPI PSRAM** for the N16R8 model. Leave **Erase All Flash** disabled.
3. For native USB, select **USB Mode: Hardware CDC and JTAG**, **USB CDC On Boot: Enabled**, and **Upload Mode: UART0 / Hardware CDC**. For a USB-to-UART bridge, disable USB CDC On Boot.
4. Upload and reselect the board's COM port if it changes. Open Serial Monitor at **115200 baud**. Upload Speed is a separate setting. Press RESET once if necessary.

Select **Newline** in Serial Monitor. Enter a command from the menu to run each audio exercise.

| Command | Result |
| --- | --- |
| p | Play the melody |
| m | Show both microphone channels for five seconds |
| c | Switch which microphone channel is recorded |
| r | Record five seconds and play back the selected channel |

Speaker pins: BCLK 15, WS 16, DOUT 7, amplifier enable 17 (high). Use the board's designated speaker connector.

The microphone is configured for standard I2S, BCLK 5, WS 4 and DIN 6, based on a community board port. Reports conflict about that pinout on boards with this label. Speak while running `m` and look for a channel whose RMS rises with your voice. Use `c` if the responsive channel is right, then send `r`. A sample count by itself does not verify microphone capture.

If audio plays with a blank monitor, select the current COM port, confirm the USB settings above, and re-upload if you changed them. If the speaker is silent, send `p` and check the audio status and speaker connector.

- [Board speaker testing and microphone reports](https://github.com/78/xiaozhi-esp32/issues/2206)
- [XH-S3E-AI community board port](https://github.com/78/xiaozhi-esp32/pull/2194)
- [Espressif USB CDC setup](https://docs.espressif.com/projects/arduino-esp32/en/latest/tutorials/cdc_dfu_flash.html)

## Try this prompt

> I'm using Arduino IDE 2 (ESP32 core 3.3.x) with an XH-S3E-AI V1.0 N16R8 board (16 MB QIO flash and OPI PSRAM) and I'm not sure which USB CDC settings to pick. I want to test the onboard speaker (pins 15, 16, 7, amp enable 17) and mic (pins 5, 4, 6) over Serial Monitor at 115200 baud with a live mic level check and a quick melody. Which menu options should I set, and what sketch should I upload?


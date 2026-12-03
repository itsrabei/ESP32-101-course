# Wi-Fi Serial Commands

This sketch turns Serial Monitor into a diagnostic for the ESP32's 2.4 GHz Wi-Fi radio. It scans nearby access points, connects as a station, reports RSSI and IP address, and starts a test hotspot.

## Wiring

No wiring. Just the USB cable.

## Upload and run

1. Open `02_WiFi_Serial_Commands.ino` in Arduino IDE.
2. Select **ESP32 Dev Module** and your COM port. No extra libraries are needed (`WiFi` is built into the core).
3. Upload and open Serial Monitor at 115200 baud.
4. Wait for the startup scan, then enter commands: `scan`, `connect SSID|PASSWORD`, `status`, `disconnect`, `ap` (starts `ESP32-QC-Test` / `Esp32Test123`), `apoff`, or `help`.

## Cautions

- Classic ESP32 boards only see 2.4 GHz networks; 5 GHz-only hotspots will not show up.

## Try this prompt

> I plugged a normal ESP32 dev board into my laptop with just a USB cable and want to test its 2.4 GHz Wi-Fi in Arduino IDE. Can you make a Serial Monitor menu at 115200 baud so I can scan nearby networks, connect to one by typing my SSID and password, and turn on a test hotspot? What should show up on screen when it connects properly?

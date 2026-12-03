# NEO-6M GPS Reception and Navigation

This sketch receives 9600-baud NMEA sentences from a GY-GPS6MV2 (u-blox NEO-6M) module on `Serial2`, checks XOR checksums, parses GGA fix data, and optionally counts 1 Hz time pulses on GPIO27. You can inspect raw sentences in Serial Monitor or view a live dashboard in your browser.

## What you need

- Classic ESP32 DevKit V1 and USB data cable
- GY-GPS6MV2 (NEO-6M) module with ceramic patch antenna
- Desktop Chrome or Edge browser (optional, for the GPS dashboard)

## Wiring

Leave GPS RX and ESP32 GPIO17 disconnected.

| NEO-6M pin | ESP32 pin |
|---|---|
| VCC | Supply matching your breakout's regulator rating |
| GND | GND |
| TX | GPIO16 (UART2 RX) |
| PPS / TIMEPULSE (optional) | GPIO27 |

## Upload and run

1. Open [08_NEO6M.ino](08_NEO6M.ino) in Arduino IDE, select **ESP32 Dev Module** and your COM port, and upload. No extra libraries are needed.
2. Place the patch antenna face up under open sky and open Serial Monitor at 115200 baud.

| Serial Monitor result | What to check |
|---|---|
| Zero bytes in 5 s | Check supply, GND, and GPS TX to GPIO16 |
| Bytes arrive, zero valid sentences | Check UART voltage and module baud (expects factory 9600 baud) |
| Valid GGA, waiting for fix | UART works; give a cold receiver several minutes outdoors and check antenna seating |
| FIX | Compare UTC, satellites used, altitude, and coordinates against your outdoor location |

3. Walk outdoors to check RMC date, speed in knots, course while moving, GSA fix dimension (`1` none, `2` 2D, `3` 3D), and GSV satellites in view. If your breakout exposes a 3.3 V PPS pin wired to GPIO27, send `P` after a fix to count ~5 rising edges per 5 s report.
4. For the browser dashboard, close Serial Monitor, open [GpsViewer.html](GpsViewer.html) in desktop Chrome or Edge, and click Connect USB.

## Cautions

- Unplug power before changing wires, and verify your breakout's TX output is 3.3 V compatible before connecting it to GPIO16.
- Skip the optional PPS test on four-pin carriers that only expose VCC, GND, TX, and RX.
- GPS logs contain your real coordinates, so redact them before sharing screenshots or logs.
- Keep this folder inside `labs/modules` because `GpsViewer.html` loads `../module-serial.js` and `../module-console.css`.

## Try this prompt

> I'm trying to read a NEO-6M GPS module on a classic ESP32 in Arduino IDE. Its 3.3V-safe TX pin goes to GPIO16 (RX disconnected), optional PPS goes to GPIO27, and it shares GND with its own power supply. Can you write a sketch that reads UART2 at 9600 baud, checks the NMEA checksums, and sends the GPS fix to a simple Web Serial dashboard? How can I tell if my wiring works even before it gets a satellite lock?

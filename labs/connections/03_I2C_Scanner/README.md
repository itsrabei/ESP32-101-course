# I2C Bus Scanner

This sketch scans all valid 7-bit I2C addresses (`0x08` to `0x77`) every 3 seconds and prints every address that acknowledges. Run it whenever a new OLED or I2C sensor refuses to respond so you can verify wiring and its real hex address.

## What you need

- Classic ESP32 DevKit V1 and USB data cable
- Any 3.3 V I2C module (such as the 1.3-inch OLED or MPU6050)

## Wiring

| I2C module pin | ESP32 pin |
|---|---|
| VCC | 3V3 |
| GND | GND |
| SDA | GPIO21 |
| SCL / SCK | GPIO22 |

## Upload and run

1. Open `03_I2C_Scanner.ino` in Arduino IDE.
2. Select **ESP32 Dev Module** and your COM port. No extra libraries are needed (`Wire` is built into the core).
3. Upload and open Serial Monitor at 115200 baud.
4. Expect `Found device at 0x3C` (or `0x3D`) for the OLED, or `0x68`/`0x69` for the MPU6050.

## Cautions

- Power down the ESP32 before connecting or disconnecting I2C wires.
- Confirm your breakout runs at 3.3 V and does not pull SDA/SCL up to 5 V.
- If the scanner prints `I2C bus errors`, check for swapped SDA/SCL lines or missing pull-up resistors.

## Try this prompt

> I wired a 3.3V I2C sensor to my classic ESP32 (VCC to 3V3, GND to GND, SDA on GPIO21, SCL on GPIO22) and I don't know its I2C address yet. Can you write an Arduino IDE sketch using Wire to check all addresses from 0x08 to 0x77 and print whatever replies in Serial Monitor at 115200 baud? What does it mean if nothing shows up or I get bus errors?

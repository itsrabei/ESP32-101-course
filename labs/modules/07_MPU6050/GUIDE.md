# MPU6050 Motion and Temperature

This sketch reads acceleration, gyroscope angular velocity, and die temperature directly over I2C without third-party libraries. It checks `WHO_AM_I` (`0x68` for MPU6050 or `0x70` for MPU6500-compatible boards), lets you calibrate stationary offsets, and streams data to Serial Monitor or two browser web apps.

## What you need

- Classic ESP32 DevKit V1 and USB data cable
- MPU6050 (or MPU6500-compatible) 3.3 V module
- Chrome or Edge browser (optional, for the 3D viewer and flight game)

## Wiring

| MPU6050 pin | ESP32 pin |
|---|---|
| VCC | 3V3 |
| GND | GND |
| SDA | GPIO21 |
| SCL | GPIO22 |

## Upload and run

1. Open [07_MPU6050.ino](07_MPU6050.ino) in Arduino IDE, select **ESP32 Dev Module** and your COM port, and upload. No extra libraries are needed (`Wire` is built into the core).
2. Open Serial Monitor at 115200 baud. Rest the board level with its +Z arrow up, send `C`, and keep it still for 1 second to calibrate offsets while preserving 1 g on Z.
3. Turn each face upward in succession so gravity shifts across +X, -X, +Y, -Y, +Z, -Z, then rotate briskly (above 35 deg/s) around each axis in both directions until you see `PASS all 12 directions`. Check die temperature at startup and after a few minutes.
4. For the 3D viewer, close Serial Monitor, open [MotionViewer.html](MotionViewer.html) in desktop Chrome or Edge, click Connect USB, hold level with +Z up, and click Calibrate.
5. For the Alpine Air game, open [FlightGame.html](FlightGame.html) in desktop Chrome or Edge, click Connect USB, hold level with +Z up, click Calibrate level, then Start flight to steer through the 12 rings (arrow keys also work).

## Cautions

- Power off before moving wires, and keep I2C pull-ups at 3.3 V.
- If the sensor is missing, run `03_I2C_Scanner` first; note that an I2C address acknowledgment alone does not prove chip identity (`WHO_AM_I`).
- Keep the module flat and still during `C` calibration, or calibration will be rejected.
- Close Arduino Serial Monitor before opening `MotionViewer.html` or `FlightGame.html`.
- Keep this folder inside `labs/modules` because `FlightGame.html` loads `../module-serial.js`.

## Try this prompt

> I connected an MPU6050 sensor to my classic ESP32 (VCC to 3V3, GND to GND, SDA to 21, SCL to 22) and I want to read accel, gyro, and temperature in Arduino IDE without external libraries, just Wire. Can you also add a way to calibrate it while flat and stream the numbers at 115200 baud to a browser 3D viewer and tilt game? What quick test confirms all 6 directions respond right?

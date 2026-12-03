# SG90 Servo Controller

This sketch drives an SG90 micro servo on GPIO18 using the ESP32 core 3.x LEDC PWM API (50 Hz, 14-bit resolution). It supports instant moves, speed-limited slewing, continuous sweeps, multi-step sequences, and pulse calibration over Serial Monitor or a browser interface.

## What you need

- Classic ESP32 DevKit V1 and USB data cable
- SG90 micro servo motor
- External regulated 5 V power supply (recommended when the servo is loaded)
- Desktop Chrome or Edge browser (optional, for the web controller)

## Wiring

| SG90 wire | Typical colour | Connect to |
|---|---|---|
| Signal (PWM) | Orange / Yellow | ESP32 GPIO18 |
| VCC (+5 V) | Red | Regulated 5 V rail (shared GND with ESP32) |
| GND | Brown / Black | Common GND |

## Upload and run

1. Open [10_SG90_Servo.ino](10_SG90_Servo.ino) in Arduino IDE, select **ESP32 Dev Module** and your COM port, and upload. No extra libraries are needed.
2. To use the web controller, close Serial Monitor, open [ServoController.html](ServoController.html) in desktop Chrome or Edge, and click Connect USB. Use the rotary dial, slider, quick angle buttons, sweep/sequence controls, pulse limits (`minUs`/`maxUs`), or Relax / Detach.
3. To control from Serial Monitor instead, open it at 115200 baud with **Newline**:
- `HELLO` or `STATUS`: print angle, target, pulse width, mode, and limits
- `ANG <0..180>` (or bare number like `90`): move to angle
- `STEP <-180..180>`: nudge relative to current target
- `US <400..2600>`: set raw pulse width in microseconds
- `SPEED <0..360>`: set slew speed in deg/s (`0` = instant)
- `LIMITS <minUs> <maxUs>`: calibrate 0 and 180 degree endpoints (default `500–2400`)
- `SWEEP <minDeg> <maxDeg> <degPerSec>`: sweep back and forth continuously
- `SEQ <a1>:<ms1>,<a2>:<ms2>,... [LOOP]`: run waypoint sequence
- `STOP` / `DETACH` / `HOLD <0|1>`: pause or relax PWM output

## Cautions

- Never power the SG90 from the ESP32 `3V3` pin; it needs 5 V.
- Sudden large moves or a stalled servo powered from USB alone can dip the 5 V rail and brown out the ESP32, so use an external 5 V supply with a common GND for loaded servos.
- If the SG90 buzzes against its mechanical end-stops at 0 or 180 degrees, narrow `LIMITS` (for example `1000 2000`) and avoid commanding angles past the physical stop.
- Keep this folder inside `labs/modules` because `ServoController.html` loads `../module-serial.js` and `../module-console.css`.

## Try this prompt

> I want to control an SG90 micro servo on GPIO18 of my classic ESP32 using Arduino IDE (ESP32 core 3.x LEDC at 50 Hz, 14-bit). The servo has an external 5V supply with GND tied to the ESP32. Can you write a sketch that takes angle, speed, sweep, and min/max pulse commands over Serial at 115200 baud and works with Web Serial sliders? How do I check the endpoints without buzzing the gears?

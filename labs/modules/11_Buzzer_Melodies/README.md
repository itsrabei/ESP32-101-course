# Passive Buzzer Melodies

This sketch plays three short melodies (*Mario Intro*, *Ode to Joy*, and *Twinkle*) in a loop on a passive piezo buzzer using `tone()` and `noTone()`. Use it to practice arrays of structs and timing without external libraries.

## What you need

- Classic ESP32 DevKit V1 and USB data cable
- Passive piezo buzzer

## Wiring

| Buzzer pin | ESP32 pin |
|---|---|
| Positive (+) | GPIO18 |
| Negative (-) | GND |

## Upload and run

1. Open `11_Buzzer_Melodies.ino` in Arduino IDE.
2. Select **ESP32 Dev Module** and your COM port. No extra libraries are needed.
3. Upload the sketch. The buzzer starts playing immediately and repeats with a 1-second gap after each melody (no Serial Monitor input is used).

## Cautions

- Use a passive buzzer, not an active DC buzzer (an active buzzer only beeps at one fixed pitch regardless of `tone()` frequency).
- Unplug USB before wiring or removing the buzzer.
- If you connect a speaker instead of a high-impedance piezo element, do not drive it directly from GPIO18 without an amplifier or series resistor.

## Try this prompt

> I plugged a passive piezo buzzer into my classic ESP32 (+ to GPIO18, - to GND) and I'm using Arduino IDE over USB. Can you write a sketch using `tone()` and `noTone()` to loop three short melodies stored as note-and-duration lists with a 1-second break between each tune? What happens if I accidentally use an active buzzer instead?

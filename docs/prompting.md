# How to ask an AI for help

An AI can write ESP32 code well, but only if it knows your board, your parts and your wiring. Vague questions get code for the wrong board or the wrong pins.

## What to include in your prompt

- **Board:** say whether you have a classic ESP32 DevKit or an ESP32-S3 (and the model if you know it, like XH-S3E-AI).
- **Parts:** give the module name printed on the board (for example `SH1106`, `MPU6050`, `NEO-6M` or `SG90`).
- **Pins:** list which GPIO each wire connects to, including `3V3` and `GND`.
- **Power:** mention if a part uses a separate 5 V or 4 V supply instead of the ESP32's USB power.
- **Tooling:** say you are using Arduino IDE (and ESP32 core 3.x if using PWM/LEDC or I2S).
- **Expected result:** state what you want to see (LED dims, text on Serial Monitor at 115200 baud, a servo moves).
- **Errors:** if something fails, paste the full error message or Serial Monitor output.

## Example

**Too vague:**
> write code for servo esp32

**Better:**
> I'm using a normal ESP32 dev board with Arduino IDE. I have a potentiometer with its middle pin on GPIO34 (outer pins on 3.3V and GND) and an LED on GPIO25 with a 330 ohm resistor. I want the knob to dim the LED and also move a servo on GPIO18 (the servo has its own 5V supply, grounds connected). A button on GPIO26 should turn this on and off. Can you show both values in Serial Plotter too?

## Before you upload

Read through the code the AI gives you. Check that the pin numbers match your actual wiring, and double-check voltages—never feed 5 V into an ESP32 GPIO pin. Do not rely on AI wiring advice for power rails or current limits without checking the part's datasheet first.

## When it doesn't work

Paste the exact compiler error or Serial Monitor output back into the chat, and tell the AI what you already checked (like COM port, baud rate, or swapped SDA/SCL wires). Ask it to explain the sketch line by line so you understand what each part does.

Every lab README in this repository ends with a sample prompt written for that lab—you can use those as starting points and tweak them for your own circuits.

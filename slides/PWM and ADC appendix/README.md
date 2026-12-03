# PWM and ADC appendix

Two browser pages I use alongside Session 3, when students first meet `analogRead()` and `ledcWrite()`. They run offline: download the repo and double-click the HTML file. Nothing to install.

- **[index.html](index.html)** walks through six short lessons in order. Each one asks you to predict what will happen before you move a slider, then shows the Arduino code that does the same thing on the board.
  1. Digital vs analog pins, and why GPIO 34–39 float with `INPUT_PULLUP`
  2. Sampling and aliasing
  3. How the SAR ADC works, ADC1 vs ADC2 (ADC2 stops working when Wi-Fi is on), and the `ADC_11db` nonlinearity
  4. LEDC PWM, the frequency/resolution trade-off, and an RC filter as a cheap DAC
  5. The potentiometer → ADC → PWM dimmer from the lab, with linear and gamma-corrected mapping
  6. 50 Hz servo pulses, and what a brownout looks like when grounds aren't shared
- **[workbench.html](workbench.html)** is a free-play version with three tabs: `?tab=logic`, `?tab=pwm` and `?tab=adc`. Use it once you've done the lessons, or when you want to check a number quickly.

If a browser blocks the page from `file://`, serve the folder instead:

```bash
python -m http.server 8000
```

and open http://localhost:8000/.

## Try this prompt

> I'm using a classic ESP32 in Arduino IDE with a potentiometer across 3V3 and GND (middle pin on GPIO34) and an LED on GPIO25 through a 330 ohm resistor to GND. Can you write a sketch that dims the LED with the knob and explain how the 12-bit analog reading turns into a PWM duty cycle? How can I compare the brightness on the board with the numbers in Serial Plotter?

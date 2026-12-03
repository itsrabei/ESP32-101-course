# ESP32 101 at Palestine Polytechnic University

This repository archives the slides, lab sketches and projects from ESP32 101, a hands-on introduction to electronics and embedded systems for the IMechE student community at Palestine Polytechnic University (PPU). The course was designed for students in their first years of engineering who could be picking up a breadboard or opening Arduino IDE for the first time.

One lab captures how we approached the course. Students turn a potentiometer to dim an LED, then open Serial Plotter to see how the board translates the knob position into a change in brightness. The next sketch builds on the same circuit with a pushbutton and a servo. You can follow that progression in the [Session 3 lab](labs/session-3/README.md) or explore the waveform in the [interactive workbench](slides/PWM%20and%20ADC%20appendix/workbench.html).

As the course expanded, we used the ESP32 to read sensors, drive displays and experiment with wireless communication. The archive includes the [slides used in class](slides/) alongside the [code that ran on the boards](labs/). A larger project shows where those experiments led: an [ESP32-S3 voice assistant](projects/TEFO_Assistant/README.md).

## Start with the knob and LED

1. Download the repository using **Code → Download ZIP** and extract it. Keep the folders together so the browser demos can find their supporting files.
2. Open the [Session 3 lab guide](labs/session-3/README.md). For Stage A you’ll need a classic ESP32, a USB data cable, a breadboard, jumper wires, a potentiometer, an LED and a current-limiting resistor. Unplug the board while wiring and use 3.3 V for the potentiometer.
3. In Arduino IDE 2, install **esp32 by Espressif Systems** from Boards Manager. Open the [Stage A sketch](labs/session-3/Session_3_Stage_A/Session_3_Stage_A.ino), select **ESP32 Dev Module** and your USB port, then upload.
4. Turn the knob and watch the LED. Open **Serial Plotter** at **115200 baud** to see how the input reading and LED brightness change together. The [full sketch](labs/session-3/ESP32_Session_3_Lab/ESP32_Session_3_Lab.ino) adds a pushbutton and a servo.

Working without a board? Open the [PWM and ADC workbench](slides/PWM%20and%20ADC%20appendix/workbench.html) from your downloaded copy. Try changing the PWM duty cycle and watch how much of each cycle the signal stays high.

## Slides and lab notes

| If you want to… | Open |
| --- | --- |
| Revisit a lecture | [Slides](slides/) |
| Follow a signal between two devices | [Interactive I²C, SPI and UART demos](slides/session%204/interactive%20appindex/) |
| Scan for Wi-Fi networks or find a device’s I²C address | [Connection sketches](labs/connections/) |
| Draw on an OLED or send a picture to a colour TFT | [Display labs and browser editors](labs/displays/) |
| Read motion or GPS data, try a cellular modem, move a servo or play a tune | [Sensors and actuators](labs/modules/) |
| Record your voice and play it back on the XH-S3E-AI board | [ESP32-S3 audio lab](labs/audio/XH_S3E_Audio_Test/README.md) |

Each lab has its own wiring notes and upload instructions. Check the board model and pin numbers before connecting a part. For a lab with a browser interface, upload the matching sketch first, close Serial Monitor and Serial Plotter, then open the local HTML file in desktop Chrome or Edge and select the board’s USB port.

Stuck on a sketch? See [How to ask an AI for help](docs/prompting.md).

## Projects

**[TEFO voice assistant](projects/TEFO_Assistant/README.md)** brings the microphone, speaker, OLED and Wi-Fi together on one ESP32-S3. Hold the BOOT button to ask a question and watch the face animate as the board speaks. To run it with your own account, copy the [example settings](projects/TEFO_Assistant/secrets.example.h) to a local file named `secrets.h` and enter your Wi-Fi details and API keys there.

## Parts used across the labs

You don't need all of this to start. Stage A of Session 3 only needs the first line.

- Classic ESP32 DevKit V1 (ESP32-WROOM-32), USB data cable, breadboard, jumpers, potentiometer, LED, 330 Ω resistor, pushbutton
- SG90 servo and a separate 5 V supply
- 1.3" I²C OLED (SH1106/SSD1306) and 1.69" 240×280 ST7789 SPI TFT
- MPU6050, NEO-6M GPS (GY-GPS6MV2), SIM800L with a 4 V / 2 A supply, passive buzzer
- XH-S3E-AI V1.0 (ESP32-S3 N16R8) for the audio lab and TEFO

All sketches were tested with Arduino IDE 2 and **esp32 by Espressif Systems 3.3.x**. Older 2.x cores will not compile the LEDC code.

## About

I'm Ahmed Rabei, a fifth-year Electrical Engineering student at Palestine Polytechnic University (in my last semester). I put this course together and taught it to fellow students through the IMechE student community at PPU.

Questions and corrections are welcome through GitHub Issues.

## License

Code is under the [MIT License](LICENSE). Slides and guides are under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), so you can reuse them if you credit me.


# Session 3

Start with [Stage A](Session_3_Stage_A/Session_3_Stage_A.ino). Wire a potentiometer across 3V3 and GND with its wiper on GPIO34. Connect GPIO25 through a current-limiting resistor and LED to ground. Turn the knob to dim the LED and watch the traces in Serial Plotter at 115200 baud.

The [full lab](ESP32_Session_3_Lab/ESP32_Session_3_Lab.ino) adds a button between GPIO26 and GND and a servo on GPIO18. Power the servo from a separate regulated 5 V supply and join grounds.

## Try this prompt

> I'm using a normal ESP32 dev board with Arduino IDE (ESP32 core 3.x). I have a potentiometer with its middle pin on GPIO34 (outer pins on 3.3V and GND) and an LED on GPIO25 with a 330 ohm resistor. I want the knob to dim the LED and also move a servo on GPIO18 (1167 to 1833 microseconds at 50 Hz, with its own 5V supply and shared GND). A button on GPIO26 to GND should toggle control, and can you print the readings at 115200 baud for Serial Plotter?

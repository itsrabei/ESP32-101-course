# ESP32 Classic DevKit V1 module tests

Test one breakout at a time. Unplug power before moving wires. Open the matching sketch in Arduino IDE, select **ESP32 Dev Module** and your USB port, upload, then open Serial Monitor at **115200 baud**. Press EN to repeat startup messages. The sketches use only the ESP32 Arduino core.

## 07_MPU6050 — motion and temperature

For a breakout rated for 3.3 V input, connect VCC to 3V3, GND to GND, SDA to GPIO21 and SCL to GPIO22. Keep I²C pull-ups at 3.3 V. The sketch checks both AD0 address settings and reads the chip identity before sampling.

1. Rest the board flat. Expect about 1 g on the vertical axis, close to zero on the other two, and low gyro readings. Small offsets are normal.
2. Turn each face upward in succession. Gravity should move between X, Y and Z and reverse sign on opposite faces.
3. Rotate around each axis in both directions. Watch the corresponding gyro change sign during movement and settle again when held still.
4. Note the chip temperature after startup and after several minutes. This is the sensor die temperature. For a missing sensor, try the kit's 03_I2C_Scanner. An address acknowledgment alone does not establish chip identity.

## 08_NEO6M — serial reception and navigation

On the GY-GPS6MV2, connect GPS TX to GPIO16 and GND to GND. Leave GPS RX open. Use the supply voltage specified for your breakout's VCC input and verify its TX signal is 3.3 V compatible. The NEO-6M chip and the carrier's regulator have different supply requirements. Connect the patch antenna and place it face up with open sky.

| Serial Monitor result | What to check |
|---|---|
| Zero bytes in five seconds | Check supply, ground, and GPS TX to ESP32 RX. |
| Bytes arrive but zero valid sentences | Check UART voltage and saved receiver settings. The sketch expects the factory 9600-baud NMEA output. |
| Valid GGA, waiting for fix | UART works. Give a cold receiver several minutes outdoors and check antenna seating. |
| FIX | Check UTC, satellites used, altitude and coordinates against a familiar outdoor location. Coordinates are degrees and decimal minutes, followed by hemisphere. |

The raw checksum-verified sentences also expose RMC date, speed in knots and course, and GSV satellites in view. Walk outdoors and compare several RMC readings. Course is meaningful while moving. GPS output includes your location, so redact it before sharing logs. [u-blox NEO-6 data sheet](https://content.u-blox.com/sites/default/files/products/documents/NEO-6_DataSheet_%28GPS.G6-HW-09005%29.pdf)

## 09_SIM800L — modem terminal

Confirm the carrier's power input and UART levels before wiring. For bare SIM800L VBAT, use a regulated 4.0 V external supply capable of 2 A bursts with short power leads. Do not connect bare VBAT to ESP32 3V3, VIN or USB 5 V. A carrier explicitly marked for another input may include a regulator. Fit the GSM antenna with power off. Join supply ground, modem ground and ESP32 ground. Connect GPIO17 to modem RX and modem TX to GPIO16 using a UART level translator matched to the modem interface (2.8 V on the bare module) and the 3.3 V ESP32. Follow the carrier's PWRKEY instructions if it has a power button. [SIMCom hardware design](https://cdn.hackaday.io/files/1926178240925728/SIM800L_Hardware_Design_V1.00.pdf)

Set Serial Monitor's line ending to **Carriage return**. Send each line separately and wait for its reply.

| Send | Expected observation |
|---|---|
| `AT` | `OK`. Repeat a few times for autobaud. This works without a SIM. |
| `ATI` | Manufacturer/model or firmware identification. Check the model against the label. |
| `AT+CPIN?` | `READY` for a usable SIM. Power off before inserting a SIM. |
| `AT+CSQ` | First value is signal strength, 0–31. 99 means unknown. |
| `AT+CREG?` | Second value 1 or 5 means registered on home or roaming network. |
| `AT+COPS?` | Current operator after registration. |
| `AT+CGATT?` | 1 means packet service attached. |

If AT stays silent, check startup, common ground, crossed UART wires and the configured modem baud (the sketch uses 9600). Repeated startup messages during registration suggest checking the supply under load. Cellular tests need a SIM and a carrier offering compatible 2G service.

**Optional live tests** use your own second phone or a consenting recipient and may incur carrier charges.

- **Voice** — Send `ATD<number>;` with the full phone number in place of the placeholder. Confirm ringing, then send `ATH`. For incoming calls, call the SIM and look for `RING`. Send `ATA` to answer. Testing speech in both directions requires compatible mic and speaker connections on your carrier.
- **SMS** — Send `AT+CMGF=1`, then `AT+CMGS="<number>"`. At the `>` prompt select **No line ending**, enter your message and send `~` to submit it. The sketch translates that character to Ctrl-Z. Wait for `+CMGS` and check the receiving phone. Restore **Carriage return**. Reply from the phone and use `AT+CMGL="ALL"` to inspect stored texts.
- **Packet data** — After registration, send `AT+SAPBR=3,1,"CONTYPE","GPRS"`, then `AT+SAPBR=3,1,"APN","your-carrier-apn"` with the carrier's actual APN. Send `AT+SAPBR=1,1` and wait for its final reply. Query `AT+SAPBR=2,1` and look for connected state 1 and an assigned IP. Close with `AT+SAPBR=0,1`. Some plans require APN credentials. This checks bearer setup through IP allocation.

## 10_SG90_Servo — web servo controller

Connect SG90 signal (orange/yellow) to **GPIO18**, VCC (red) to a regulated **5 V** rail, and GND (brown/black) to common **GND** (do not power the servo from `3V3`). Open [10_SG90_Servo.ino](10_SG90_Servo/10_SG90_Servo.ino) in Arduino IDE and upload, close Serial Monitor, then open [ServoController.html](10_SG90_Servo/ServoController.html) in desktop Chrome or Edge. See [10_SG90_Servo/GUIDE.md](10_SG90_Servo/GUIDE.md) for Serial Monitor commands and pulse calibration.

## Try this prompt

> I have four modules to test one at a time on my classic ESP32 in Arduino IDE (all sharing GND): an MPU6050 (3.3V, SDA 21, SCL 22), a NEO-6M GPS (TX to GPIO16 at 9600 baud), a SIM800L (RX/TX on 16/17 with level shifting and a 4V 2A supply), and an SG90 servo (signal on GPIO18 with external 5V). Can you give me one short test sketch per module so I can check each part before building anything bigger? What should I look for in Serial Monitor for each one?

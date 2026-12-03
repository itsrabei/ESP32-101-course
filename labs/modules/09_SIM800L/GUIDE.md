# SIM800L GSM/GPRS Modem Terminal

This sketch bridges USB Serial to `Serial2` at 9600 baud so you can send AT commands directly to a SIM800L cellular module. It translates `~` to Ctrl-Z (to submit SMS messages) and `^` to Esc (to cancel), and works with Serial Monitor or the browser phone console.

## What you need

- Classic ESP32 DevKit V1 and USB data cable
- SIM800L module with GSM antenna and compatible 2G SIM card
- External regulated 4.0 V power supply capable of 2 A current bursts
- UART logic level translator (2.8 V modem side to 3.3 V ESP32 side, if using a bare module)
- Desktop Chrome or Edge browser (optional, for the GSM console)

## Wiring

| SIM800L pin | Connection |
|---|---|
| VBAT / VCC | External regulated 4.0 V (2 A burst) supply for bare modules (check carrier rating if using a breakout) |
| GND | Common GND shared between external supply, modem, and ESP32 |
| Modem TX | ESP32 GPIO16 (via 2.8 V to 3.3 V level shifter on bare modules) |
| Modem RX | ESP32 GPIO17 (via 3.3 V to 2.8 V level shifter on bare modules) |

## Upload and run

1. Open `09_SIM800L.ino` in Arduino IDE, select **ESP32 Dev Module** and your COM port, and upload. No extra libraries are needed.
2. Open Serial Monitor at 115200 baud with line ending set to **Carriage return**, and send each command one at a time:

| Command | Expected observation |
|---|---|
| `AT` | `OK` (repeat a few times for autobaud; works without a SIM) |
| `ATI` / `AT+GMR` | Model and firmware identification |
| `AT+CPIN?` | `READY` when a usable SIM is inserted |
| `AT+CSQ` | Signal strength `0–31` (`99` means unknown) |
| `AT+CREG?` | Second value `1` or `5` means registered (home or roaming) |
| `AT+COPS?` | Current network operator |
| `AT+CGATT?` | `1` means packet service attached |
| `AT+CBC` / `AT+CLAC` | Supply voltage in mV / list supported firmware commands |

3. Optional live tests (only with your own second phone or a consenting recipient; carrier charges may apply):
- Voice: `ATD<number>;` to dial, `AT+CLCC` for call state (`2` dialing, `3` alerting, `0` active, `4` incoming), `ATA` to answer, `ATH` to hang up, `AT+CEER` for last call error.
- SMS: `AT+CMGF=1`, then `AT+CMGS="<number>"`. At `>`, switch line ending to **No line ending**, type your text, and send `~` (Ctrl-Z). Restore **Carriage return** and use `AT+CMGL="ALL"` to read stored SMS.
- Packet data: `AT+SAPBR=3,1,"CONTYPE","GPRS"`, `AT+SAPBR=3,1,"APN","your-carrier-apn"`, `AT+SAPBR=1,1`, `AT+SAPBR=2,1` (check for state `1` and an IP), then `AT+SAPBR=0,1`.
4. For the browser console, close Serial Monitor, open [GsmConsole.html](GsmConsole.html) in desktop Chrome or Edge, and click Connect USB.

## Cautions

- Never power a bare SIM800L VBAT pin from ESP32 `3V3`, `VIN`, or USB 5 V; it needs 4.0 V with 2 A peak capability and short power leads.
- Always power off before inserting a SIM card or attaching the GSM antenna.
- Use a level translator on RX/TX when wiring a 2.8 V bare SIM800L to the 3.3 V ESP32.
- If the modem keeps rebooting during network registration, your power supply is drooping under load.
- Keep this folder inside `labs/modules` because `GsmConsole.html` loads `../module-serial.js` and `../module-console.css`.

## Try this prompt

> I have a SIM800L GSM module with a SIM card and antenna, powered by a separate 4V 2A supply with GND shared with my classic ESP32. Modem TX goes to GPIO16 and GPIO17 goes to modem RX through a level shifter. Can you write an Arduino IDE sketch that forwards Serial Monitor commands to UART2, plus a basic browser console so I can test AT commands, calls, and SMS? What AT command tells me if the modem is talking?

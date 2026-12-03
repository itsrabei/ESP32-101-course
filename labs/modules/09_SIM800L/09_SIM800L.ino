// Set Serial Monitor to Carriage return. See MODULE_TESTS.md for commands.
void setup() {
  Serial.begin(115200);
  Serial2.begin(9600, SERIAL_8N1, 16, 17);
  delay(500);
  Serial.println("SIM800L terminal ready. Send AT. For SMS, type ~ to send Ctrl-Z or ^ to cancel.");
}

void loop() {
  while (Serial2.available()) Serial.write(Serial2.read());
  while (Serial.available()) {
    int c = Serial.read();
    if (c == '~') Serial2.write(26);
    else if (c == '^') Serial2.write(27);
    else Serial2.write(c);
  }
}

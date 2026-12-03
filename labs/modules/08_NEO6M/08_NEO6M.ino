// UART2 receives NMEA. Leave GPIO17 and GPS RX disconnected.
char sentence[100];
size_t used = 0;
bool collecting = false;
unsigned bytesSeen = 0, valid = 0;
unsigned long lastReport = 0;

void inspectSentence() {
  char *star = strchr(sentence, '*');
  if (!star || strlen(star + 1) != 2 || !isxdigit(star[1]) || !isxdigit(star[2])) return;
  uint8_t checksum = 0;
  for (char *p = sentence + 1; p < star; ++p) checksum ^= *p;
  if (checksum != strtoul(star + 1, nullptr, 16)) return;
  ++valid;
  Serial.println(sentence);
  if (strncmp(sentence + 3, "GGA,", 4) != 0) return;
  *star = 0;
  char *fields = sentence;
  char *f[11];
  for (int i = 0; i < 11; ++i) {
    f[i] = strsep(&fields, ",");
    if (!f[i]) return;
  }
  if (atoi(f[6]) == 0) Serial.println("GPS link OK. Waiting for satellite fix.");
  else Serial.printf("FIX UTC %s | lat %s %s | lon %s %s | satellites %s | HDOP %s | altitude %s %s\n",
    f[1], f[2], f[3], f[4], f[5], f[7], f[8], f[9], f[10]);
}

volatile uint32_t pulseCount = 0;
void IRAM_ATTR countPulse() { ++pulseCount; }
bool pulseTest = false;
uint32_t previousCount = 0;

void setup() {
  Serial.begin(115200);
  Serial2.begin(9600, SERIAL_8N1, 16, 17);
}

void loop() {
  int command = Serial.read();
  if (command == 'p' || command == 'P') {
    if (!pulseTest) {
      pinMode(27, INPUT_PULLDOWN);
      attachInterrupt(digitalPinToInterrupt(27), countPulse, RISING);
      pulseTest = true;
    }
    previousCount = pulseCount;
    Serial.println("Counting optional time pulses on GPIO27.");
  }
  while (Serial2.available()) {
    char c = Serial2.read();
    ++bytesSeen;
    if (c == '$') { used = 0; collecting = true; }
    if (!collecting || c == '\r') continue;
    if (c == '\n') {
      sentence[used] = 0;
      inspectSentence();
      collecting = false;
    } else if (used < sizeof(sentence)-1) sentence[used++] = c;
    else collecting = false;
  }
  if (millis() - lastReport >= 5000) {
    Serial.printf("Last 5 s: %u bytes, %u checksum-valid NMEA sentences\n", bytesSeen, valid);
    if (pulseTest) {
      uint32_t current = pulseCount;
      Serial.printf("Time-pulse rising edges: %lu\n", (unsigned long)(current-previousCount));
      previousCount = current;
    }
    lastReport = millis();
    bytesSeen = valid = 0;
  }
}


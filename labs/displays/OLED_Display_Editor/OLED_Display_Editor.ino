// Example 04 wiring: SDA 21, SCL 22. Upload, then open the shared display editor.
#include <Wire.h>
#include <U8g2lib.h>

#if CONFIG_IDF_TARGET_ESP32S3
constexpr int oledSda = SDA, oledScl = SCL;
#else
constexpr int oledSda = 21, oledScl = 22;
#endif

U8G2_SH1106_128X64_NONAME_F_HW_I2C oled(U8G2_R0, U8X8_PIN_NONE, oledScl, oledSda);
// For SSD1306 panels use U8G2_SSD1306_128X64_NONAME_F_HW_I2C above.
bool ready = false;
struct LoopFrame {
  uint32_t duration;
  uint8_t pixels[1024];
};
LoopFrame *active = nullptr, *incoming = nullptr;
unsigned activeCount = 0, incomingCount = 0, received = 0, nextFrame = 0;
uint32_t lastUpload = 0, lastDraw = 0, interval = 0;
char line[2080];
unsigned used = 0;
int nextRow = 0;

void setup() {
  Serial.setRxBufferSize(4096);
  Serial.begin(115200);
  if (!Wire.begin(oledSda, oledScl, 400000)) return;
  for (int addr = 0x3c; addr <= 0x3d; ++addr) {
    Wire.beginTransmission(addr);
    if (Wire.endTransmission() != 0) continue;
    oled.setI2CAddress(addr << 1);
    oled.setBusClock(400000);
    oled.begin();
    oled.clearBuffer();
    oled.setFont(u8g2_font_6x12_tf);
    oled.drawStr(4, 32, "Ready for editor");
    oled.sendBuffer();
    ready = true;
    break;
  }
}

void discardUpload() {
  free(incoming);
  incoming = nullptr;
  incomingCount = received = 0;
}

int hexDigit(char c) {
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'a' && c <= 'f') return c - 'a' + 10;
  return -1;
}

bool receiveLine() {
  if (used >= sizeof(line)) return false;
  line[used] = 0;
  if (ready && strncmp(line, "LOOP ", 5) == 0) {
    discardUpload();
    char *end;
    unsigned long count = strtoul(line + 5, &end, 10);
    if (*end || !count || count > 4096 || !(incoming = (LoopFrame*)calloc(count, sizeof(LoopFrame)))) {
      Serial.println("ERROR LOOP_MEMORY");
      return true;
    }
    incomingCount = count;
    lastUpload = millis();
    Serial.println("LOOP READY");
    return true;
  }
  if (incoming && line[0] == 'F' && used == 2057) {
    if (received >= incomingCount) return false;
    LoopFrame &frame = incoming[received];
    uint32_t delayMs = 0;
    for (int i = 1; i <= 8; ++i) {
      int digit = hexDigit(line[i]);
      if (digit < 0) return false;
      delayMs = (delayMs << 4) | digit;
    }
    frame.duration = delayMs;
    for (unsigned i = 0; i < sizeof(frame.pixels); ++i) {
      int hi = hexDigit(line[9+2*i]), lo = hexDigit(line[10+2*i]);
      if (hi < 0 || lo < 0) return false;
      frame.pixels[i] = (hi << 4) | lo;
    }
    lastUpload = millis();
    Serial.printf("FRAME %u\n", received++);
    return true;
  }
  if (incoming && strcmp(line,"PLAY") == 0 && received == incomingCount) {
    free(active);
    active = incoming;
    activeCount = incomingCount;
    incoming = nullptr;
    nextFrame = interval = 0;
    Serial.println("PLAYING");
    return true;
  }
  if (strcmp(line,"STOP") == 0) {
    discardUpload();
    free(active);
    active = nullptr;
    Serial.println("STOPPED");
    return true;
  }
  if (used == 5 && memcmp(line, "HELLO", 5) == 0) {
    nextRow = 0;
    Serial.println(ready ? "OLED128x64" : "ERROR OLED_NOT_FOUND");
    return true;
  }
  if (!ready || used != 131) return false;
  int y = 0;
  for (int i = 0; i < 3; ++i) {
    if (line[i] < '0' || line[i] > '9') return false;
    y = 10*y + line[i] - '0';
  }
  if (y != nextRow) return false;
  for (int x = 0; x < 128; ++x) {
    if (line[3+x] != '0' && line[3+x] != '1') return false;
  }
  if (y == 0) { free(active); active = nullptr; oled.clearBuffer(); }
  for (int x = 0; x < 128; ++x) {
    if (line[3+x] == '1') oled.drawPixel(x,y);
  }
  if (y == 63) oled.sendBuffer();
  nextRow = (y+1) % 64;
  Serial.printf("OK %d\n", y);
  return true;
}

void loop() {
  while (Serial.available()) {
    char c = Serial.read();
    if (c == '\n') {
      if (used && !receiveLine()) Serial.println("ERROR");
      used = 0;
    } else if (used < sizeof(line)) line[used++] = c;
  }
  if (incoming && millis() - lastUpload >= 30000) discardUpload();
  if (active && millis() - lastDraw >= interval) {
    const LoopFrame &frame = active[nextFrame];
    lastDraw = millis();
    interval = frame.duration;
    memcpy(oled.getBufferPtr(), frame.pixels, sizeof(frame.pixels));
    oled.sendBuffer();
    nextFrame = (nextFrame + 1) % activeCount;
    if (activeCount == 1) { free(active); active = nullptr; }
  }}



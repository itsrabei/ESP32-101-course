// 240x280 ST7789. Same 3.3 V wiring and libraries as example 05.
// SCK 18, MOSI 23, CS 14, DC 27, RST 33.
#include <SPI.h>
#include <Adafruit_GFX.h>
#include <Adafruit_ST7789.h>

Adafruit_ST7789 tft(14, 27, 33);
constexpr unsigned width = 240, height = 280;
constexpr unsigned rowLength = 3 + 4 * width;
char line[rowLength + 1];
unsigned used = 0;
uint16_t pixels[width];

// Each row stores either RGB565 bytes or (count, RGB565) runs.
struct ColorFrame {
  uint32_t duration;
  uint8_t *rows[height];
};
struct Timeline {
  ColorFrame *frames = nullptr;
  unsigned count = 0;
};
Timeline active, staging;
unsigned incomingFrame = 0, incomingRow = height, nextFrame = 0;
uint32_t lastUpload = 0, lastDraw = 0, interval = 0;

void release(Timeline &timeline) {
  for (unsigned i = 0; i < timeline.count; i++)
    for (auto row : timeline.frames[i].rows) free(row);
  free(timeline.frames);
  timeline = Timeline{};
}

bool memoryError() {
  release(staging);
  Serial.println("ERROR LOOP_MEMORY");
  return true;
}

int nibble(char c) {
  if (c >= '0' && c <= '9') return c-'0';
  if (c >= 'a' && c <= 'f') return c-'a'+10;
  return -1;
}

bool number(const char *s, uint32_t &result) {
  if (!*s) return false;
  uint64_t n = 0;
  while (*s) {
    if (*s < '0' || *s > '9') return false;
    n = n*10+(*s++ - '0');
    if (n > UINT32_MAX) return false;
  }
  result = n;
  return true;
}

bool loopCommand() {
  if (strncmp(line,"LOOP ",5)==0) {
    uint32_t count;
    release(staging);
    if (!number(line+5,count) || !count) return false;
    if (count > 4096 || !(staging.frames = (ColorFrame*)calloc(count,sizeof(ColorFrame)))) return memoryError();
    staging.count = count;
    incomingFrame = 0;
    incomingRow = height;
    lastUpload = millis();
    Serial.println("LOOP READY");
    return true;
  }
  if (strcmp(line,"STOP")==0) {
    release(active);
    release(staging);
    Serial.println("STOPPED");
    return true;
  }
  if (!staging.frames) return false;
  lastUpload = millis();
  if (strncmp(line,"FRAME ",6)==0 && incomingFrame < staging.count && incomingRow == height) {
    if (!number(line+6,staging.frames[incomingFrame].duration)) return false;
    incomingRow = 0;
    Serial.printf("FRAME %u\n",incomingFrame);
    return true;
  }
  if (strcmp(line,"PLAY")==0 && incomingFrame == staging.count) {
    release(active);
    active = staging;
    staging = Timeline{};
    nextFrame = interval = 0;
    Serial.println("PLAYING");
    return true;
  }
  if (incomingRow >= height || (line[0]!='R' && line[0]!='U')) return false;
  const bool runs = line[0]=='R';
  const unsigned digits = used-1;
  if (!digits || (runs ? digits%6 != 0 : digits != 4*width)) return false;
  uint8_t *row = (uint8_t*)malloc(1+digits/2);
  if (!row) return memoryError();
  row[0] = runs;
  unsigned total = 0;
  for (unsigned i=0; i<digits/2; i++) {
    int hi = nibble(line[1+2*i]), lo = nibble(line[2+2*i]);
    if (hi<0 || lo<0) { free(row); return false; }
    row[1+i] = (hi<<4)|lo;
    if (runs && i%3==0) {
      if (!row[1+i]) { free(row); return false; }
      total += row[1+i];
    }
  }
  if (runs && total != width) { free(row); return false; }
  staging.frames[incomingFrame].rows[incomingRow] = row;
  Serial.printf("ROW %u\n",incomingRow++);
  if (incomingRow == height) incomingFrame++;
  return true;
}

void playFrame() {
  if (!active.frames || millis()-lastDraw < interval) return;
  const ColorFrame &frame = active.frames[nextFrame];
  lastDraw = millis();
  interval = frame.duration;
  tft.startWrite();
  tft.setAddrWindow(0,0,width,height);
  for (auto row : frame.rows) {
    const bool runs = *row++;
    unsigned x = 0;
    while (x < width) {
      unsigned count = runs ? *row++ : 1;
      uint16_t color = (row[0]<<8)|row[1];
      row += 2;
      while (count--) pixels[x++] = color;
    }
    tft.writePixels(pixels,width);
  }
  tft.endWrite();
  nextFrame = (nextFrame+1)%active.count;
  if (active.count==1) release(active);
}

bool displayRow() {
  if (used != rowLength) return false;
  unsigned y = 0;
  for (unsigned i = 0; i < 3; ++i) {
    if (line[i] < '0' || line[i] > '9') return false;
    y = y * 10 + line[i] - '0';
  }
  if (y >= height) return false;
  for (unsigned x = 0; x < width; ++x) {
    uint16_t pixel = 0;
    for (unsigned digit = 0; digit < 4; ++digit) {
      char c = line[3 + 4*x + digit];
      unsigned value;
      if (c >= '0' && c <= '9') value = c - '0';
      else if (c >= 'a' && c <= 'f') value = 10 + c - 'a';
      else return false;
      pixel = (pixel << 4) | value;
    }
    pixels[x] = pixel;
  }
  if (active.frames) release(active);
  tft.drawRGBBitmap(0, y, pixels, width, 1);
  Serial.printf("OK %u\n", y);
  return true;
}

void setup() {
  Serial.setRxBufferSize(4096);
  Serial.begin(115200);
  SPI.begin(18, -1, 23, 14);
  tft.init(width, height);
  tft.setRotation(0);
  tft.invertDisplay(true);
  tft.fillScreen(ST77XX_BLACK);
  tft.setCursor(12, 20);
  tft.setTextColor(ST77XX_WHITE);
  tft.setTextSize(2);
  tft.print("Ready for image");
}

void loop() {
  while (Serial.available()) {
    char c = Serial.read();
    if (c == '\n') {
      if (used == 5 && memcmp(line, "HELLO", 5) == 0) Serial.println("TFT240x280");
      else if (used && used < sizeof(line)) {
        line[used] = 0;
        if (!(line[0] >= '0' && line[0] <= '9' ? displayRow() : loopCommand())) Serial.println("ERROR");
      } else if (used) Serial.println("ERROR");
      used = 0;
    } else if (used < sizeof(line)) {
      line[used++] = c;
    }
  }
  if (staging.frames && millis()-lastUpload >= 30000) release(staging);
  playFrame();
}


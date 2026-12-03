#include <Wire.h>

uint8_t address = 0x68;
bool ready = false;
uint8_t sensorId = 0;

bool readBytes(uint8_t reg, uint8_t *data, size_t count) {
  Wire.beginTransmission(address);
  Wire.write(reg);
  if (Wire.endTransmission(false) != 0 || Wire.requestFrom(address, count) != count) return false;
  for (size_t i = 0; i < count; ++i) data[i] = Wire.read();
  return true;
}

bool setRegister(uint8_t reg, uint8_t value) {
  Wire.beginTransmission(address);
  Wire.write(reg);
  Wire.write(value);
  uint8_t status = Wire.endTransmission();
  if (status) Serial.printf("Setup write to register 0x%02X failed (Wire status %u).\n", reg, status);
  return status == 0;
}

float bias[6];
unsigned accelMask, gyroMask;
bool calibrated = false;

bool sample(float value[6], float &temperature) {
  uint8_t data[14];
  if (!readBytes(0x3B, data, sizeof(data))) return false;
  int16_t raw[7];
  for (int i = 0; i < 7; ++i) raw[i] = int16_t(data[2*i] << 8 | data[2*i+1]);
  for (int i = 0; i < 3; ++i) {
    value[i] = raw[i] / 16384.0f;
    value[i+3] = raw[i+4] / 131.0f;
  }
  temperature = sensorId == 0x70 ? raw[3] / 333.87f + 21.0f : raw[3] / 340.0f + 36.53f;
  return true;
}

bool calibrate() {
  float total[6] = {}, low[6], high[6];
  for (int n = 0; n < 100; ++n) {
    float v[6], temperature;
    if (!sample(v, temperature)) return false;
    for (int i = 0; i < 6; ++i) {
      if (!n) low[i] = high[i] = v[i];
      low[i] = min(low[i], v[i]);
      high[i] = max(high[i], v[i]);
      total[i] += v[i];
    }
    delay(10);
  }
  for (int i = 0; i < 6; ++i) {
    float expected = i == 2 ? 1.0f : 0.0f;
    float offset = total[i]/100 - expected;
    if (high[i]-low[i] > (i < 3 ? 0.08f : 3.0f) ||
        fabs(offset) > (i < 3 ? 0.18f : 15.0f)) return false;
    bias[i] = offset;
  }
  accelMask = gyroMask = 0;
  return true;
}

void checkDirection(float *v, unsigned &mask, bool gyro) {
  int axis = 0;
  for (int i = 1; i < 3; ++i) if (fabs(v[i]) > fabs(v[axis])) axis = i;
  float magnitude = fabs(v[axis]);
  if (gyro ? magnitude < 35 : fabs(magnitude-1) > 0.15) return;
  for (int i = 0; i < 3; ++i)
    if (i != axis && fabs(v[i]) > (gyro ? magnitude/2 : 0.20)) return;
  unsigned bit = 1u << (2*axis + (v[axis] < 0));
  if (!(mask & bit)) {
    mask |= bit;
    Serial.printf("PASS %s %c%c\n", gyro ? "rotation" : "gravity", v[axis]<0 ? '-' : '+', "XYZ"[axis]);
    if (gyroMask == 63 && accelMask == 63) Serial.println("PASS all 12 directions");
  }
}
void setup() {
  Serial.begin(115200);
  delay(500);
  Wire.begin(21, 22, 100000);
}

void loop() {
  if (!ready) {
    bool found = false;
    for (uint8_t candidate = 0x68; candidate <= 0x69; ++candidate) {
      address = candidate;
      uint8_t id;
      Wire.beginTransmission(address);
      if (Wire.endTransmission() != 0) continue;
      found = true;
      if (!readBytes(0x75, &id, 1)) {
        Serial.printf("Address 0x%02X acknowledged, WHO_AM_I read failed.\n", address);
        continue;
      }
      Serial.printf("Address 0x%02X, WHO_AM_I = 0x%02X (supported: 0x68 or 0x70)\n", address, id);
      if (id == 0x68 || id == 0x70) {
        sensorId = id;
        ready = setRegister(0x6B, 1) && setRegister(0x1B, 0) && setRegister(0x1C, 0);
        if (ready) break;
      }
    }
    if (ready) Serial.println("Set board level, +Z up. Keep still and send C to calibrate.");
    else if (!found) Serial.println("No response at 0x68 or 0x69.");
    delay(ready ? 500 : 2000);
    return;
  }
  int command = Serial.read();
  if (command == 'c' || command == 'C') {
    calibrated = calibrate();
    Serial.println(calibrated ? "Calibrated. Test six faces, then both rotations on each axis." :
      "Calibration failed. Check wiring, keep level with +Z up, then send C again.");
  }
  if (!calibrated) { delay(10); return; }
  float v[6], temperature;
  if (!sample(v, temperature)) {
    ready = calibrated = false;
    Serial.println("Sample failed. Rechecking sensor.");
    return;
  }
  for (int i = 0; i < 6; ++i) v[i] -= bias[i];
  if (fabs(v[3]) < 5 && fabs(v[4]) < 5 && fabs(v[5]) < 5)
    checkDirection(v, accelMask, false);
  checkDirection(v+3, gyroMask, true);
  Serial.printf("Accel XYZ(g) %.2f %.2f %.2f | Gyro XYZ(deg/s) %.1f %.1f %.1f | Chip %.1f C\n",
    v[0], v[1], v[2], v[3], v[4], v[5], temperature);
  delay(80);
}

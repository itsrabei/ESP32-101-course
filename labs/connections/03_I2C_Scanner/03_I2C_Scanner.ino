// ESP32-WROOM-32 standard I2C pins: SDA=GPIO21, SCL=GPIO22.
// OLED: VCC=3V3, GND=GND, SDA=GPIO21, SCL=GPIO22.
#include <Wire.h>

bool busReady = false;

void setup() {
  Serial.begin(115200);
  delay(500);
  Serial.println("\n=== I2C SCANNER ===");
  busReady = Wire.begin(21, 22, 100000);
  if (!busReady) Serial.println("FAIL: could not initialise I2C.");
}

void loop() {
  if (!busReady) {
    delay(1000);
    return;
  }
  int found = 0;
  int errors = 0;
  Serial.println("Searching I2C addresses...");
  for (uint8_t address = 0x08; address <= 0x77; ++address) {
    Wire.beginTransmission(address);
    uint8_t result = Wire.endTransmission();
    if (result == 0) {
      Serial.printf("Found device at 0x%02X\n", address);
      found++;
    } else if (result != 2) {
      errors++;
    }
  }
  if (found == 0) Serial.println("No devices found: check power and SDA/SCL wiring.");
  else Serial.printf("Total devices: %d\n", found);
  if (errors) Serial.printf("I2C bus errors at %d addresses. Check wiring and pull-ups.\n", errors);
  delay(3000);
}

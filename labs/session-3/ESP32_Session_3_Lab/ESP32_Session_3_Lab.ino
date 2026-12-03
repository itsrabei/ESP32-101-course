// Session 3 - Classic ESP32, Arduino-ESP32 core 3.x
// LED on channel 0; servo on channel 8 (separate LEDC groups).
const int POT = 34, LED = 25, BTN = 26, SERVO = 18;
const int SERVO_MIN = 1167, SERVO_MAX = 1833; // us
unsigned long lastControl = 0, lastPlot = 0, lastChange = 0;
bool enabled = true, stable = HIGH, lastRaw = HIGH;
bool pwmOK = false;
int raw = 0, duty = 0, outDuty = 0, angle = 90;

void setup() {
  Serial.begin(115200);
  pinMode(BTN, INPUT_PULLUP);
  analogReadResolution(12);
  analogSetPinAttenuation(POT, ADC_11db);
  bool ledOK = ledcAttachChannel(LED, 1000, 8, 0);
  bool servoOK = ledcAttachChannel(SERVO, 50, 14, 8);
  pwmOK = ledOK && servoOK;
  if (!pwmOK) Serial.println("PWM setup failed; check board.");
}
void loop() {
  if (!pwmOK) return;
  unsigned long now = millis();
  updateButton(now);
  if (now - lastControl >= 20) {
    lastControl = now;
    raw = analogRead(POT);
    duty = map(raw, 0, 4095, 0, 255);
    angle = map(raw, 0, 4095, 30, 150);
    int pulse = map(angle, 30, 150, SERVO_MIN, SERVO_MAX);
    ledcWrite(SERVO, (pulse * 16384UL + 10000) / 20000);
    outDuty = enabled ? duty : 0;
    analogWrite(LED, outDuty);
  }
  // Loop continues on the next slide.
// Continue inside loop():
  if (now - lastPlot >= 100) {
    lastPlot = now;
    Serial.print("ADC_pct:"); Serial.print(raw * 100.0 / 4095);
    Serial.print(" LED_pct:"); Serial.print(outDuty * 100.0 / 255);
    Serial.print(" Angle_pct:"); Serial.println(angle * 100.0 / 180);
  }
}
void updateButton(unsigned long now) {
  bool r = digitalRead(BTN);
  if (r != lastRaw) {
    lastRaw = r;
    lastChange = now;
  }
  if (now - lastChange >= 30 && r != stable) {
    stable = r;
    if (stable == LOW) enabled = !enabled;
  }
}

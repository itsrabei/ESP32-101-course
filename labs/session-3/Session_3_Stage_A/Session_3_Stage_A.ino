// Stage A: potentiometer + LED, classic ESP32 core 3.x
const int POT = 34, LED = 25;
unsigned long last = 0;
void setup() {
  Serial.begin(115200);
  analogReadResolution(12);
  analogSetPinAttenuation(POT, ADC_11db);
  pinMode(LED, OUTPUT);
}
void loop() {
  unsigned long now = millis();
  if (now - last >= 100) {
    last = now;
    int raw = analogRead(POT);
    int duty = map(raw, 0, 4095, 0, 255);
    analogWrite(LED, duty);
    Serial.printf("ADC_pct:%.1f LED_pct:%.1f\n",
                  raw * 100.0 / 4095, duty * 100.0 / 255);
  }
}

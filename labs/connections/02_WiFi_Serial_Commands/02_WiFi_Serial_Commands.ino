// ESP32-WROOM-32: interactive Wi-Fi diagnostic over USB Serial Monitor.
// Serial Monitor: 115200 baud, line ending = Newline.
// Commands: help | scan | connect YOUR_SSID|YOUR_PASSWORD | status | ap | apoff | disconnect
#include <WiFi.h>

void printStatus() {
  Serial.printf("STA status code: %d\n", (int)WiFi.status());
  if (WiFi.status() == WL_CONNECTED) {
    Serial.print("Connected to: "); Serial.println(WiFi.SSID());
    Serial.print("Local IP: "); Serial.println(WiFi.localIP());
    Serial.print("RSSI (dBm): "); Serial.println(WiFi.RSSI());
    Serial.print("STA MAC: "); Serial.println(WiFi.macAddress());
  } else {
    Serial.println("Station is not connected.");
  }
}

void scanNetworks() {
  Serial.println("Scanning nearby Wi-Fi networks...");
  int count = WiFi.scanNetworks();
  if (count < 0) {
    Serial.printf("Scan error: %d\n", count);
  } else {
    Serial.printf("Networks found: %d\n", count);
    for (int i = 0; i < count; i++) {
      Serial.printf("%2d | %-24s | %4d dBm | ch %d\n",
                    i + 1, WiFi.SSID(i).c_str(), WiFi.RSSI(i), WiFi.channel(i));
    }
  }
  WiFi.scanDelete();
}

void connectNetwork(const String &argument) {
  int split = argument.indexOf('|');
  if (split <= 0) {
    Serial.println("Use: connect MyNetwork|MyPassword");
    return;
  }
  String ssid = argument.substring(0, split);
  String password = argument.substring(split + 1);
  if (ssid.length() > 32 || password.length() > 64) {
    Serial.println("SSID or password exceeds the Wi-Fi length limit.");
    return;
  }
  Serial.print("Connecting to: "); Serial.println(ssid);
  wl_status_t status = WiFi.begin(ssid.c_str(), password.c_str());
  if (status == WL_CONNECT_FAILED) {
    Serial.println("FAIL: could not start Wi-Fi connection.");
    return;
  }
  unsigned long started = millis();
  while ((WiFi.status() != WL_CONNECTED || WiFi.SSID() != ssid ||
          WiFi.localIP() == IPAddress(0, 0, 0, 0)) && millis() - started < 15000) {
    Serial.print('.');
    delay(500);
  }
  Serial.println();
  if (WiFi.status() == WL_CONNECTED && WiFi.SSID() == ssid &&
      WiFi.localIP() != IPAddress(0, 0, 0, 0)) {
    Serial.println("PASS: Wi-Fi association and DHCP succeeded.");
  } else {
    WiFi.disconnect();
    Serial.println("Connection did not complete. Check credentials and 2.4 GHz network.");
  }
  printStatus();
}

void setup() {
  Serial.begin(115200);
  Serial.setTimeout(100);
  delay(1000);
  WiFi.persistent(false); // Do not save test Wi-Fi credentials to flash.
  WiFi.mode(WIFI_STA);
  Serial.println("\n=== ESP32 Wi-Fi TEST ===");
  Serial.println("Commands: help, scan, connect SSID|PASSWORD, status, ap, apoff, disconnect");
  Serial.println("'ap' creates hotspot ESP32-QC-Test, password Esp32Test123");
  scanNetworks();
}

void loop() {
  if (!Serial.available()) return;
  String cmd = Serial.readStringUntil('\n');
  // Strip CR from CRLF while preserving spaces in the SSID or password.
  if (cmd.endsWith("\r")) cmd.remove(cmd.length() - 1);
  if (cmd.equalsIgnoreCase("scan")) {
    scanNetworks();
  } else if (cmd.startsWith("connect ")) {
    connectNetwork(cmd.substring(8));
  } else if (cmd.equalsIgnoreCase("status")) {
    printStatus();
  } else if (cmd.equalsIgnoreCase("disconnect")) {
    WiFi.disconnect();
    Serial.println("Disconnected from Wi-Fi.");
  } else if (cmd.equalsIgnoreCase("ap")) {
    WiFi.mode(WIFI_AP_STA);
    bool ok = WiFi.softAP("ESP32-QC-Test", "Esp32Test123");
    Serial.println(ok ? "PASS: hotspot started." : "FAIL: hotspot not started.");
    if (ok) { Serial.print("Hotspot IP: "); Serial.println(WiFi.softAPIP()); }
  } else if (cmd.equalsIgnoreCase("apoff")) {
    bool ok = WiFi.mode(WIFI_STA);
    Serial.println(ok ? "Hotspot stopped." : "FAIL: could not stop hotspot.");
  } else if (cmd.equalsIgnoreCase("help")) {
    Serial.println("scan | connect SSID|PASSWORD | status | ap | apoff | disconnect");
  } else if (cmd.length()) {
    Serial.println("Unknown command. Type help.");
  }
}

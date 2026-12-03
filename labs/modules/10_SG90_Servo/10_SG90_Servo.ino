// Classic ESP32 DevKit V1 (Arduino-ESP32 core 3.x) — SG90 Servo Controller.
// Wiring: SG90 Signal (orange/yellow) -> GPIO18, VCC (red) -> 5 V rail, GND (brown/black) -> common GND.
// Serial Monitor / Web Serial: 115200 baud, Newline line ending.
// Commands:
//   HELLO | STATUS
//   ANG <0..180> (or bare number 0..180)
//   STEP <-180..180>
//   US <400..2600>
//   SPEED <0..360>           (deg/s; 0 = instant jump)
//   LIMITS <minUs> <maxUs>   (400..2600, minUs + 200 <= maxUs)
//   SWEEP <minDeg> <maxDeg> <degPerSec>
//   SEQ <a1>:<ms1>,<a2>:<ms2>,... [LOOP]
//   STOP | DETACH | HOLD <0|1>

constexpr int SERVO_PIN = 18;
constexpr int SERVO_CHANNEL = 8;
constexpr uint32_t SERVO_FREQ = 50;
constexpr uint8_t SERVO_RES = 14;
constexpr uint32_t SERVO_PERIOD_US = 20000;
constexpr uint32_t SERVO_MAX_DUTY = 1u << SERVO_RES;

constexpr unsigned long MOTION_TICK_MS = 20;
constexpr unsigned long TELEMETRY_MS = 80;
constexpr size_t MAX_SEQ_STEPS = 16;

enum MotionMode { MODE_IDLE, MODE_MOVE, MODE_SWEEP, MODE_SEQ };

struct SeqStep {
  float angle;
  unsigned long holdMs;
};

int minPulseUs = 500;
int maxPulseUs = 2400;
float currentAngle = 90.0f;
float targetAngle = 90.0f;
float speedDegPerSec = 0.0f;
int currentPulseUs = 1450;
bool servoActive = true;
bool pwmOK = false;
MotionMode mode = MODE_IDLE;

// Sweep state
float sweepMin = 0.0f;
float sweepMax = 180.0f;
float sweepSpeed = 60.0f;
bool sweepForward = true;
unsigned long sweepDwellUntil = 0;

// Sequence state
SeqStep seqSteps[MAX_SEQ_STEPS];
size_t seqCount = 0;
size_t seqIndex = 0;
bool seqLoop = false;
unsigned long seqHoldUntil = 0;

unsigned long lastMotionMs = 0;
unsigned long lastTelemetryMs = 0;
char cmdBuf[256];
size_t cmdLen = 0;

float clampFloat(float v, float lo, float hi) {
  if (v < lo) return lo;
  if (v > hi) return hi;
  return v;
}

int angleToUs(float angle) {
  float a = clampFloat(angle, 0.0f, 180.0f);
  return (int)lroundf(minPulseUs + (a / 180.0f) * (maxPulseUs - minPulseUs));
}

float usToAngle(int us) {
  if (maxPulseUs <= minPulseUs) return 0.0f;
  float clamped = clampFloat((float)us, (float)minPulseUs, (float)maxPulseUs);
  return ((clamped - minPulseUs) / (float)(maxPulseUs - minPulseUs)) * 180.0f;
}

const char *modeName() {
  if (!servoActive) return "DETACHED";
  switch (mode) {
    case MODE_MOVE: return "MOVE";
    case MODE_SWEEP: return "SWEEP";
    case MODE_SEQ: return "SEQ";
    default: return "IDLE";
  }
}

void writeServoPulse(int pulseUs) {
  currentPulseUs = pulseUs;
  if (!pwmOK) return;
  if (!servoActive) {
    ledcWrite(SERVO_PIN, 0);
    return;
  }
  uint32_t duty = ((uint32_t)pulseUs * SERVO_MAX_DUTY + SERVO_PERIOD_US / 2) / SERVO_PERIOD_US;
  ledcWrite(SERVO_PIN, duty);
}

void emitStatus() {
  Serial.printf("SERVO angle=%.1f target=%.1f us=%d mode=%s speed=%.0f minUs=%d maxUs=%d active=%d\n",
                currentAngle, targetAngle, currentPulseUs, modeName(),
                speedDegPerSec, minPulseUs, maxPulseUs, servoActive ? 1 : 0);
  lastTelemetryMs = millis();
}

void moveToAngle(float angle, bool allowRamp) {
  targetAngle = clampFloat(angle, 0.0f, 180.0f);
  servoActive = true;
  if (!allowRamp || speedDegPerSec <= 0.0f || fabsf(targetAngle - currentAngle) < 0.05f) {
    currentAngle = targetAngle;
    mode = MODE_IDLE;
    writeServoPulse(angleToUs(currentAngle));
  } else {
    mode = MODE_MOVE;
  }
  emitStatus();
}

bool parseNumber(const char *str, float &out) {
  if (!str || !*str) return false;
  char *end = nullptr;
  out = strtof(str, &end);
  while (end && (*end == ' ' || *end == '\t')) ++end;
  return end != str && *end == '\0' && isfinite(out);
}

bool handleSeqCommand(char *args) {
  while (*args == ' ' || *args == '\t') ++args;
  if (!*args) {
    Serial.println("ERR SEQ requires angle:ms steps");
    return false;
  }
  bool loopFlag = false;
  size_t len = strlen(args);
  if (len >= 5 && strcasecmp(args + len - 5, " LOOP") == 0) {
    loopFlag = true;
    args[len - 5] = '\0';
  }
  SeqStep parsed[MAX_SEQ_STEPS];
  size_t count = 0;
  char *token = strtok(args, ",");
  while (token) {
    if (count >= MAX_SEQ_STEPS) {
      Serial.println("ERR Maximum 16 sequence steps");
      return false;
    }
    char *colon = strchr(token, ':');
    if (!colon) {
      Serial.println("ERR Each step must use angle:ms");
      return false;
    }
    *colon = '\0';
    float ang = 0.0f, ms = 0.0f;
    if (!parseNumber(token, ang) || !parseNumber(colon + 1, ms)) {
      Serial.println("ERR Invalid number in sequence step");
      return false;
    }
    if (ang < 0.0f || ang > 180.0f || ms < 50.0f || ms > 10000.0f) {
      Serial.println("ERR Step out of range (angle 0..180, hold 50..10000 ms)");
      return false;
    }
    parsed[count++] = {ang, (unsigned long)lroundf(ms)};
    token = strtok(nullptr, ",");
  }
  if (count == 0) {
    Serial.println("ERR Sequence cannot be empty");
    return false;
  }
  memcpy(seqSteps, parsed, count * sizeof(SeqStep));
  seqCount = count;
  seqIndex = 0;
  seqLoop = loopFlag;
  servoActive = true;
  mode = MODE_SEQ;
  targetAngle = seqSteps[0].angle;
  if (speedDegPerSec <= 0.0f) {
    currentAngle = targetAngle;
    writeServoPulse(angleToUs(currentAngle));
    seqHoldUntil = millis() + seqSteps[0].holdMs;
  } else {
    seqHoldUntil = 0;
  }
  emitStatus();
  return true;
}

void processCommand(char *line) {
  // Trim leading and trailing whitespace
  while (*line == ' ' || *line == '\t') ++line;
  size_t len = strlen(line);
  while (len > 0 && (line[len - 1] == ' ' || line[len - 1] == '\t' || line[len - 1] == '\r')) {
    line[--len] = '\0';
  }
  if (len == 0) return;

  if (strcasecmp(line, "HELLO") == 0 || strcasecmp(line, "STATUS") == 0) {
    emitStatus();
    return;
  }
  if (strcasecmp(line, "STOP") == 0) {
    mode = MODE_IDLE;
    targetAngle = currentAngle;
    emitStatus();
    return;
  }
  if (strcasecmp(line, "DETACH") == 0 || strcasecmp(line, "HOLD 0") == 0) {
    mode = MODE_IDLE;
    servoActive = false;
    targetAngle = currentAngle;
    writeServoPulse(currentPulseUs);
    emitStatus();
    return;
  }
  if (strcasecmp(line, "HOLD 1") == 0) {
    servoActive = true;
    writeServoPulse(angleToUs(currentAngle));
    emitStatus();
    return;
  }

  // Bare number shortcut: 0..180
  float bareAngle = 0.0f;
  if (parseNumber(line, bareAngle)) {
    if (bareAngle < 0.0f || bareAngle > 180.0f) {
      Serial.println("ERR Angle must be 0..180");
      return;
    }
    moveToAngle(bareAngle, true);
    return;
  }

  if (strncasecmp(line, "ANG ", 4) == 0) {
    float ang = 0.0f;
    if (!parseNumber(line + 4, ang) || ang < 0.0f || ang > 180.0f) {
      Serial.println("ERR ANG requires 0..180");
      return;
    }
    moveToAngle(ang, true);
  } else if (strncasecmp(line, "STEP ", 5) == 0) {
    float delta = 0.0f;
    if (!parseNumber(line + 5, delta) || delta < -180.0f || delta > 180.0f) {
      Serial.println("ERR STEP requires -180..180");
      return;
    }
    moveToAngle(targetAngle + delta, true);
  } else if (strncasecmp(line, "US ", 3) == 0) {
    float us = 0.0f;
    if (!parseNumber(line + 3, us) || us < 400.0f || us > 2600.0f) {
      Serial.println("ERR US requires 400..2600");
      return;
    }
    mode = MODE_IDLE;
    servoActive = true;
    int pulse = (int)lroundf(us);
    currentAngle = targetAngle = usToAngle(pulse);
    writeServoPulse(pulse);
    emitStatus();
  } else if (strncasecmp(line, "SPEED ", 6) == 0) {
    float spd = 0.0f;
    if (!parseNumber(line + 6, spd) || spd < 0.0f || spd > 360.0f) {
      Serial.println("ERR SPEED requires 0..360");
      return;
    }
    speedDegPerSec = spd;
    emitStatus();
  } else if (strncasecmp(line, "LIMITS ", 7) == 0) {
    float lo = 0.0f, hi = 0.0f;
    int n = sscanf(line + 7, "%f %f", &lo, &hi);
    if (n != 2 || lo < 400.0f || hi > 2600.0f || (hi - lo) < 200.0f) {
      Serial.println("ERR LIMITS requires <minUs> <maxUs> within 400..2600 (span >= 200)");
      return;
    }
    minPulseUs = (int)lroundf(lo);
    maxPulseUs = (int)lroundf(hi);
    writeServoPulse(angleToUs(currentAngle));
    emitStatus();
  } else if (strncasecmp(line, "SWEEP ", 6) == 0) {
    float a = 0.0f, b = 0.0f, spd = 0.0f;
    int n = sscanf(line + 6, "%f %f %f", &a, &b, &spd);
    if (n != 3 || a < 0.0f || a > 180.0f || b < 0.0f || b > 180.0f || spd < 1.0f || spd > 360.0f) {
      Serial.println("ERR SWEEP requires <minDeg> <maxDeg> <degPerSec>");
      return;
    }
    sweepMin = min(a, b);
    sweepMax = max(a, b);
    if (sweepMax - sweepMin < 1.0f) {
      Serial.println("ERR SWEEP range must be at least 1 degree");
      return;
    }
    sweepSpeed = spd;
    sweepForward = true;
    sweepDwellUntil = 0;
    servoActive = true;
    mode = MODE_SWEEP;
    targetAngle = sweepMax;
    emitStatus();
  } else if (strncasecmp(line, "SEQ ", 4) == 0) {
    handleSeqCommand(line + 4);
  } else {
    Serial.println("ERR Unknown command");
  }
}

void updateMotion(unsigned long now) {
  if (now - lastMotionMs < MOTION_TICK_MS) return;
  float dt = (now - lastMotionMs) / 1000.0f;
  lastMotionMs = now;
  if (!servoActive || mode == MODE_IDLE) return;

  bool stateFinished = false;

  if (mode == MODE_MOVE) {
    float step = speedDegPerSec * dt;
    float diff = targetAngle - currentAngle;
    if (fabsf(diff) <= step || step <= 0.0f) {
      currentAngle = targetAngle;
      mode = MODE_IDLE;
      stateFinished = true;
    } else {
      currentAngle += (diff > 0.0f ? step : -step);
    }
    writeServoPulse(angleToUs(currentAngle));
  } else if (mode == MODE_SWEEP) {
    if (sweepDwellUntil != 0) {
      if ((long)(now - sweepDwellUntil) < 0) return;
      sweepDwellUntil = 0;
    }
    float step = sweepSpeed * dt;
    if (sweepForward) {
      currentAngle += step;
      if (currentAngle >= sweepMax) {
        currentAngle = sweepMax;
        sweepForward = false;
        targetAngle = sweepMin;
        sweepDwellUntil = now + 150;
      }
    } else {
      currentAngle -= step;
      if (currentAngle <= sweepMin) {
        currentAngle = sweepMin;
        sweepForward = true;
        targetAngle = sweepMax;
        sweepDwellUntil = now + 150;
      }
    }
    writeServoPulse(angleToUs(currentAngle));
  } else if (mode == MODE_SEQ) {
    if (seqHoldUntil == 0) {
      // Moving to current waypoint
      float step = (speedDegPerSec > 0.0f ? speedDegPerSec : 360.0f) * dt;
      float diff = targetAngle - currentAngle;
      if (speedDegPerSec <= 0.0f || fabsf(diff) <= step) {
        currentAngle = targetAngle;
        writeServoPulse(angleToUs(currentAngle));
        seqHoldUntil = now + seqSteps[seqIndex].holdMs;
      } else {
        currentAngle += (diff > 0.0f ? step : -step);
        writeServoPulse(angleToUs(currentAngle));
      }
    } else if ((long)(now - seqHoldUntil) >= 0) {
      ++seqIndex;
      if (seqIndex >= seqCount) {
        if (seqLoop) {
          seqIndex = 0;
        } else {
          mode = MODE_IDLE;
          stateFinished = true;
        }
      }
      if (mode == MODE_SEQ) {
        targetAngle = seqSteps[seqIndex].angle;
        if (speedDegPerSec <= 0.0f) {
          currentAngle = targetAngle;
          writeServoPulse(angleToUs(currentAngle));
          seqHoldUntil = now + seqSteps[seqIndex].holdMs;
        } else {
          seqHoldUntil = 0;
        }
      }
    }
  }

  if (stateFinished || now - lastTelemetryMs >= TELEMETRY_MS) {
    emitStatus();
  }
}

void setup() {
  Serial.begin(115200);
  delay(400);
  pwmOK = ledcAttachChannel(SERVO_PIN, SERVO_FREQ, SERVO_RES, SERVO_CHANNEL);
  lastMotionMs = millis();

  Serial.println("\n=== SG90 SERVO CONTROLLER (GPIO18, 50 Hz) ===");
  if (!pwmOK) {
    Serial.println("ERR LEDC setup failed; check board selection (ESP32 Dev Module).");
    return;
  }
  writeServoPulse(angleToUs(currentAngle));
  Serial.println("Commands: ANG <0..180> | STEP <-180..180> | US <400..2600> | SPEED <0..360>");
  Serial.println("          SWEEP <min> <max> <speed> | SEQ <a:ms,...> [LOOP] | STOP | DETACH");
  emitStatus();
}

void loop() {
  while (Serial.available()) {
    char c = (char)Serial.read();
    if (c == '\n') {
      cmdBuf[cmdLen] = '\0';
      processCommand(cmdBuf);
      cmdLen = 0;
    } else if (c != '\r' && cmdLen + 1 < sizeof(cmdBuf)) {
      cmdBuf[cmdLen++] = c;
    }
  }
  updateMotion(millis());
}

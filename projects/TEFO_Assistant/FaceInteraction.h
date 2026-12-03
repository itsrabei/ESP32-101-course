#pragma once
#include <stdint.h>
// Portable controller shared by firmware and browser. Time arithmetic handles
// millis wrap.
namespace FaceInteraction {
struct Mood {
  uint32_t rng = 1, deadline = 0;
  uint8_t current = 0, previous = 0;
  uint32_t next() {
    rng ^= rng << 13;
    rng ^= rng >> 17;
    rng ^= rng << 5;
    return rng;
  }
  void seed(uint32_t s) {
    rng = s ? s : 1;
    previous = 0;
  }
  void reset(uint32_t now) {
    current = 0;
    deadline = now + 3000 + next() % 4001;
  }
  uint8_t choose() {
    uint8_t n;
    do {
      n = 1 + next() % 4;
    } while (n == previous);
    previous = n;
    return n;
  }
  uint8_t react(uint32_t now) {
    current = choose();
    deadline = now + 2500;
    return current;
  }
  uint8_t tick(uint32_t now) {
    if (int32_t(now - deadline) >= 0) {
      if (current)
        reset(now);
      else {
        current = choose();
        deadline = now + 1300 + next() % 1401;
      }
    }
    return current;
  }
};
struct Button {
  bool raw = false, stable = false, armed = false;
  uint32_t changed = 0;
  void reset(bool pressed, uint32_t now) {
    raw = stable = pressed;
    armed = !pressed;
    changed = now;
  }
  bool update(bool pressed, uint32_t now) {
    if (pressed != raw) {
      raw = pressed;
      changed = now;
    }
    if (raw != stable && uint32_t(now - changed) >= 30) {
      stable = raw;
      if (!stable)
        armed = true;
      else if (armed) {
        armed = false;
        return true;
      }
    }
    return false;
  }
};
} // namespace FaceInteraction

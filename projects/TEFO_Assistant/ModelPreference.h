#pragma once
#include <stddef.h>
#include <stdint.h>

class ModelPreference {
 public:
  size_t first(uint32_t now) {
    if (uint32_t(now - selectedAt) >= 600000) preferred = 0;
    return preferred;
  }

  void remember(size_t model, uint32_t now) {
    if (model != preferred) selectedAt = now;
    preferred = model;
  }

  // Try the preferred model first, then the others in configured order.
  static size_t index(size_t attempt, size_t firstModel) {
    if (attempt == 0) return firstModel;
    return attempt <= firstModel ? attempt - 1 : attempt;
  }

 private:
  size_t preferred = 0;
  uint32_t selectedAt = 0;
};

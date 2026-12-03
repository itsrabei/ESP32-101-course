#pragma once
#include <Arduino.h>
#include <ArduinoJson.h>

// Routes all ArduinoJson v7 MemoryPools and StringNodes into the 8 MB OPI PSRAM
// instead of fragmenting internal SRAM (<4 KB malloc threshold on ESP32-S3),
// keeping contiguous internal SRAM free for Mbed TLS and Wi-Fi/I2S DMA.
struct PsramJsonAllocator : ArduinoJson::Allocator {
  void *allocate(size_t size) override {
    void *p = ps_malloc(size);
    return p ? p : malloc(size);
  }
  void deallocate(void *pointer) override {
    free(pointer);
  }
  void *reallocate(void *ptr, size_t new_size) override {
    void *p = ps_realloc(ptr, new_size);
    return p ? p : realloc(ptr, new_size);
  }
  static ArduinoJson::Allocator *instance() {
    static PsramJsonAllocator alloc;
    return &alloc;
  }
};

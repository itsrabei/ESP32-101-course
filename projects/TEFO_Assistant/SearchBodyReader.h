#pragma once
#include <NetworkClient.h>

// ArduinoJson reader for an HTTP/1.0 body. A secure socket can return -1
// between TLS records while the connection is still open.
class SearchBodyReader {
 public:
  SearchBodyReader(NetworkClient &client, uint32_t timeoutMs)
      : client_(client), timeoutMs_(timeoutMs) {}

  int read() {
    if (offset_ == count_) {
      const uint32_t start = millis();
      for (;;) {
        const int n = client_.read(buffer_, sizeof(buffer_));
        if (n > 0) {
          count_ = n;
          offset_ = 0;
          break;
        }
        if (!client_.connected() || uint32_t(millis() - start) >= timeoutMs_) return -1;
        delay(1);
      }
    }
    return buffer_[offset_++];
  }

  size_t readBytes(char *out, size_t length) {
    size_t i = 0;
    for (; i < length; ++i) {
      const int byte = read();
      if (byte < 0) break;
      out[i] = char(byte);
    }
    return i;
  }

 private:
  NetworkClient &client_;
  const uint32_t timeoutMs_;
  uint8_t buffer_[512];
  size_t offset_ = 0;
  size_t count_ = 0;
};

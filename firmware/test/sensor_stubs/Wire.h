#pragma once

#include <array>
#include <cstddef>
#include <cstdint>
#include <deque>
#include <vector>

struct TestSensorWire {
  std::deque<std::array<uint8_t, 6>> samples;
  std::deque<uint8_t> response;
  std::vector<uint16_t> commands;
  std::vector<uint8_t> tx;

  void begin(int, int) {}
  void setClock(uint32_t) {}
  void beginTransmission(uint8_t) { tx.clear(); }
  void write(uint8_t byte) { tx.push_back(byte); }
  size_t write(const uint8_t* bytes, size_t len) {
    for (size_t i = 0; i < len; i++) tx.push_back(bytes[i]);
    return len;
  }
  int endTransmission(bool = true) {
    if (tx.size() == 2) commands.push_back(static_cast<uint16_t>(tx[0] << 8 | tx[1]));
    return 0;
  }
  int requestFrom(uint8_t, uint8_t len) {
    if (samples.empty()) return 0;
    response.clear();
    for (uint8_t byte : samples.front()) response.push_back(byte);
    samples.pop_front();
    return len;
  }
  int read() {
    if (response.empty()) return 0;
    const uint8_t byte = response.front();
    response.pop_front();
    return byte;
  }
};

inline TestSensorWire Wire;

#include <array>
#include <assert.h>
#include <math.h>

#include <Wire.h>
#include "sensors.h"

namespace {

uint8_t Crc8(const uint8_t* data, size_t len) {
  uint8_t crc = 0xFF;
  for (size_t i = 0; i < len; i++) {
    crc ^= data[i];
    for (int bit = 0; bit < 8; bit++) {
      crc = (crc & 0x80) ? static_cast<uint8_t>((crc << 1) ^ 0x31)
                          : static_cast<uint8_t>(crc << 1);
    }
  }
  return crc;
}

std::array<uint8_t, 6> Frame(uint16_t temperature, uint16_t humidity, bool valid = true) {
  std::array<uint8_t, 6> raw = {
      static_cast<uint8_t>(temperature >> 8), static_cast<uint8_t>(temperature), 0,
      static_cast<uint8_t>(humidity >> 8), static_cast<uint8_t>(humidity), 0,
  };
  raw[2] = Crc8(raw.data(), 2);
  raw[5] = Crc8(raw.data() + 3, 2);
  if (!valid) raw[5] ^= 1;
  return raw;
}

}  // namespace

int main() {
  Wire.samples = {Frame(10000, 30000), Frame(10003, 30003), Frame(10006, 30006, false)};
  float temperature = 0;
  float humidity = 0;
  assert(sensors::ReadClimate(&temperature, &humidity));

  const float expectedTemperature = -45.0f + 175.0f * 10001.5f / 65536.0f;
  const float expectedHumidity = 100.0f * 30001.5f / 65536.0f;
  assert(fabsf(temperature - expectedTemperature) < 0.001f);
  assert(fabsf(humidity - expectedHumidity) < 0.001f);
  assert(Wire.commands.front() == 0x3517);
  assert(Wire.commands.back() == 0xB098);
}

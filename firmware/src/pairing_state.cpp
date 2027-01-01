#include "pairing_state.h"

#include <stddef.h>
#include <string.h>

namespace pairingstate {

bool Active(const State& s, uint32_t now) {
  return s.open && static_cast<uint32_t>(now - s.openedAt) < kWindowMs;
}

bool EqualSecret(const char* a, const char* b) {
  if (a == nullptr || b == nullptr) return false;
  const size_t length = strlen(a);
  if (length != strlen(b) || length == 0) return false;
  uint8_t difference = 0;
  for (size_t i = 0; i < length; ++i) difference |= static_cast<uint8_t>(a[i] ^ b[i]);
  return difference == 0;
}

Check Verify(State& s, const char* expected, const char* input, uint32_t now) {
  if (!Active(s, now)) return Check::Closed;
  if (s.blocked && static_cast<uint32_t>(now - s.blockedAt) < 30000) return Check::Blocked;
  s.blocked = false;
  if (EqualSecret(expected, input)) { s.failures = 0; return Check::Accepted; }
  if (++s.failures >= 5) {
    s.failures = 0;
    s.blocked = true;
    s.blockedAt = now;
  }
  return Check::Wrong;
}

bool ValidToken(const char* token) {
  if (token == nullptr) return false;
  const size_t n = strlen(token);
  if (n < 24 || n > 96) return false;
  for (size_t i = 0; i < n; ++i) {
    const char c = token[i];
    if (!((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') ||
          (c >= '0' && c <= '9') || c == '-' || c == '_')) return false;
  }
  return true;
}

bool Owns(const State& s, const char* claimant, uint32_t now) {
  return Active(s, now) && static_cast<uint32_t>(now - s.claimedAt) < kTicketMs &&
         EqualSecret(s.claimant, claimant);
}

bool Claim(State& s, const char* claimant, uint32_t now) {
  if (!Active(s, now) || !ValidToken(claimant) || strlen(claimant) != 32) return false;
  if (s.claimant[0] != '\0' && static_cast<uint32_t>(now - s.claimedAt) < kTicketMs) {
    return Owns(s, claimant, now);
  }
  memcpy(s.claimant, claimant, 33);
  s.claimedAt = now;
  return true;
}

bool ValidDeviceId(const char* id) {
  if (id == nullptr) return false;
  const size_t n = strlen(id);
  if (n < 1 || n > 32) return false;
  for (size_t i = 0; i < n; ++i) {
    const char c = id[i];
    if (!((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '_' || c == '-')) {
      return false;
    }
  }
  return true;
}

bool ValidServer(const char* server, const char* peer) {
  (void)peer;
  if (server == nullptr) return false;
  const size_t total = strlen(server);
  if (total == 0 || total > 160) return false;
  const char* rest = nullptr;
  if (strncmp(server, "https://", 8) == 0) {
    rest = server + 8;
  } else if (strncmp(server, "http://", 7) == 0) {
    rest = server + 7;
  } else {
    return false;
  }
  // Origin only: reject userinfo, whitespace, control chars, path, query, fragment.
  for (const char* p = rest; *p != '\0'; ++p) {
    const unsigned char c = static_cast<unsigned char>(*p);
    if (c <= 0x20 || c == 0x7f || c == '@' || c == '/' || c == '?' || c == '#') {
      return false;
    }
  }
  const char* colon = strchr(rest, ':');
  const size_t hostLen = colon == nullptr ? strlen(rest) : static_cast<size_t>(colon - rest);
  if (hostLen < 1 || hostLen > 128) return false;
  auto isHostChar = [](char c) {
    return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') ||
           (c >= '0' && c <= '9') || c == '.' || c == '-';
  };
  if (rest[0] == '.' || rest[0] == '-' || rest[hostLen - 1] == '.' || rest[hostLen - 1] == '-') {
    return false;
  }
  for (size_t i = 0; i < hostLen; ++i) {
    if (!isHostChar(rest[i])) return false;
    if (i > 0 && rest[i] == '.' && rest[i - 1] == '.') return false;
    if (i > 0 && ((rest[i] == '.' && rest[i - 1] == '-') || (rest[i] == '-' && rest[i - 1] == '.'))) {
      return false;
    }
  }
  if (colon != nullptr) {
    const char* digit = colon + 1;
    const size_t portLen = strlen(digit);
    if (portLen == 0 || portLen > 5) return false;
    unsigned port = 0;
    for (size_t i = 0; i < portLen; ++i) {
      if (digit[i] < '0' || digit[i] > '9') return false;
      port = port * 10 + static_cast<unsigned>(digit[i] - '0');
    }
    if (port == 0 || port > 65535) return false;
  }
  return true;
}

}  // namespace pairingstate

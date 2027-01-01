// Pure C++ quick-menu state machine, theme cycling, and button gesture
// recognizer (short press / double tap / long press / 3s provision hold).
// No Arduino dependency so firmware/test/host.sh covers every branch.
#pragma once

#include <stdint.h>
#include <string.h>

namespace quickmenu {

enum class Theme : uint8_t {
  kDeskSplit  = 0,
  kSwissClock = 1,
  kBentoInk   = 2,
  kTimeline   = 3,
  kLifeBoard  = 4,
  kZenPaper   = 5,
  kDenseList  = 6,
};

constexpr uint8_t kThemeCount = 7;

inline const char* ThemeName(Theme t) {
  switch (t) {
    case Theme::kDeskSplit:  return "desk-split";
    case Theme::kSwissClock: return "swiss-clock";
    case Theme::kBentoInk:   return "bento-ink";
    case Theme::kTimeline:   return "timeline";
    case Theme::kLifeBoard:  return "life-board";
    case Theme::kZenPaper:   return "zen-paper";
    case Theme::kDenseList:  return "dense-list";
  }
  return "desk-split";
}

inline const char* ThemeLabel(Theme t) {
  switch (t) {
    case Theme::kDeskSplit:  return "DESK";
    case Theme::kSwissClock: return "SWISS";
    case Theme::kBentoInk:   return "BENTO";
    case Theme::kTimeline:   return "TIMELINE";
    case Theme::kLifeBoard:  return "LIFEBOARD";
    case Theme::kZenPaper:   return "ZEN";
    case Theme::kDenseList:  return "LIST";
  }
  return "DESK";
}

inline Theme ParseTheme(const char* name) {
  if (name == nullptr) return Theme::kDeskSplit;
  if (strcmp(name, "swiss-clock") == 0) return Theme::kSwissClock;
  if (strcmp(name, "bento-ink") == 0) return Theme::kBentoInk;
  if (strcmp(name, "timeline") == 0) return Theme::kTimeline;
  if (strcmp(name, "life-board") == 0) return Theme::kLifeBoard;
  if (strcmp(name, "zen-paper") == 0) return Theme::kZenPaper;
  if (strcmp(name, "dense-list") == 0) return Theme::kDenseList;
  return Theme::kDeskSplit;
}

inline Theme NextTheme(Theme t) {
  return static_cast<Theme>((static_cast<uint8_t>(t) + 1) % kThemeCount);
}

enum class Item : uint8_t {
  kTheme   = 0,
  kRefresh = 1,
  kMute    = 2,
  kPair    = 3,
  kWifi    = 4,
  kClose   = 5,
};

constexpr uint8_t kItemCount = 6;
constexpr uint32_t kIdleTimeoutMs = 15000;

struct Menu {
  bool open = false;
  uint8_t selected = 0;
  Theme theme = Theme::kDeskSplit;
  bool muted = false;
  uint32_t lastInputMs = 0;

  void Open(uint32_t nowMs) {
    open = true;
    selected = 0;
    lastInputMs = nowMs;
  }

  void Close() {
    open = false;
  }

  void Next(uint32_t nowMs) {
    if (!open) return;
    selected = static_cast<uint8_t>((selected + 1) % kItemCount);
    lastInputMs = nowMs;
  }

  void Touch(uint32_t nowMs) {
    lastInputMs = nowMs;
  }

  Item Current() const {
    return static_cast<Item>(selected % kItemCount);
  }

  Theme CycleTheme(uint32_t nowMs) {
    theme = NextTheme(theme);
    lastInputMs = nowMs;
    return theme;
  }

  bool ToggleMute(uint32_t nowMs) {
    muted = !muted;
    lastInputMs = nowMs;
    return muted;
  }

  bool TimedOut(uint32_t nowMs, uint32_t timeoutMs = kIdleTimeoutMs) const {
    if (!open) return false;
    return (nowMs - lastInputMs) >= timeoutMs;
  }
};

enum class Event : uint8_t {
  kNone          = 0,
  kShortPress    = 1,
  kDoubleTap     = 2,
  kLongPress     = 3,
  kProvisionHold = 4,
};

// GestureTracker distinguishes:
//   * short tap (released < 600ms, no 2nd tap within 350ms) -> kShortPress
//   * double tap (two short taps released within 350ms)     -> kDoubleTap
//   * long press (held 600..2999ms)                         -> kLongPress
//   * provision hold (held >= 3000ms)                       -> kProvisionHold
struct GestureTracker {
  static constexpr uint32_t kLongPressMs = 600;
  static constexpr uint32_t kProvisionHoldMs = 3000;
  static constexpr uint32_t kDoubleTapWindowMs = 350;

  bool waitingSecondTap = false;
  uint32_t firstReleaseMs = 0;

  // OnPressComplete records one completed press (duration `heldMs`, released at `nowMs`).
  Event OnPressComplete(uint32_t heldMs, uint32_t nowMs) {
    if (heldMs >= kProvisionHoldMs) {
      waitingSecondTap = false;
      return Event::kProvisionHold;
    }
    if (heldMs >= kLongPressMs) {
      waitingSecondTap = false;
      return Event::kLongPress;
    }
    if (waitingSecondTap && (nowMs - firstReleaseMs) <= kDoubleTapWindowMs) {
      waitingSecondTap = false;
      return Event::kDoubleTap;
    }
    waitingSecondTap = true;
    firstReleaseMs = nowMs;
    return Event::kNone;
  }

  // Tick resolves a pending single tap once the double-tap window expires.
  Event Tick(uint32_t nowMs) {
    if (waitingSecondTap && (nowMs - firstReleaseMs) > kDoubleTapWindowMs) {
      waitingSecondTap = false;
      return Event::kShortPress;
    }
    return Event::kNone;
  }

  void Reset() {
    waitingSecondTap = false;
    firstReleaseMs = 0;
  }
};

}  // namespace quickmenu

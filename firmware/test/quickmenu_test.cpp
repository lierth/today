#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "logo_inc.h"
#include "quickmenu.h"
#include "screens.h"

namespace {

void Check(bool ok, const char* msg) {
  if (!ok) {
    fprintf(stderr, "FAIL: %s\n", msg);
    exit(1);
  }
}

void TestThemeCycle() {
  using quickmenu::Theme;
  const char* want[] = {
      "desk-split", "swiss-clock", "bento-ink",
      "timeline",   "life-board",  "zen-paper", "dense-list",
  };
  Theme t = quickmenu::ParseTheme("unknown");
  Check(t == Theme::kDeskSplit, "unknown defaults to desk-split");
  Check(quickmenu::ParseTheme("editorial") == Theme::kDeskSplit, "legacy editorial defaults to desk-split");
  for (uint8_t i = 0; i < quickmenu::kThemeCount; i++) {
    Check(strcmp(quickmenu::ThemeName(t), want[i]) == 0, "theme cycle name matches");
    Check(quickmenu::ParseTheme(want[i]) == t, "parse round-trip matches");
    Check(strlen(quickmenu::ThemeLabel(t)) > 0, "theme label non-empty");
    t = quickmenu::NextTheme(t);
  }
  Check(t == Theme::kDeskSplit, "dense-list -> desk-split wrap");
}

void TestMenuNavigationAndTimeout() {
  quickmenu::Menu m;
  Check(!m.open, "starts closed");
  m.Open(1000);
  Check(m.open && m.Current() == quickmenu::Item::kTheme, "opens on theme item");
  m.Next(1500);
  Check(m.Current() == quickmenu::Item::kRefresh, "next -> refresh");
  m.Next(2000);
  Check(m.Current() == quickmenu::Item::kMute, "next -> mute");
  Check(m.ToggleMute(2100), "mute toggles on");
  Check(!m.ToggleMute(2200), "mute toggles off");
  Check(m.CycleTheme(2300) == quickmenu::Theme::kSwissClock, "cycle theme in menu");
  Check(!m.TimedOut(10000), "not timed out inside 15s");
  Check(m.TimedOut(18000), "timed out after 15s idle");
  m.Close();
  Check(!m.TimedOut(99999), "closed menu never times out");
}

void TestGestures() {
  quickmenu::GestureTracker g;

  // Single short tap resolves after double-tap window.
  Check(g.OnPressComplete(120, 1000) == quickmenu::Event::kNone, "first tap waits");
  Check(g.Tick(1200) == quickmenu::Event::kNone, "inside window stays pending");
  Check(g.Tick(1360) == quickmenu::Event::kShortPress, "expires as short press");

  // Double tap fires immediately on second release.
  Check(g.OnPressComplete(100, 2000) == quickmenu::Event::kNone, "double tap #1 waits");
  Check(g.OnPressComplete(100, 2250) == quickmenu::Event::kDoubleTap, "double tap fires");
  Check(g.Tick(3000) == quickmenu::Event::kNone, "no trailing single tap");

  // Long press (600..2999ms) fires immediately.
  Check(g.OnPressComplete(700, 4000) == quickmenu::Event::kLongPress, "long press");

  // Provision hold (>= 3000ms) fires immediately.
  Check(g.OnPressComplete(3000, 5000) == quickmenu::Event::kProvisionHold, "provision hold");
}

void TestQuickMenuOverlayAndNewLogo() {
  // Folded Day Slab logo bitmap sanity: 88x88 with crisp corner notch and cutouts.
  Check(logo::kWidth == 88 && logo::kHeight == 88 && logo::kStride == 11, "new logo dimensions");
  int ink = 0;
  for (size_t i = 0; i < sizeof(logo::kBits); i++) ink += __builtin_popcount(logo::kBits[i]);
  Check(ink > 3000 && ink < 6000, "folded day slab ink ratio");

  // Quick menu overlay paints into TBF bitmap (1 = black) without overflowing bounds.
  uint8_t work[screens::kBytes];
  memset(work, 0, sizeof(work));
  screens::DrawQuickMenuOverlay(work, 0, "DESK", true);
  int black = 0;
  for (size_t i = 0; i < sizeof(work); i++) black += __builtin_popcount(work[i]);
  Check(black > 5000 && black < 60000, "quick menu modal has balanced ink");

  // Outside the modal rectangle (top-left corner), work buffer stays clean.
  Check(work[0] == 0, "outside quick menu stays untouched");
}

}  // namespace

int main() {
  TestThemeCycle();
  TestMenuNavigationAndTimeout();
  TestGestures();
  TestQuickMenuOverlayAndNewLogo();
  printf("quickmenu_test: PASS\n");
  return 0;
}

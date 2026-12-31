package frame

import (
	"testing"
	"time"
)

func TestFrameEnglishRendering(t *testing.T) {
	now := time.Date(2026, 4, 15, 10, 30, 0, 0, time.UTC)
	if got := formatHeaderDate(now, "en"); got != "Apr 15 · Wed" {
		t.Fatalf("formatHeaderDate(en) = %q, want %q", got, "Apr 15 · Wed")
	}
	if got := formatHeaderDate(now, "zh"); got != "4月15日 周三" {
		t.Fatalf("formatHeaderDate(zh) = %q, want %q", got, "4月15日 周三")
	}

	at := time.Date(2026, 4, 15, 14, 0, 0, 0, time.UTC)
	items := []Item{
		{ID: "11111111-1111-1111-1111-111111111111", Title: "Review spec", AllDay: true, Priority: 3},
		{ID: "22222222-2222-2222-2222-222222222222", Title: "Demo call", StartsAt: &at, Priority: 2},
	}
	weather := Weather{City: "SF", Text: "Clear", WindLevel: 2, MinC: 11, MaxC: 19}

	for _, theme := range []string{ThemeDeskSplit, ThemeSwissClock, ThemeBentoInk, ThemeTimeline, ThemeLifeBoard, ThemeZenPaper, ThemeDenseList} {
		// Empty state
		if _, err := Build(Input{Now: now, Theme: theme, Lang: "en", Weather: weather}); err != nil {
			t.Fatalf("Build empty (%s, en): %v", theme, err)
		}
		// Populated state
		f, err := Build(Input{
			Now:           now,
			Items:         items,
			Theme:         theme,
			Lang:          "en",
			Weather:       weather,
			Countdown:     "Launch in 5d",
			HabitProgress: "Habits 2/3",
		})
		if err != nil {
			t.Fatalf("Build populated (%s, en): %v", theme, err)
		}
		if len(f.Bitmap) == 0 {
			t.Fatalf("empty bitmap for theme %s", theme)
		}
	}
}

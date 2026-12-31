package frame

import (
	"bytes"
	"fmt"
	"testing"
	"time"
)

func TestExtraThemesRenderAllStatesAndStayDistinct(t *testing.T) {
	now := time.Date(2027, 1, 1, 10, 30, 0, 0, time.UTC)
	t1 := time.Date(2027, 1, 1, 9, 0, 0, 0, time.UTC)
	t2 := time.Date(2027, 1, 1, 14, 0, 0, 0, time.UTC)
	t3 := time.Date(2027, 1, 1, 16, 30, 0, 0, time.UTC)

	regularItems := []Item{
		{ID: "11111111-1111-1111-1111-111111111111", Title: "Morning review", StartsAt: &t1, Done: true, Priority: 2},
		{ID: "22222222-2222-2222-2222-222222222222", Title: "Ship v1.1 release", StartsAt: &t2, Pinned: true, Priority: 3, Important: true, Urgent: true},
		{ID: "33333333-3333-3333-3333-333333333333", Title: "Design sync", StartsAt: &t3, Priority: 2, Important: true},
		{ID: "44444444-4444-4444-4444-444444444444", Title: "Buy coffee beans", AllDay: true},
	}
	denseItems := append(append([]Item(nil), regularItems...),
		Item{ID: "55555555-5555-5555-5555-555555555555", Title: "Item five", AllDay: true},
		Item{ID: "66666666-6666-6666-6666-666666666666", Title: "Item six", AllDay: true},
		Item{ID: "77777777-7777-7777-7777-777777777777", Title: "Item seven", AllDay: true},
		Item{ID: "88888888-8888-8888-8888-888888888888", Title: "Item eight", AllDay: true},
	)
	weather := Weather{City: "Shanghai", Text: "Clear", WindLevel: 2, MinC: 4, MaxC: 12}
	habits := []HabitSummary{
		{Name: "Read", DoneToday: true, Dots: []bool{true, true, false, true, true, true, true}},
		{Name: "Run", DoneToday: false, Dots: []bool{false, true, false, true, false, true, false}},
		{Name: "Journal", DoneToday: true, Dots: []bool{true, false, true, true, true, false, true}},
	}

	extraThemes := []string{
		ThemeDeskSplit,
		ThemeSwissClock,
		ThemeBentoInk,
		ThemeTimeline,
		ThemeLifeBoard,
		ThemeZenPaper,
		ThemeDenseList,
	}

	seen := make(map[string][]byte, len(extraThemes))
	for _, theme := range extraThemes {
		if got := NormalizeTheme(theme); got != theme {
			t.Fatalf("NormalizeTheme(%q) = %q", theme, got)
		}
		for _, lang := range []string{"zh", "en"} {
			cases := []struct {
				name string
				in   Input
			}{
				{
					name: "regular",
					in: Input{
						Now: now, Items: regularItems, Theme: theme, Lang: lang,
						Weather: weather, Countdown: "Launch in 5d", CountdownTitle: "Launch", CountdownDays: 5, HasCountdown: true,
						HabitProgress: "Habits 2/3", Habits: habits, CursorRow: 0,
					},
				},
				{
					name: "dense",
					in: Input{
						Now: now, Items: denseItems, Theme: theme, Lang: lang,
						Weather: weather, CountdownTitle: "New Year", CountdownDays: 0, HasCountdown: true,
						HabitProgress: "Habits 2/3", Habits: habits,
					},
				},
				{
					name: "empty_no_meta",
					in: Input{
						Now: now, Theme: theme, Lang: lang,
					},
				},
			}
			for _, tc := range cases {
				f, err := Build(tc.in)
				if err != nil {
					t.Fatalf("Build(%s, %s, %s): %v", theme, lang, tc.name, err)
				}
				if len(f.Bitmap) != Width*Height/8 {
					t.Fatalf("Build(%s, %s, %s) bitmap len = %d, want %d", theme, lang, tc.name, len(f.Bitmap), Width*Height/8)
				}
				if len(f.Encoded) == 0 {
					t.Fatalf("Build(%s, %s, %s) empty encoded frame", theme, lang, tc.name)
				}
				for _, w := range f.Widgets {
					if int(w.X)+int(w.W) > Width || int(w.Y)+int(w.H) > Height {
						t.Fatalf("widget out of bounds for %s: %+v", theme, w)
					}
				}
				if lang == "en" && tc.name == "regular" {
					seen[theme] = f.Bitmap
				}
			}
		}
	}

	for i := range extraThemes {
		for j := i + 1; j < len(extraThemes); j++ {
			if bytes.Equal(seen[extraThemes[i]], seen[extraThemes[j]]) {
				t.Fatalf("themes %s and %s produced identical bitmaps", extraThemes[i], extraThemes[j])
			}
		}
	}

	// Regression checks for English singular/plural day labels.
	if got := countdownRemainderText(-1, true); got != "1 day ago" {
		t.Fatalf("countdownRemainderText(-1, en) = %q, want %q", got, "1 day ago")
	}
	if got := countdownRemainderText(-3, true); got != "3 days ago" {
		t.Fatalf("countdownRemainderText(-3, en) = %q, want %q", got, "3 days ago")
	}
	if got := countdownRemainderText(1, true); got != "1 day left" {
		t.Fatalf("countdownRemainderText(1, en) = %q, want %q", got, "1 day left")
	}
	if got := countdownRemainderText(5, true); got != "5 days left" {
		t.Fatalf("countdownRemainderText(5, en) = %q, want %q", got, "5 days left")
	}

	// Regression check: bento-ink without weather still draws balanced content in top-right card.
	bentoNoWeather, err := Build(Input{
		Now: now, Items: regularItems, Theme: ThemeBentoInk, Lang: "en",
		CountdownTitle: "Launch", CountdownDays: 3, HasCountdown: true,
	})
	if err != nil {
		t.Fatalf("Build(bento-ink no weather): %v", err)
	}
	bentoNoWeatherNoMeta, err := Build(Input{
		Now: now, Items: regularItems, Theme: ThemeBentoInk, Lang: "en",
	})
	if err != nil {
		t.Fatalf("Build(bento-ink no weather no meta): %v", err)
	}
	if bytes.Equal(bentoNoWeather.Bitmap, bentoNoWeatherNoMeta.Bitmap) {
		t.Fatal("expected bento-ink top-right card to render countdown/tasks when weather is absent")
	}
}

func TestDenseListShowsUpToTenRowsWithoutFolding(t *testing.T) {
	now := time.Date(2027, 1, 1, 10, 30, 0, 0, time.UTC)
	makeItems := func(n int) []Item {
		out := make([]Item, 0, n)
		for i := range n {
			tm := now.Add(time.Duration(i) * 30 * time.Minute)
			out = append(out, Item{
				ID:       fmt.Sprintf("00000000-0000-4000-8000-%012d", i+1),
				Title:    fmt.Sprintf("Dense task %d", i+1),
				StartsAt: &tm,
				Done:     i == 0,
			})
		}
		return out
	}

	// 9 items: all 9 shown, zero summary row.
	f9, err := Build(Input{Now: now, Theme: ThemeDenseList, Lang: "zh", Items: makeItems(9)})
	if err != nil {
		t.Fatalf("Build(9 items): %v", err)
	}
	if len(f9.Rows) != 9 {
		t.Fatalf("9 items rows = %d, want 9", len(f9.Rows))
	}
	for i, r := range f9.Rows {
		if r.Flags&RowFlagSummary != 0 {
			t.Fatalf("row %d unexpectedly marked summary for 9 items", i)
		}
	}

	// 10 items: all 10 shown, zero summary row, bottom edge stays above footer line (274).
	f10, err := Build(Input{Now: now, Theme: ThemeDenseList, Lang: "zh", Items: makeItems(10), HabitProgress: "打卡 2/3", CountdownTitle: "Release", CountdownDays: 3, HasCountdown: true})
	if err != nil {
		t.Fatalf("Build(10 items): %v", err)
	}
	if len(f10.Rows) != 10 {
		t.Fatalf("10 items rows = %d, want 10", len(f10.Rows))
	}
	for i, r := range f10.Rows {
		if r.Flags&RowFlagSummary != 0 {
			t.Fatalf("row %d unexpectedly marked summary for 10 items", i)
		}
	}
	last := f10.Rows[9]
	if int(last.Y)+int(last.Height) > 274 {
		t.Fatalf("10th row overflows footer: Y=%d H=%d", last.Y, last.Height)
	}
	if _, err := Decode(f10.Encoded); err != nil {
		t.Fatalf("Decode(10 items): %v", err)
	}

	// 11 items: 9 item rows + 1 summary row (+2).
	for _, lang := range []string{"zh", "en"} {
		f11, err := Build(Input{Now: now, Theme: ThemeDenseList, Lang: lang, Items: makeItems(11)})
		if err != nil {
			t.Fatalf("Build(11 items, %s): %v", lang, err)
		}
		if len(f11.Rows) != 10 {
			t.Fatalf("11 items (%s) rows = %d, want 10", lang, len(f11.Rows))
		}
		for i := range 9 {
			if f11.Rows[i].Flags&RowFlagSummary != 0 {
				t.Fatalf("row %d (%s) should not be summary", i, lang)
			}
		}
		if f11.Rows[9].Flags&RowFlagSummary == 0 {
			t.Fatalf("row 9 (%s) must be RowFlagSummary for 11 items", lang)
		}
		if got := overflowText(11-9, lang == "en"); lang == "en" && got != "+2 more" || lang == "zh" && got != "+2 项" {
			t.Fatalf("unexpected overflow label (%s): %q", lang, got)
		}
	}
}

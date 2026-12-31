package frame

import (
	"bytes"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func richThemeInput(t *testing.T, theme string) Input {
	t.Helper()
	now := testNow(t)
	at := func(h, m int) *time.Time {
		tm := time.Date(now.Year(), now.Month(), now.Day(), h, m, 0, 0, now.Location())
		return &tm
	}
	items := []Item{
		{ID: "11111111-1111-1111-1111-111111111111", Title: "修复线上支付超时告警", StartsAt: at(9, 30), Important: true, Urgent: true, Priority: 3},
		{ID: "22222222-2222-2222-2222-222222222222", Title: "评审 Q1 路线图与预算", StartsAt: at(10, 30), Important: true, Urgent: false, Priority: 2},
		{ID: "33333333-3333-3333-3333-333333333333", Title: "回复供应商续约邮件", StartsAt: at(13, 0), Important: false, Urgent: true, Priority: 1},
		{ID: "44444444-4444-4444-4444-444444444444", Title: "整理书桌和票据", AllDay: true, Done: true},
		{ID: "55555555-5555-5555-5555-555555555555", Title: "准备周五分享提纲", StartsAt: at(15, 0), Important: true, Priority: 2},
		{ID: "66666666-6666-6666-6666-666666666666", Title: "晚饭后散步 30 分钟", StartsAt: at(19, 30)},
	}
	return Input{
		Now:           now,
		Items:         items,
		CursorRow:     0,
		Theme:         theme,
		Weather:       Weather{City: "北京", Text: "晴", WindLevel: 2, TempC: 6, MinC: 1, MaxC: 10},
		Countdown:      "距春节 47天",
		CountdownTitle: "春节",
		CountdownDays:  47,
		HasCountdown:   true,
		HabitProgress:  "打卡 2/3",
		Habits: []HabitSummary{
			{Name: "晨跑", DoneToday: true, Dots: []bool{true, true, false, true, true, true, true}},
			{Name: "阅读", DoneToday: false, Dots: []bool{true, false, true, true, false, true, false}},
		},
	}
}

func TestAllSixThemesRenderDistinctValidFrames(t *testing.T) {
	themes := []string{ThemeDeskSplit, ThemeSwissClock, ThemeBentoInk, ThemeTimeline, ThemeLifeBoard, ThemeZenPaper, ThemeDenseList}
	seen := map[string][]byte{}
	previewDir := filepath.Join(os.TempDir(), "today-themes")
	_ = os.MkdirAll(previewDir, 0o755)

	for _, th := range themes {
		f, err := Build(richThemeInput(t, th))
		if err != nil {
			t.Fatalf("theme %s build: %v", th, err)
		}
		if _, err := Decode(f.Encoded); err != nil {
			t.Fatalf("theme %s decode: %v", th, err)
		}
		// Widget rects must stay completely blank in every theme.
		stride := f.Stride()
		for _, w := range f.Widgets {
			for y := int(w.Y); y < int(w.Y+w.H); y++ {
				for x := int(w.X); x < int(w.X+w.W); x++ {
					if f.Bitmap[y*stride+x/8]&(1<<(7-uint(x%8))) != 0 {
						t.Fatalf("theme %s widget %d pixel (%d,%d) is black", th, w.Kind, x, y)
					}
				}
			}
		}
		for prev, bmp := range seen {
			if bytes.Equal(bmp, f.Bitmap) {
				t.Fatalf("theme %s produced identical bitmap to %s", th, prev)
			}
		}
		seen[th] = f.Bitmap

		// Write PNG preview to /tmp/today-themes for visual inspection (not committed).
		out := filepath.Join(previewDir, th+".png")
		if fp, err := os.Create(out); err == nil {
			_ = f.WritePNG(fp, 2)
			_ = fp.Close()
		}
	}
}

func TestNormalizeThemeFallsBackToDeskSplit(t *testing.T) {
	for _, legacy := range []string{"", "unknown", "editorial", "matrix", "focus", "dense"} {
		if got := NormalizeTheme(legacy); got != ThemeDeskSplit {
			t.Fatalf("NormalizeTheme(%q) = %q, want %q", legacy, got, ThemeDeskSplit)
		}
	}
}

func TestQuadrantMapping(t *testing.T) {
	cases := []struct {
		it   Item
		want int
	}{
		{Item{Important: true, Urgent: true}, 1},
		{Item{Important: true, Urgent: false}, 2},
		{Item{Important: false, Urgent: true}, 3},
		{Item{Important: false, Urgent: false}, 4},
		{Item{Priority: 3}, 1},
		{Item{Priority: 2}, 2},
		{Item{Priority: 1}, 3},
	}
	for i, c := range cases {
		if got := c.it.Quadrant(); got != c.want {
			t.Errorf("case %d: Quadrant() = %d, want %d", i, got, c.want)
		}
	}
}

func TestCountdownAndHabitProgressChangeBitmapSafely(t *testing.T) {
	for _, th := range []string{ThemeDeskSplit, ThemeSwissClock, ThemeBentoInk, ThemeTimeline, ThemeLifeBoard, ThemeZenPaper, ThemeDenseList} {
		withMeta := richThemeInput(t, th)
		withoutMeta := withMeta
		withoutMeta.Countdown = ""
		withoutMeta.CountdownTitle = ""
		withoutMeta.CountdownDays = 0
		withoutMeta.HasCountdown = false
		withoutMeta.HabitProgress = ""
		withoutMeta.Habits = nil
		f1, err := Build(withMeta)
		if err != nil {
			t.Fatalf("%s with meta: %v", th, err)
		}
		f2, err := Build(withoutMeta)
		if err != nil {
			t.Fatalf("%s without meta: %v", th, err)
		}
		if bytes.Equal(f1.Bitmap, f2.Bitmap) {
			t.Fatalf("%s did not render countdown/habit meta into bitmap", th)
		}
	}
}

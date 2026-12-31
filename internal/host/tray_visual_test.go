package host

import (
	"bytes"
	"context"
	"image"
	"image/png"
	"os"
	"path/filepath"
	"testing"
	"time"

	"today/internal/server"
	"today/internal/store"
)

func TestTruncateTrayLabelVisualWidth(t *testing.T) {
	if got := truncateTrayLabel("短标题", 10); got != "短标题" {
		t.Fatalf("short CJK = %q", got)
	}
	if got := truncateTrayLabel("ABCDEFGHIJKLMNOPQRSTUVWXYZ", 10); got != "ABCDEFGHIJKLMNOPQR…" {
		t.Fatalf("long ASCII = %q", got)
	}
	if got := truncateTrayLabel("整理季度产品规划与汇报材料", 10); got != "整理季度产品规划与…" {
		t.Fatalf("long CJK = %q", got)
	}
	if got := truncateTrayLabel("Go 1.24 性能优化与压测复盘总结", 9); got != "Go 1.24 性能优化…" {
		t.Fatalf("mixed = %q", got)
	}
}

func TestFormatNextTrayLabelPriorityRules(t *testing.T) {
	now := time.Date(2026, 12, 31, 14, 0, 0, 0, time.Local)
	tMinus10 := now.Add(-10 * time.Minute)
	tMinus30 := now.Add(-30 * time.Minute)
	tPlus60 := now.Add(60 * time.Minute)

	// 1. In-progress within [now-15m, now] wins over upcoming.
	items := []server.HostItem{
		{Title: "团队周会", At: &tPlus60},
		{Title: "站会", At: &tMinus10},
		{Title: "全天待办", AllDay: true},
	}
	if label, done, total := formatNextTrayLabel(items, now); label != "▸ 站会" || done != 0 || total != 3 {
		t.Fatalf("in-progress = (%q,%d,%d), want (▸ 站会,0,3)", label, done, total)
	}

	// 2. Upcoming wins when timed past item is older than 15m.
	items = []server.HostItem{
		{Title: "已过期会议", At: &tMinus30},
		{Title: "团队周会", At: &tPlus60},
		{Title: "全天待办", AllDay: true},
	}
	if label, _, _ := formatNextTrayLabel(items, now); label != "15:00 · 团队周会" {
		t.Fatalf("upcoming = %q, want 15:00 · 团队周会", label)
	}

	// 3. All-day fallback picks first open item instead of "0/2".
	items = []server.HostItem{
		{Title: "写年终总结", AllDay: true},
		{Title: "买咖啡豆", AllDay: true},
	}
	if label, done, total := formatNextTrayLabel(items, now); label != "写年终总结" || done != 0 || total != 2 {
		t.Fatalf("all-day fallback = (%q,%d,%d), want (写年终总结,0,2)", label, done, total)
	}

	// 4. All done -> localized "all clear" label.
	items = []server.HostItem{
		{Title: "买牛奶", AllDay: true, Done: true},
		{Title: "回邮件", AllDay: true, Done: true},
	}
	if label, done, total := formatNextTrayLabel(items, now); label != "已清零" || done != 2 || total != 2 {
		t.Fatalf("all done = (%q,%d,%d), want (已清零,2,2)", label, done, total)
	}

	// 5. Empty day -> "".
	if label, done, total := formatNextTrayLabel(nil, now); label != "" || done != 0 || total != 0 {
		t.Fatalf("empty = (%q,%d,%d), want ('',0,0)", label, done, total)
	}
}

func TestTrayVisualModesAndCompositeBrandRingPNG(t *testing.T) {
	h, _, st := newPanelEnv(t)
	h.iconNormal = tray2xPNG
	h.iconError = trayAlert2xPNG
	ctx := context.Background()

	// Empty day in progress mode hides "0/0" and keeps base Horizon Day icon.
	h.settings = map[string]string{"tray_mode": "progress"}
	title, icon := h.trayVisual()
	if title != "" || !bytes.Equal(icon, tray2xPNG) {
		t.Fatalf("empty progress = (%q, len=%d), want ('', tray2xPNG)", title, len(icon))
	}

	// 1/3 done renders 72x36 composite monochrome template PNG (brand left + ring right).
	_, _ = st.CreateItem(ctx, store.Item{Title: "A", AllDay: true, Status: store.StatusDone}, time.UTC)
	_, _ = st.CreateItem(ctx, store.Item{Title: "B", AllDay: true, Status: store.StatusOpen}, time.UTC)
	_, _ = st.CreateItem(ctx, store.Item{Title: "C", AllDay: true, Status: store.StatusOpen}, time.UTC)
	title, icon = h.trayVisual()
	if title != "1/3" {
		t.Fatalf("1/3 title = %q, want 1/3", title)
	}
	assertValidCompositeTemplatePNG(t, icon, false)

	// Next mode with open all-day item keeps Horizon Day brand icon.
	h.settings = map[string]string{"tray_mode": "next"}
	title, icon = h.trayVisual()
	if title != "B" || !bytes.Equal(icon, tray2xPNG) {
		t.Fatalf("next open = (%q, len=%d), want ('B', tray2xPNG)", title, len(icon))
	}

	// 3/3 done renders composite brand + checkmark ring PNG in both progress and next modes.
	items, _ := st.ItemsOn(ctx, st.Now().Format(store.DateLayout))
	for _, it := range items {
		_ = st.SetStatus(ctx, it.ID, store.StatusDone)
	}
	h.settings = map[string]string{"tray_mode": "progress"}
	title, icon = h.trayVisual()
	if title != "3/3" {
		t.Fatalf("3/3 title = %q, want 3/3", title)
	}
	assertValidCompositeTemplatePNG(t, icon, false)

	h.settings = map[string]string{"tray_mode": "next"}
	title, icon = h.trayVisual()
	if title != "已清零" {
		t.Fatalf("next all-done title = %q, want 已清零", title)
	}
	assertValidCompositeTemplatePNG(t, icon, false)

	// Alert variant keeps alert dot on the left Horizon Day icon, no extra dot on right ring.
	alertPNG := renderBrandProgressTrayIcon(trayAlert2xPNG, 1, 3, true)
	assertValidCompositeTemplatePNG(t, alertPNG, true)
}

func assertValidCompositeTemplatePNG(t *testing.T, data []byte, expectAlertDot bool) {
	t.Helper()
	img, err := png.Decode(bytes.NewReader(data))
	if err != nil {
		t.Fatalf("decode tray PNG: %v", err)
	}
	b := img.Bounds()
	if b.Dx() != trayCompWidth || b.Dy() != trayCompHeight {
		t.Fatalf("tray PNG size = %dx%d, want %dx%d", b.Dx(), b.Dy(), trayCompWidth, trayCompHeight)
	}
	var leftInk, rightInk int
	for y := b.Min.Y; y < b.Max.Y; y++ {
		for x := b.Min.X; x < b.Max.X; x++ {
			r, g, bl, a := img.At(x, y).RGBA()
			if a > 0 {
				if r != 0 || g != 0 || bl != 0 {
					t.Fatalf("non-black template pixel (%d,%d): r=%d g=%d b=%d a=%d", x, y, r, g, bl, a)
				}
				if x < trayBrandSize {
					leftInk++
				} else if x >= trayBrandSize+trayGapWidth {
					rightInk++
				}
			}
		}
	}
	if leftInk == 0 {
		t.Fatal("left brand icon half is empty")
	}
	if rightInk == 0 {
		t.Fatal("right mini progress ring half is empty")
	}
	// Check alert dot on left Horizon Day upper-right (around 31, 6 in 36x36).
	_, _, _, dotA := img.At(31, 6).RGBA()
	if expectAlertDot && dotA < 0xc000 {
		t.Fatalf("expected opaque alert dot on left brand icon at (31,6), got alpha=%d", dotA)
	}
	if !expectAlertDot && dotA > 0 {
		t.Fatalf("expected clean corner without alert at (31,6), got alpha=%d", dotA)
	}
}

func TestWriteTrayPreviewImagesV2(t *testing.T) {
	if os.Getenv("TODAY_WRITE_TRAY_PREVIEW") != "1" {
		t.Skip("preview generation gated behind TODAY_WRITE_TRAY_PREVIEW=1")
	}
	dir := "/tmp/today-tray-preview-v2"
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	cases := []struct {
		name  string
		base  []byte
		done  int
		total int
		alert bool
	}{
		{"brand-progress-1-3-4x.png", tray2xPNG, 1, 3, false},
		{"brand-progress-3-3-4x.png", tray2xPNG, 3, 3, false},
		{"brand-progress-alert-4x.png", trayAlert2xPNG, 1, 3, true},
	}
	for _, tc := range cases {
		src := renderBrandProgressTrayImage(tc.base, tc.done, tc.total, tc.alert)
		const scale = 4
		dst := image.NewNRGBA(image.Rect(0, 0, src.Bounds().Dx()*scale, src.Bounds().Dy()*scale))
		for y := 0; y < src.Bounds().Dy(); y++ {
			for x := 0; x < src.Bounds().Dx(); x++ {
				c := src.NRGBAAt(x, y)
				for sy := 0; sy < scale; sy++ {
					for sx := 0; sx < scale; sx++ {
						dst.SetNRGBA(x*scale+sx, y*scale+sy, c)
					}
				}
			}
		}
		var buf bytes.Buffer
		if err := png.Encode(&buf, dst); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, tc.name), buf.Bytes(), 0o644); err != nil {
			t.Fatal(err)
		}
	}
}

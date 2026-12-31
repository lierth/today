package host

import (
	"testing"
	"time"

	"today/internal/server"
	"today/internal/store"
)

func TestHostEnglishLabels(t *testing.T) {
	now := time.Date(2026, 4, 15, 10, 0, 0, 0, time.UTC)

	doneItems := []server.HostItem{
		{ID: "1", Title: "A", Done: true, AllDay: true},
	}
	if label, done, total := formatNextTrayLabel(doneItems, now, "en"); label != "All clear" || done != 1 || total != 1 {
		t.Fatalf("formatNextTrayLabel(en) = (%q, %d, %d), want (All clear, 1, 1)", label, done, total)
	}
	if label, _, _ := formatNextTrayLabel(doneItems, now, "zh"); label != "已清零" {
		t.Fatalf("formatNextTrayLabel(zh) = %q, want 已清零", label)
	}

	events := []store.DayEvent{
		{ID: "c1", Title: "Today", Kind: store.DayKindCountdown, DaysDelta: 0},
		{ID: "c2", Title: "Trip", Kind: store.DayKindCountdown, DaysDelta: 3},
		{ID: "a1", Title: "Anniv", Kind: store.DayKindCountup, TargetDate: "2024-04-15", DaysDelta: 730},
	}
	hl := buildDayHighlights(events, "2026-04-15", "en")
	if len(hl) != 3 || hl[0].Label != "Today" || hl[1].Label != "in 3d" || hl[2].Label != "Year 2" {
		t.Fatalf("unexpected EN highlights: %+v", hl)
	}

	if got := sinceLabel(true, nil, "en"); got != "Online" {
		t.Fatalf("sinceLabel(online, en) = %q, want Online", got)
	}
	if got := sinceLabel(false, nil, "en"); got != "Never online" {
		t.Fatalf("sinceLabel(never, en) = %q, want Never online", got)
	}
	if got := themeLabel("desk-split", "en"); got != "Desk Calendar" {
		t.Fatalf("themeLabel(desk-split, en) = %q, want Desk Calendar", got)
	}

	var gotTitle string
	h := &Host{
		settings: map[string]string{"language": "en"},
		notifyFn: func(title, _ string) { gotTitle = title },
	}
	rem := now
	h.checkDueReminders(now, []dueReminderItem{{ID: "r1", Title: "Pay rent", ReminderAt: &rem}})
	if gotTitle != "Task Reminder" {
		t.Fatalf("reminder notification title = %q, want %q", gotTitle, "Task Reminder")
	}
}

func TestLocalizedTodayHeader(t *testing.T) {
	dEN, wEN, lEN := localizedTodayHeader("2027-01-01", "1月1日", "周五", "农历冬月廿四", "en")
	if dEN != "Jan 1" || wEN != "Fri" || lEN != "" {
		t.Fatalf("localizedTodayHeader(en) = (%q, %q, %q), want (Jan 1, Fri, \"\")", dEN, wEN, lEN)
	}
	dZH, wZH, lZH := localizedTodayHeader("2027-01-01", "1月1日", "周五", "农历冬月廿四", "zh")
	if dZH != "1月1日" || wZH != "周五" || lZH != "农历冬月廿四" {
		t.Fatalf("localizedTodayHeader(zh) = (%q, %q, %q), want Chinese values preserved", dZH, wZH, lZH)
	}
}

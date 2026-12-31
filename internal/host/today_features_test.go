package host

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"today/internal/config"
	"today/internal/store"
)

func TestTodayViewIncludesRemindersHabitsTimersAndDaysLocal(t *testing.T) {
	h, p, st := newPanelEnv(t)
	h.iconNormal = tray2xPNG
	h.iconError = trayAlert2xPNG
	ctx := context.Background()

	now := st.Now()
	todayKey := now.Format(store.DateLayout)
	remAt := time.Date(now.Year(), now.Month(), now.Day(), 15, 30, 0, 0, time.Local)
	if _, err := st.CreateItem(ctx, store.Item{
		Title:      "下午复盘",
		DateLocal:  todayKey,
		AllDay:     true,
		ReminderAt: &remAt,
	}, time.Local); err != nil {
		t.Fatal(err)
	}

	// Simple count habit (eligible for one-tap chip).
	hSimple, err := st.CreateHabit(ctx, store.Habit{
		Name:  "喝水",
		Color: "#3250d2",
		Subprojects: []store.HabitSubproject{
			{Name: "水杯", Kind: store.SubprojectKindCount, Unit: "杯", Step: 1, Color: "#3250d2"},
		},
	}, todayKey)
	if err != nil {
		t.Fatal(err)
	}
	// Timed habit with running timer.
	hTimed, err := st.CreateHabit(ctx, store.Habit{
		Name:  "深度阅读",
		Color: "#228be6",
		Subprojects: []store.HabitSubproject{
			{Name: "阅读", Kind: store.SubprojectKindTimed, Unit: "分钟", Step: 25, Color: "#228be6"},
		},
	}, todayKey)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := st.StartHabitTimer(ctx, hTimed.ID, hTimed.Subprojects[0].ID); err != nil {
		t.Fatal(err)
	}

	// Countdown within 7 days + anniversary matching today's month/day.
	if _, err := st.CreateDayEvent(ctx, store.DayEvent{
		Title:      "发版日",
		Kind:       store.DayKindCountdown,
		TargetDate: now.AddDate(0, 0, 3).Format(store.DateLayout),
	}, todayKey); err != nil {
		t.Fatal(err)
	}
	if _, err := st.CreateDayEvent(ctx, store.DayEvent{
		Title:      "入职周年",
		Kind:       store.DayKindCountup,
		TargetDate: now.AddDate(-2, 0, 0).Format(store.DateLayout),
	}, todayKey); err != nil {
		t.Fatal(err)
	}

	view, err := p.Today(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(view.Items) != 1 || view.Items[0].Reminder != "15:30" {
		t.Fatalf("expected reminder 15:30, got %+v", view.Items)
	}
	if len(view.ActiveTimers) != 1 || view.ActiveTimers[0].HabitName != "深度阅读" {
		t.Fatalf("unexpected ActiveTimers: %+v", view.ActiveTimers)
	}
	if len(view.Habits) != 2 {
		t.Fatalf("expected 2 habit chips, got %+v", view.Habits)
	}
	var sawSimple, sawTimed bool
	for _, chip := range view.Habits {
		if chip.ID == hSimple.ID && chip.Simple && !chip.DoneToday {
			sawSimple = true
		}
		if chip.ID == hTimed.ID && !chip.Simple && chip.HasTimer {
			sawTimed = true
		}
	}
	if !sawSimple || !sawTimed {
		t.Fatalf("habit chip flags wrong: %+v", view.Habits)
	}
	if len(view.Days) != 2 {
		t.Fatalf("expected 2 day highlights, got %+v", view.Days)
	}

	// Tray next mode prioritizes active timer with "⏱ ..." and keeps Horizon Day icon.
	h.settings = map[string]string{"tray_mode": "next"}
	trayTitle, trayIcon := h.trayVisual()
	if trayTitle != "⏱ 深度阅读" || !bytes.Equal(trayIcon, tray2xPNG) {
		t.Fatalf("tray active timer = (%q, len=%d), want (⏱ 深度阅读, tray2xPNG)", trayTitle, len(trayIcon))
	}

	// QuickCheckinHabit & StopHabitTimer local paths.
	if err := p.QuickCheckinHabit(ctx, "", "x", 1); err == nil {
		t.Fatal("expected error for empty habitID")
	}
	if err := p.QuickCheckinHabit(ctx, hSimple.ID, hSimple.Subprojects[0].ID, 2); err != nil {
		t.Fatalf("QuickCheckinHabit: %v", err)
	}
	if err := p.StopHabitTimer(ctx, hTimed.ID, hTimed.Subprojects[0].ID); err != nil {
		t.Fatalf("StopHabitTimer: %v", err)
	}
	after, err := p.Today(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(after.ActiveTimers) != 0 {
		t.Fatalf("expected 0 active timers after StopHabitTimer, got %+v", after.ActiveTimers)
	}
	for _, chip := range after.Habits {
		if chip.ID == hSimple.ID && (!chip.DoneToday || chip.TodayValue != 2) {
			t.Fatalf("expected simple habit checked in with value 2, got %+v", chip)
		}
	}
}

func TestTodayViewAndHabitActionsRemoteMode(t *testing.T) {
	var sawCheckin, sawStop bool
	todayKey := time.Now().Format(store.DateLayout)
	remAt := time.Now().Truncate(time.Minute)
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/api/v2/bootstrap":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"today": map[string]any{
					"day": map[string]string{
						"key": todayKey, "label": "1月1日", "weekday": "周五", "lunar": "冬月廿三",
					},
					"items": []map[string]any{{
						"id": "it-1", "title": "远程任务", "date_local": todayKey,
						"status": "open", "all_day": true, "reminder_at": remAt.Format(time.RFC3339),
					}},
					"total": 1, "done": 0, "carried": []any{}, "weather": "晴",
				},
				"habits": map[string]any{
					"today": todayKey,
					"habits": []map[string]any{{
						"id": "h-1", "name": "拉伸", "done_today": false,
						"subprojects": []map[string]any{{
							"id": "sp-1", "habit_id": "h-1", "name": "拉伸", "kind": "count", "unit": "次", "step": 1, "today_total": 0,
						}},
					}},
					"active_timers": []map[string]any{{
						"habit_id": "h-2", "subproject_id": "sp-2", "habit_name": "冥想", "subproject_name": "冥想",
						"started_at": time.Now().Add(-time.Minute).UTC().Format(time.RFC3339),
					}},
				},
				"days": map[string]any{
					"today": todayKey,
					"events": []map[string]any{{
						"id": "d-1", "title": "春节", "kind": "countdown", "days_delta": 5, "done": false,
					}},
				},
				"devices": map[string]any{"devices": []any{}},
			})
		case r.Method == http.MethodPost && r.URL.Path == "/api/v2/habits/h-1/checkin":
			sawCheckin = true
			_ = json.NewEncoder(w).Encode(map[string]any{"ok": true})
		case r.Method == http.MethodPost && r.URL.Path == "/api/v2/habits/h-2/timer/stop":
			var body map[string]any
			_ = json.NewDecoder(r.Body).Decode(&body)
			if body["subproject_id"] == "sp-2" && body["commit"] == true {
				sawStop = true
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"ok": true})
		default:
			http.NotFound(w, r)
		}
	}))
	defer ts.Close()

	dir := t.TempDir()
	if err := saveRemoteToken(dir, "tok-test"); err != nil {
		t.Fatal(err)
	}
	h := &Host{
		mode:    config.ModeRemote,
		dataDir: dir,
		remote:  newRemoteClient(ts.URL, dir),
		wake:    make(chan struct{}, 4),
	}
	p := NewPanel(h)
	ctx := context.Background()

	view, err := p.Today(ctx)
	if err != nil {
		t.Fatalf("remote Today: %v", err)
	}
	if len(view.Items) != 1 || view.Items[0].Reminder == "" {
		t.Fatalf("expected remote item reminder, got %+v", view.Items)
	}
	if len(view.Habits) != 1 || !view.Habits[0].Simple {
		t.Fatalf("expected 1 simple habit chip, got %+v", view.Habits)
	}
	if len(view.ActiveTimers) != 1 || view.ActiveTimers[0].HabitName != "冥想" {
		t.Fatalf("expected active timer 冥想, got %+v", view.ActiveTimers)
	}
	if len(view.Days) != 1 || view.Days[0].Label != "还有 5 天" {
		t.Fatalf("expected day highlight 还有 5 天, got %+v", view.Days)
	}

	if err := p.QuickCheckinHabit(ctx, "h-1", "sp-1", 1); err != nil {
		t.Fatal(err)
	}
	if err := p.StopHabitTimer(ctx, "h-2", "sp-2"); err != nil {
		t.Fatal(err)
	}
	if !sawCheckin || !sawStop {
		t.Fatalf("expected remote checkin & stop calls, got checkin=%v stop=%v", sawCheckin, sawStop)
	}
}

func TestCheckDueRemindersDeduplicatesAndWindows(t *testing.T) {
	var sent []string
	h := &Host{
		notifyFn: func(title, body string) {
			sent = append(sent, title+":"+body)
		},
	}
	now := time.Date(2027, 1, 1, 10, 0, 0, 0, time.UTC)
	due := now.Add(-30 * time.Second)
	tooOld := now.Add(-5 * time.Minute)
	tooSoon := now.Add(2 * time.Minute)

	items := []dueReminderItem{
		{ID: "1", Title: "喝水", ReminderAt: &due},
		{ID: "2", Title: "已完成", ReminderAt: &due, Done: true},
		{ID: "3", Title: "太早", ReminderAt: &tooOld},
		{ID: "4", Title: "未到", ReminderAt: &tooSoon},
	}
	h.checkDueReminders(now, items)
	h.checkDueReminders(now.Add(10*time.Second), items)

	if len(sent) != 1 || !strings.Contains(sent[0], "喝水") {
		t.Fatalf("expected exactly 1 notification for 喝水, got %+v", sent)
	}
}

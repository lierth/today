package store

import (
	"context"
	"path/filepath"
	"testing"
	"time"
)

func openTestDaysHabitsStore(t *testing.T) *Store {
	t.Helper()
	st, err := Open(filepath.Join(t.TempDir(), "today.db"))
	if err != nil {
		t.Fatalf("open: %v", err)
	}
	t.Cleanup(func() { _ = st.Close() })
	return st
}

func TestDayEventsProjectionAndCRUD(t *testing.T) {
	st := openTestDaysHabitsStore(t)
	now := time.Date(2026, 2, 10, 10, 0, 0, 0, time.UTC)
	st.SetNow(func() time.Time { return now })
	ctx := context.Background()

	// Monthly recurring Jan 31 clamps cleanly to Feb 28 in non-leap year 2026.
	ev, err := st.CreateDayEvent(ctx, DayEvent{
		Title:            "信用卡还款",
		Kind:             DayKindCountdown,
		TargetDate:       "2026-01-31",
		RepeatRule:       DayRepeatMonthly,
		Pinned:           true,
		RemindDaysBefore: 20,
	}, "2026-02-10")
	if err != nil {
		t.Fatalf("create countdown: %v", err)
	}
	if ev.NextDate != "2026-02-28" || ev.DaysDelta != 18 {
		t.Fatalf("expected next=2026-02-28 delta=18, got next=%s delta=%d", ev.NextDate, ev.DaysDelta)
	}

	// Countup calculates elapsed days since past date.
	cu, err := st.CreateDayEvent(ctx, DayEvent{
		Title:      "在一起",
		Kind:       DayKindCountup,
		TargetDate: "2026-01-01",
	}, "2026-02-10")
	if err != nil {
		t.Fatalf("create countup: %v", err)
	}
	if cu.DaysDelta != 40 {
		t.Fatalf("expected countup delta=40, got %d", cu.DaysDelta)
	}

	// Bucket list requires no date and records done_at when completed.
	bk, err := st.CreateDayEvent(ctx, DayEvent{
		Title: "去冰岛看极光",
		Kind:  DayKindBucket,
	}, "2026-02-10")
	if err != nil {
		t.Fatalf("create bucket: %v", err)
	}
	done := true
	bk, err = st.UpdateDayEvent(ctx, bk.ID, DayEventPatch{Done: &done}, "2026-02-10")
	if err != nil || !bk.Done || bk.DoneAt == nil {
		t.Fatalf("expected bucket done with done_at, got err=%v done=%v at=%v", err, bk.Done, bk.DoneAt)
	}

	// Due reminder matches once and clears after MarkDayReminderSent.
	due, err := st.DueDayReminders(ctx, "2026-02-10")
	if err != nil || len(due) != 1 || due[0].ID != ev.ID {
		t.Fatalf("expected 1 due reminder, got %v err=%v", due, err)
	}
	if err := st.MarkDayReminderSent(ctx, ev.ID, ev.NextDate+":2026-02-10"); err != nil {
		t.Fatal(err)
	}
	due, err = st.DueDayReminders(ctx, "2026-02-10")
	if err != nil || len(due) != 0 {
		t.Fatalf("expected 0 due reminders after mark, got %d", len(due))
	}
}

func TestHabitsMultiSubprojectStatsTimerAndTimeline(t *testing.T) {
	st := openTestDaysHabitsStore(t)
	base := time.Date(2026, 5, 10, 9, 0, 0, 0, time.UTC)
	cur := base
	st.SetNow(func() time.Time { return cur })
	ctx := context.Background()

	grp, err := st.CreateHabitGroup(ctx, "健康")
	if err != nil {
		t.Fatalf("create group: %v", err)
	}
	h, err := st.CreateHabit(ctx, Habit{
		GroupID:     grp.ID,
		Name:        "健身",
		Description: "身体是革命的本钱",
		Icon:        "dumbbell",
		Color:       "#3b5bdb",
		Subprojects: []HabitSubproject{
			{Name: "俯卧撑", Kind: SubprojectKindCount, Unit: "个", Step: 20, Color: "#e67700"},
			{Name: "跑步", Kind: SubprojectKindTimed, Unit: "分钟", Step: 15, Color: "#2f9e44"},
		},
	}, "2026-05-10")
	if err != nil {
		t.Fatalf("create habit: %v", err)
	}
	if len(h.Subprojects) != 2 {
		t.Fatalf("expected 2 subprojects, got %d", len(h.Subprojects))
	}
	pushupID := h.Subprojects[0].ID
	runID := h.Subprojects[1].ID

	// Multi-entry check-in on 2026-05-10 with photo.
	logs, err := st.CheckinHabit(ctx, h.ID, "2026-05-10", "状态不错", "11111111-1111-1111-1111-111111111111.jpg", []HabitCheckinEntry{
		{SubprojectID: pushupID, Value: 60},
	})
	if err != nil || len(logs) != 1 {
		t.Fatalf("checkin: %v", err)
	}

	// Positive timer: start then stop 25 minutes later -> commits 25 min log.
	if _, err := st.StartHabitTimer(ctx, h.ID, runID); err != nil {
		t.Fatalf("start timer: %v", err)
	}
	cur = base.Add(25 * time.Minute)
	sec, tlog, err := st.StopHabitTimer(ctx, h.ID, runID, "2026-05-10", "晨跑", "", true)
	if err != nil || sec != 1500 || tlog == nil || tlog.Value != 25 {
		t.Fatalf("stop timer: sec=%d log=%+v err=%v", sec, tlog, err)
	}

	// Verify aggregated stats & multi-color heatmap on 2026-05-10.
	stats, err := st.HabitStats(ctx, h.ID, "month", "2026-05-10", "2026-05-10", 2026)
	if err != nil {
		t.Fatalf("stats: %v", err)
	}
	if stats.Days != 1 || stats.Logs != 2 {
		t.Fatalf("expected 1 day / 2 logs, got days=%d logs=%d", stats.Days, stats.Logs)
	}
	if len(stats.Heatmap["2026-05-10"]) != 2 {
		t.Fatalf("expected 2 subproject colors in heatmap, got %v", stats.Heatmap["2026-05-10"])
	}

	// Delete first log and verify orphan photo is returned.
	orphan, err := st.DeleteHabitLog(ctx, logs[0].ID)
	if err != nil || orphan != "11111111-1111-1111-1111-111111111111.jpg" {
		t.Fatalf("expected orphan photo returned, got %q err=%v", orphan, err)
	}
}

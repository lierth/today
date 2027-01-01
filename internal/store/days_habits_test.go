package store

import (
	"context"
	"database/sql"
	"errors"
	"path/filepath"
	"strings"
	"testing"
	"time"
	"unicode/utf8"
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

func TestDayEventHistoryResetCompleteDeleteAndSummaries(t *testing.T) {
	st := openTestDaysHabitsStore(t)
	now := time.Date(2026, 3, 1, 9, 0, 0, 0, time.UTC)
	st.SetNow(func() time.Time { return now })
	ctx := context.Background()

	// Missing event returns sql.ErrNoRows for ListDayEventLogs.
	if _, err := st.ListDayEventLogs(ctx, "missing-id"); !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("expected sql.ErrNoRows for missing event, got %v", err)
	}

	// Countup event starts on 2026-01-01; zero history returns empty non-nil slice and omits summary.
	cu, err := st.CreateDayEvent(ctx, DayEvent{
		Title:      "戒糖",
		Kind:       DayKindCountup,
		TargetDate: "2026-01-01",
	}, "2026-01-21")
	if err != nil {
		t.Fatalf("create countup: %v", err)
	}
	emptyLogs, err := st.ListDayEventLogs(ctx, cu.ID)
	if err != nil || emptyLogs == nil || len(emptyLogs) != 0 {
		t.Fatalf("expected empty non-nil logs, got %#v err=%v", emptyLogs, err)
	}
	listed, err := st.ListDayEvents(ctx, "2026-01-21")
	if err != nil || len(listed) != 1 || listed[0].HistoryCount != 0 || listed[0].BestDays != 0 {
		t.Fatalf("expected zero history summary, got %+v err=%v", listed, err)
	}

	// Reject invalid date format and non-countup resets.
	if _, _, err := st.ResetCountupEvent(ctx, cu.ID, "2026-1-5", "", "2026-01-21"); err == nil {
		t.Fatal("expected error for non-canonical date")
	}

	rev0 := st.Rev()
	longNote := strings.Repeat("坚持", 120) // 240 runes -> truncated to 200.
	// Reset #1 on 2026-01-21 (20 days elapsed).
	cu1, log1, err := st.ResetCountupEvent(ctx, cu.ID, "", longNote, "2026-01-21")
	if err != nil {
		t.Fatalf("reset #1: %v", err)
	}
	if st.Rev() <= rev0 {
		t.Fatal("expected BumpRev on ResetCountupEvent")
	}
	if cu1.TargetDate != "2026-01-21" || cu1.DaysDelta != 0 {
		t.Fatalf("unexpected reset #1 event: %+v", cu1)
	}
	if log1.Kind != DayEventLogReset || log1.StartedDate != "2026-01-01" || log1.EndedDate != "2026-01-21" || log1.DurationDays != 20 {
		t.Fatalf("unexpected reset #1 log: %+v", log1)
	}
	if utf8.RuneCountInString(log1.Note) != 200 {
		t.Fatalf("expected note truncated to 200 runes, got %d", utf8.RuneCountInString(log1.Note))
	}

	// Reset #2 on 2026-01-31 (10 days elapsed). Advance today to 2026-02-25 so current streak (25) > max history (20).
	now = now.Add(time.Minute)
	cu2, log2, err := st.ResetCountupEvent(ctx, cu.ID, "2026-01-31", "聚餐破戒", "2026-02-25")
	if err != nil {
		t.Fatalf("reset #2: %v", err)
	}
	if log2.StartedDate != "2026-01-21" || log2.EndedDate != "2026-01-31" || log2.DurationDays != 10 {
		t.Fatalf("unexpected reset #2 log: %+v", log2)
	}
	if cu2.HistoryCount != 2 || cu2.BestDays != 25 || cu2.LastDurationDays != 10 || cu2.LastLoggedDate != "2026-01-31" {
		t.Fatalf("unexpected reset #2 summary: %+v", cu2)
	}
	// On 2026-02-05 (current streak 5 < max history 20), BestDays must be 20.
	listed, err = st.ListDayEvents(ctx, "2026-02-05")
	if err != nil || listed[0].BestDays != 20 || listed[0].HistoryCount != 2 || listed[0].LastDurationDays != 10 || listed[0].LastLoggedDate != "2026-01-31" {
		t.Fatalf("expected best=20 count=2 last=10@2026-01-31, got %+v err=%v", listed[0], err)
	}

	// Recurring countdowns: weekly, monthly (Jan 31 -> Feb 28 clamp), yearly (2024-02-29 -> 2025-02-28 clamp).
	once, err := st.CreateDayEvent(ctx, DayEvent{
		Title:      "考试",
		Kind:       DayKindCountdown,
		TargetDate: "2026-06-01",
		RepeatRule: DayRepeatNone,
	}, "2026-01-31")
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := st.ResetCountupEvent(ctx, once.ID, "2026-01-31", "", "2026-01-31"); err == nil {
		t.Fatal("expected error resetting countdown event")
	}
	if _, _, err := st.CompleteRecurringDayEvent(ctx, once.ID, "2026-01-31", "", "2026-01-31"); err == nil {
		t.Fatal("expected error completing one-off countdown")
	}
	if _, _, err := st.CompleteRecurringDayEvent(ctx, cu.ID, "2026-01-31", "", "2026-01-31"); err == nil {
		t.Fatal("expected error completing countup event")
	}

	weekly, err := st.CreateDayEvent(ctx, DayEvent{
		Title:            "周报",
		Kind:             DayKindCountdown,
		TargetDate:       "2026-02-01",
		RepeatRule:       DayRepeatWeekly,
		RemindDaysBefore: 1,
	}, "2026-02-01")
	if err != nil {
		t.Fatal(err)
	}
	wEv, wLog, err := st.CompleteRecurringDayEvent(ctx, weekly.ID, "2026-02-01", "按时提交", "2026-02-01")
	if err != nil {
		t.Fatalf("complete weekly: %v", err)
	}
	if wEv.TargetDate != "2026-02-08" || wLog.Kind != DayEventLogCycle || wLog.DurationDays != 0 || wLog.StartedDate != "2026-02-01" {
		t.Fatalf("unexpected weekly completion: ev=%+v log=%+v", wEv, wLog)
	}
	wEv2, wLog2, err := st.CompleteRecurringDayEvent(ctx, weekly.ID, "2026-02-08", "", "2026-02-08")
	if err != nil {
		t.Fatalf("complete weekly #2: %v", err)
	}
	if wEv2.TargetDate != "2026-02-15" || wLog2.DurationDays != 7 || wEv2.HistoryCount != 2 || wEv2.LastDurationDays != 7 {
		t.Fatalf("unexpected weekly completion #2: ev=%+v log=%+v", wEv2, wLog2)
	}

	monthly, err := st.CreateDayEvent(ctx, DayEvent{
		Title:            "房租",
		Kind:             DayKindCountdown,
		TargetDate:       "2026-01-31",
		RepeatRule:       DayRepeatMonthly,
		RemindDaysBefore: 3,
	}, "2026-01-31")
	if err != nil {
		t.Fatal(err)
	}
	if err := st.MarkDayReminderSent(ctx, monthly.ID, "2026-01-31:2026-01-31"); err != nil {
		t.Fatal(err)
	}
	mEv, mLog, err := st.CompleteRecurringDayEvent(ctx, monthly.ID, "2026-01-31", "", "2026-01-31")
	if err != nil {
		t.Fatalf("complete monthly: %v", err)
	}
	if mEv.TargetDate != "2026-02-28" || mEv.ReminderSentFor != "" || mLog.StartedDate != "2026-01-31" {
		t.Fatalf("expected monthly clamped to 2026-02-28 and reminder cleared, got ev=%+v log=%+v", mEv, mLog)
	}

	yearly, err := st.CreateDayEvent(ctx, DayEvent{
		Title:      "闰日纪念",
		Kind:       DayKindCountdown,
		TargetDate: "2024-02-29",
		RepeatRule: DayRepeatYearly,
	}, "2024-02-29")
	if err != nil {
		t.Fatal(err)
	}
	yEv, _, err := st.CompleteRecurringDayEvent(ctx, yearly.ID, "2024-02-29", "", "2024-02-29")
	if err != nil {
		t.Fatalf("complete yearly: %v", err)
	}
	if yEv.TargetDate != "2025-02-28" {
		t.Fatalf("expected yearly clamped to 2025-02-28, got %s", yEv.TargetDate)
	}

	// Delete single log (missing -> sql.ErrNoRows) and verify updated count.
	if err := st.DeleteDayEventLog(ctx, cu.ID, "no-such-log"); !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("expected sql.ErrNoRows for missing log, got %v", err)
	}
	if err := st.DeleteDayEventLog(ctx, cu.ID, log1.ID); err != nil {
		t.Fatalf("delete log1: %v", err)
	}
	afterLogs, err := st.ListDayEventLogs(ctx, cu.ID)
	if err != nil || len(afterLogs) != 1 || afterLogs[0].ID != log2.ID {
		t.Fatalf("expected 1 remaining log, got %+v err=%v", afterLogs, err)
	}

	// Delete parent event cascades log cleanup.
	if err := st.DeleteDayEvent(ctx, cu.ID); err != nil {
		t.Fatalf("delete countup: %v", err)
	}
	var remaining int
	if err := st.readDB().QueryRowContext(ctx, `SELECT COUNT(*) FROM days_event_logs WHERE event_id = ?`, cu.ID).Scan(&remaining); err != nil {
		t.Fatal(err)
	}
	if remaining != 0 {
		t.Fatalf("expected 0 orphan logs after event delete, got %d", remaining)
	}
}

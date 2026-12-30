package store

import (
	"context"
	"path/filepath"
	"sync"
	"testing"
	"time"
)

func TestFileStoreReadPoolAndIndexes(t *testing.T) {
	ctx := context.Background()
	dbPath := filepath.Join(t.TempDir(), "today.db")
	st, err := Open(dbPath)
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	defer st.Close()

	if st.rdb == nil {
		t.Fatal("expected separate read-only pool rdb for file-backed DB")
	}

	// Verify composite indexes created in v10 and v11 migrations.
	wantIndexes := []string{
		"idx_habit_logs_habit_date",
		"idx_habit_logs_subproject_date",
		"idx_items_deleted_status_date",
		"idx_items_deleted_status_quad",
		"idx_items_deleted",
		"idx_items_status_updated",
		"idx_items_category_status",
		"idx_habit_logs_date",
	}
	for _, idx := range wantIndexes {
		var name string
		err := st.readDB().QueryRowContext(ctx, `SELECT name FROM sqlite_master WHERE type='index' AND name=?`, idx).Scan(&name)
		if err != nil || name != idx {
			t.Fatalf("missing index %s: err=%v", idx, err)
		}
	}

	// Concurrent reads + writes on WAL must succeed without SQLITE_BUSY.
	var wg sync.WaitGroup
	errCh := make(chan error, 16)
	wg.Add(1)
	go func() {
		defer wg.Done()
		for i := 0; i < 20; i++ {
			if _, err := st.CreateItem(ctx, Item{Title: "并发任务", DateLocal: "2026-05-01"}, time.UTC); err != nil {
				errCh <- err
				return
			}
		}
	}()
	for r := 0; r < 4; r++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := 0; i < 30; i++ {
				if _, err := st.ItemsOn(ctx, "2026-05-01"); err != nil {
					errCh <- err
					return
				}
			}
		}()
	}
	wg.Wait()
	close(errCh)
	for err := range errCh {
		t.Fatalf("concurrent read/write failed: %v", err)
	}
}

func TestSettingsCacheIsolationAndInvalidation(t *testing.T) {
	ctx := context.Background()
	st, err := Open(filepath.Join(t.TempDir(), "today.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()

	// Warm cache.
	s1, err := st.Settings(ctx)
	if err != nil {
		t.Fatal(err)
	}
	// Mutating returned map must not poison cache.
	s1["board_theme"] = "corrupted"
	v, err := st.Setting(ctx, "board_theme")
	if err != nil {
		t.Fatal(err)
	}
	if v == "corrupted" {
		t.Fatal("settings cache was mutated by caller")
	}

	// PutSettings invalidates immediately.
	if err := st.PutSettings(ctx, map[string]string{"board_theme": "bento-ink"}); err != nil {
		t.Fatal(err)
	}
	if got, _ := st.Setting(ctx, "board_theme"); got != "bento-ink" {
		t.Fatalf("after PutSettings got %q, want bento-ink", got)
	}

	// PutSettingIfUnset invalidates when inserting a new row.
	if err := st.PutSettingIfUnset(ctx, "weather_city", "Shanghai"); err != nil {
		t.Fatal(err)
	}
	if got, _ := st.Setting(ctx, "weather_city"); got != "Shanghai" {
		t.Fatalf("after PutSettingIfUnset got %q, want Shanghai", got)
	}

	// BumpRev also clears the snapshot cache immediately.
	st.BumpRev()
	st.settingsMu.RLock()
	stillCached := st.settingsCache != nil
	st.settingsMu.RUnlock()
	if stillCached {
		t.Fatal("expected BumpRev to clear settingsCache")
	}
}

func TestListHabitsSQLAggregationParity(t *testing.T) {
	ctx := context.Background()
	st, err := Open(filepath.Join(t.TempDir(), "today.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()

	// Pin time to 2026-05-13 (Wednesday). Week Monday is 2026-05-11.
	st.SetNow(func() time.Time { return time.Date(2026, 5, 13, 10, 0, 0, 0, time.UTC) })
	todayKey := "2026-05-13"

	h, err := st.CreateHabit(ctx, Habit{
		Name:  "锻炼",
		Color: "#111111",
		Subprojects: []HabitSubproject{
			{Name: "俯卧撑", Kind: SubprojectKindCount, Unit: "个", Step: 10, Color: "#ff0000"},
			{Name: "深蹲", Kind: SubprojectKindCount, Unit: "个", Step: 10, Color: "#00ff00"},
		},
	}, todayKey)
	if err != nil {
		t.Fatal(err)
	}
	sp1 := h.Subprojects[0].ID
	sp2 := h.Subprojects[1].ID

	addLog := func(spID, date string, val float64, ts string) {
		t.Helper()
		_, err := st.db.ExecContext(ctx, `
			INSERT INTO habit_logs (id, habit_id, subproject_id, date_local, value, duration_sec, note, photo_path, logged_at)
			VALUES (?, ?, ?, ?, ?, 0, '', '', ?)`,
			spID+"-"+date+"-"+ts, h.ID, spID, date, val, ts)
		if err != nil {
			t.Fatal(err)
		}
	}

	// Old log (>21 days ago, previous year): counts in AllTotal/TotalLogs/TotalDays, NOT in RecentDots.
	addLog(sp1, "2025-12-30", 5, "2025-12-30T08:00:00Z")
	// Earlier this year (not this month).
	addLog(sp1, "2026-03-01", 10, "2026-03-01T08:00:00Z")
	// Earlier this month (not this week).
	addLog(sp1, "2026-05-05", 15, "2026-05-05T08:00:00Z")
	// This week (Monday 2026-05-11).
	addLog(sp1, "2026-05-11", 20, "2026-05-11T08:00:00Z")
	// Today: two subprojects in deterministic order (sp2 first, sp1 second, sp2 again).
	addLog(sp2, todayKey, 12.5, "2026-05-13T07:00:00Z")
	addLog(sp1, todayKey, 30, "2026-05-13T08:00:00Z")
	addLog(sp2, todayKey, 7.5, "2026-05-13T09:00:00Z")

	habits, err := st.ListHabits(ctx, todayKey, false)
	if err != nil {
		t.Fatal(err)
	}
	if len(habits) != 1 {
		t.Fatalf("len(habits) = %d, want 1", len(habits))
	}
	got := habits[0]
	if got.TotalLogs != 7 || got.TotalDays != 5 || !got.DoneToday {
		t.Fatalf("habit totals mismatch: logs=%d days=%d done=%v", got.TotalLogs, got.TotalDays, got.DoneToday)
	}
	if got.LastLoggedAt != "2026-05-13T09:00:00Z" {
		t.Fatalf("LastLoggedAt = %q, want 2026-05-13T09:00:00Z", got.LastLoggedAt)
	}

	gotSp1, gotSp2 := got.Subprojects[0], got.Subprojects[1]
	if gotSp1.LogCount != 5 || gotSp1.TodayTotal != 30 || gotSp1.WeekTotal != 50 ||
		gotSp1.MonthTotal != 65 || gotSp1.YearTotal != 75 || gotSp1.AllTotal != 80 {
		t.Fatalf("sp1 totals mismatch: %+v", gotSp1)
	}
	if gotSp2.LogCount != 2 || gotSp2.TodayTotal != 20 || gotSp2.AllTotal != 20 {
		t.Fatalf("sp2 totals mismatch: %+v", gotSp2)
	}
	if len(got.RecentDots) != 21 {
		t.Fatalf("len(RecentDots) = %d, want 21", len(got.RecentDots))
	}
	todayDot := got.RecentDots[20]
	if todayDot.Date != todayKey || len(todayDot.Colors) != 2 || todayDot.Colors[0] != "#00ff00" || todayDot.Colors[1] != "#ff0000" {
		t.Fatalf("today dot mismatch: %+v", todayDot)
	}
}

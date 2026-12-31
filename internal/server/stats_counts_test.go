package server

import (
	"context"
	"net/http"
	"testing"
	"time"

	"today/internal/store"
)

func TestStatsCountsAndHabitToggleDay(t *testing.T) {
	e := newTestEnv(t)
	e.login(e.password())
	ctx := context.Background()

	// Pin store clock to 2026-05-13 10:00 UTC so dates are deterministic.
	e.st.SetNow(func() time.Time { return time.Date(2026, 5, 13, 10, 0, 0, 0, time.UTC) })
	todayKey, loc := e.srv.localTodayKeyFor(ctx, e.st)
	today, _ := time.ParseInLocation(store.DateLayout, todayKey, loc)
	dayKey := func(offset int) string { return today.AddDate(0, 0, offset).Format(store.DateLayout) }

	// Seed categories and tags.
	catWork, err := e.st.SaveCategory(ctx, "", "工作")
	if err != nil {
		t.Fatal(err)
	}
	tagFocus, err := e.st.SaveTag(ctx, "", "专注", "#3250d2")
	if err != nil {
		t.Fatal(err)
	}
	focusTags := []string{tagFocus.ID}

	// 1. On-time done today (work + focus + Q1 via important/urgent).
	itTodayDone, err := e.st.CreateItem(ctx, store.Item{
		Title:      "今日已完成",
		DateLocal:  dayKey(0),
		CategoryID: catWork.ID,
		Important:  true,
		Urgent:     true,
		Status:     store.StatusDone,
	}, loc)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := e.st.UpdateItem(ctx, itTodayDone.ID, store.Patch{TagIDs: &focusTags}, loc); err != nil {
		t.Fatal(err)
	}
	if err := e.st.SetStatus(ctx, itTodayDone.ID, store.StatusDone); err != nil {
		t.Fatal(err)
	}

	// 2. Carried done 2 days ago (uncategorized, priority=2).
	itCarried, err := e.st.CreateItem(ctx, store.Item{
		Title:     "顺延已完成",
		DateLocal: dayKey(-4),
		Priority:  2,
	}, loc)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := e.st.CarryItems(ctx, []string{itCarried.ID}, dayKey(-2), loc); err != nil {
		t.Fatal(err)
	}
	if err := e.st.SetStatus(ctx, itCarried.ID, store.StatusDone); err != nil {
		t.Fatal(err)
	}

	// 3. Open scheduled today (work + focus).
	itOpenToday, err := e.st.CreateItem(ctx, store.Item{
		Title:      "今日未完成",
		DateLocal:  dayKey(0),
		CategoryID: catWork.ID,
	}, loc)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := e.st.UpdateItem(ctx, itOpenToday.ID, store.Patch{TagIDs: &focusTags}, loc); err != nil {
		t.Fatal(err)
	}

	// 4. Open future (+3d).
	if _, err := e.st.CreateItem(ctx, store.Item{
		Title:     "未来事项",
		DateLocal: dayKey(3),
	}, loc); err != nil {
		t.Fatal(err)
	}

	// 5. Open inbox item.
	if _, err := e.st.CreateItem(ctx, store.Item{
		Title: "收集箱事项",
		Inbox: true,
	}, loc); err != nil {
		t.Fatal(err)
	}

	// 6. Previous week done (-9d) and open (-10d).
	itPrevDone, err := e.st.CreateItem(ctx, store.Item{Title: "上周完成", DateLocal: dayKey(-9)}, loc)
	if err != nil {
		t.Fatal(err)
	}
	if err := e.st.SetStatus(ctx, itPrevDone.ID, store.StatusDone); err != nil {
		t.Fatal(err)
	}
	if _, err := e.st.CreateItem(ctx, store.Item{Title: "上周未完成", DateLocal: dayKey(-10)}, loc); err != nil {
		t.Fatal(err)
	}

	// 7. Cancelled item today (must be excluded everywhere).
	itCancel, err := e.st.CreateItem(ctx, store.Item{Title: "已取消", DateLocal: dayKey(0)}, loc)
	if err != nil {
		t.Fatal(err)
	}
	if err := e.st.SetStatus(ctx, itCancel.ID, store.StatusCancelled); err != nil {
		t.Fatal(err)
	}

	// 8. Deleted item today (must be excluded everywhere).
	itDel, err := e.st.CreateItem(ctx, store.Item{Title: "已删除", DateLocal: dayKey(0)}, loc)
	if err != nil {
		t.Fatal(err)
	}
	if err := e.st.DeleteItem(ctx, itDel.ID); err != nil {
		t.Fatal(err)
	}

	// 9. One active habit and one archived habit.
	activeHabit, err := e.st.CreateHabit(ctx, store.Habit{
		Name:  "阅读",
		Color: "#3250d2",
		Subprojects: []store.HabitSubproject{
			{Name: "读书", Kind: store.SubprojectKindCount, Unit: "页", Step: 20, Color: "#3250d2"},
		},
	}, todayKey)
	if err != nil {
		t.Fatal(err)
	}
	arch := true
	archHabit, err := e.st.CreateHabit(ctx, store.Habit{Name: "归档习惯"}, todayKey)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := e.st.UpdateHabit(ctx, archHabit.ID, store.HabitPatch{Archived: &arch}, todayKey); err != nil {
		t.Fatal(err)
	}

	// Toggle habit day ON (default today), then test stats, then toggle OFF.
	var toggleOn struct {
		Checked bool   `json:"checked"`
		Date    string `json:"date"`
	}
	e.apiJSON("POST", "/api/v2/habits/"+activeHabit.ID+"/toggle-day", map[string]string{}, &toggleOn)
	if !toggleOn.Checked || toggleOn.Date != todayKey {
		t.Fatalf("toggle-day ON mismatch: %+v", toggleOn)
	}

	// Invalid & future date rejections.
	if resp := e.apiCall("POST", "/api/v2/habits/"+activeHabit.ID+"/toggle-day", map[string]string{"date": "not-a-date"}); resp.StatusCode != http.StatusBadRequest {
		_ = resp.Body.Close()
		t.Fatalf("invalid date status = %d, want 400", resp.StatusCode)
	}
	if resp := e.apiCall("POST", "/api/v2/habits/"+activeHabit.ID+"/toggle-day", map[string]string{"date": dayKey(1)}); resp.StatusCode != http.StatusBadRequest {
		_ = resp.Body.Close()
		t.Fatalf("future date status = %d, want 400", resp.StatusCode)
	}
	if resp := e.apiCall("POST", "/api/v2/habits/missing-id/toggle-day", map[string]string{"date": todayKey}); resp.StatusCode != http.StatusNotFound {
		_ = resp.Body.Close()
		t.Fatalf("missing habit status = %d, want 404", resp.StatusCode)
	}

	// Check GET /api/v2/stats?range=week.
	var weekStats store.StatsPayload
	e.apiJSON("GET", "/api/v2/stats?range=week&anchor="+todayKey, nil, &weekStats)
	if weekStats.Range != "week" || weekStats.Start != dayKey(-6) || weekStats.End != todayKey {
		t.Fatalf("unexpected week window: %+v", weekStats)
	}
	if weekStats.Summary.DoneInRange != 2 || weekStats.Summary.PrevDoneInRange != 1 {
		t.Fatalf("unexpected range done counts: %+v", weekStats.Summary)
	}
	if weekStats.Summary.DoneToday != 1 || weekStats.Summary.TotalDone != 3 || weekStats.Summary.TotalOpen != 4 {
		t.Fatalf("unexpected global summary: %+v", weekStats.Summary)
	}
	if weekStats.Summary.CompletionRate != 67 || weekStats.Summary.PrevCompletionRate != 50 {
		t.Fatalf("unexpected completion rates: %+v", weekStats.Summary)
	}
	if weekStats.Summary.ListsCount != 1 || weekStats.Summary.ActiveDays != 3 {
		t.Fatalf("unexpected lists/active_days: %+v", weekStats.Summary)
	}
	if weekStats.StatusBreakdown.OnTime != 1 || weekStats.StatusBreakdown.Carried != 1 || weekStats.StatusBreakdown.Open != 1 {
		t.Fatalf("unexpected status_breakdown: %+v", weekStats.StatusBreakdown)
	}
	if len(weekStats.DailyTrend) != 14 || len(weekStats.WeeklyTrend) != 8 || len(weekStats.HabitWeek) != 7 {
		t.Fatalf("unexpected trend lengths: daily=%d weekly=%d habit=%d", len(weekStats.DailyTrend), len(weekStats.WeeklyTrend), len(weekStats.HabitWeek))
	}
	if lastHabit := weekStats.HabitWeek[6]; lastHabit.Date != todayKey || lastHabit.Done != 1 || lastHabit.Total != 1 {
		t.Fatalf("unexpected habit_week today: %+v", lastHabit)
	}
	if len(weekStats.ByCategory) != 2 {
		t.Fatalf("expected 2 categories in by_category, got %+v", weekStats.ByCategory)
	}
	if len(weekStats.ByTag) != 1 || weekStats.ByTag[0].ID != tagFocus.ID || weekStats.ByTag[0].Count != 1 {
		t.Fatalf("unexpected by_tag: %+v", weekStats.ByTag)
	}
	if len(weekStats.ByPriority) != 4 || weekStats.ByPriority[0].Count != 1 || weekStats.ByPriority[1].Count != 1 {
		t.Fatalf("unexpected by_priority: %+v", weekStats.ByPriority)
	}

	// Check day and month ranges + invalid range.
	var dayStats store.StatsPayload
	e.apiJSON("GET", "/api/v2/stats?range=day&anchor="+todayKey, nil, &dayStats)
	if dayStats.Start != todayKey || dayStats.End != todayKey || dayStats.Summary.DoneInRange != 1 {
		t.Fatalf("unexpected day stats: %+v", dayStats)
	}
	var monthStats store.StatsPayload
	e.apiJSON("GET", "/api/v2/stats?range=month&anchor="+todayKey, nil, &monthStats)
	if monthStats.Range != "month" || monthStats.Start != "2026-05-01" || monthStats.End != "2026-05-31" {
		t.Fatalf("unexpected month window: %+v", monthStats)
	}
	if resp := e.get("/api/v2/stats?range=year"); resp.StatusCode != http.StatusBadRequest {
		_ = resp.Body.Close()
		t.Fatalf("invalid range status = %d, want 400", resp.StatusCode)
	}

	// Check GET /api/v2/counts.
	var counts store.SidebarCounts
	e.apiJSON("GET", "/api/v2/counts", nil, &counts)
	if counts.Today != 1 || counts.Inbox != 1 || counts.Upcoming != 3 {
		t.Fatalf("unexpected counts: %+v", counts)
	}
	if counts.Categories[catWork.ID] != 1 || counts.Tags[tagFocus.ID] != 1 {
		t.Fatalf("unexpected category/tag counts: %+v", counts)
	}

	// Toggle habit day OFF (idempotent removal).
	var toggleOff struct {
		Checked bool   `json:"checked"`
		Date    string `json:"date"`
	}
	e.apiJSON("POST", "/api/v2/habits/"+activeHabit.ID+"/toggle-day", map[string]string{"date": todayKey}, &toggleOff)
	if toggleOff.Checked || toggleOff.Date != todayKey {
		t.Fatalf("toggle-day OFF mismatch: %+v", toggleOff)
	}
}

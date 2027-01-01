package store

import (
	"context"
	"fmt"
	"math"
	"sort"
	"strings"
	"time"
)

// StatsSummary holds headline counters for GET /api/v2/stats.
type StatsSummary struct {
	TotalOpen          int `json:"total_open"`
	TotalDone          int `json:"total_done"`
	DoneToday          int `json:"done_today"`
	DoneInRange        int `json:"done_in_range"`
	PrevDoneInRange    int `json:"prev_done_in_range"`
	CompletionRate     int `json:"completion_rate"`
	PrevCompletionRate int `json:"prev_completion_rate"`
	ListsCount         int `json:"lists_count"`
	ActiveDays         int `json:"active_days"`
}

// StatsStatusBreakdown breaks down items in the selected range.
type StatsStatusBreakdown struct {
	OnTime      int `json:"on_time"`
	Carried     int `json:"carried"`
	Unscheduled int `json:"unscheduled"`
	Open        int `json:"open"`
}

// StatsDailyPoint is one day in the 14-day trend.
type StatsDailyPoint struct {
	Date  string `json:"date"`
	Done  int    `json:"done"`
	Total int    `json:"total"`
	Rate  int    `json:"rate"`
}

// StatsWeeklyPoint is one 7-day bucket in the 8-week trend.
type StatsWeeklyPoint struct {
	Label string `json:"label"`
	Start string `json:"start"`
	Done  int    `json:"done"`
	Total int    `json:"total"`
	Rate  int    `json:"rate"`
}

// StatsCategoryItem is completed item count grouped by category.
type StatsCategoryItem struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Count int    `json:"count"`
}

// StatsTagItem is completed item count grouped by tag.
type StatsTagItem struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Color string `json:"color"`
	Count int    `json:"count"`
}

// StatsPriorityItem is completed item count for one priority bucket.
type StatsPriorityItem struct {
	Priority int    `json:"priority"`
	Label    string `json:"label"`
	Count    int    `json:"count"`
}

// StatsHabitDay is one day in the 7-day habit completion ring.
type StatsHabitDay struct {
	Date    string `json:"date"`
	Weekday string `json:"weekday"`
	Done    int    `json:"done"`
	Total   int    `json:"total"`
}

// StatsPayload is the full response body of GET /api/v2/stats.
type StatsPayload struct {
	Today           string               `json:"today"`
	Range           string               `json:"range"`
	Anchor          string               `json:"anchor"`
	Start           string               `json:"start"`
	End             string               `json:"end"`
	Summary         StatsSummary         `json:"summary"`
	StatusBreakdown StatsStatusBreakdown `json:"status_breakdown"`
	DailyTrend      []StatsDailyPoint    `json:"daily_trend"`
	WeeklyTrend     []StatsWeeklyPoint   `json:"weekly_trend"`
	ByCategory      []StatsCategoryItem  `json:"by_category"`
	ByTag           []StatsTagItem       `json:"by_tag"`
	ByPriority      []StatsPriorityItem  `json:"by_priority"`
	HabitWeek       []StatsHabitDay      `json:"habit_week"`
}

// SidebarCounts holds live open counts for navigation rails.
type SidebarCounts struct {
	Today            int            `json:"today"`
	Inbox            int            `json:"inbox"`
	Upcoming         int            `json:"upcoming"`
	SubscriptionsDue int            `json:"subscriptions_due"`
	Categories       map[string]int `json:"categories"`
	Tags             map[string]int `json:"tags"`
}

var statsWeekdaysZH = [7]string{"日", "一", "二", "三", "四", "五", "六"}

func calcRate(done, total int) int {
	if total <= 0 {
		return 0
	}
	return int(math.Round(float64(done) * 100.0 / float64(total)))
}

func resolveStatsWindow(rangeKind, anchorKey, todayKey string) (normRange, normAnchor, start, end, prevStart, prevEnd string, err error) {
	switch strings.ToLower(strings.TrimSpace(rangeKind)) {
	case "", "week":
		normRange = "week"
	case "day":
		normRange = "day"
	case "month":
		normRange = "month"
	default:
		return "", "", "", "", "", "", fmt.Errorf("无效的统计周期 %q，仅支持 day / week / month", rangeKind)
	}
	normAnchor = strings.TrimSpace(anchorKey)
	if normAnchor == "" {
		normAnchor = todayKey
	}
	anchor, perr := time.Parse(DateLayout, normAnchor)
	if perr != nil {
		return "", "", "", "", "", "", fmt.Errorf("无效的日期 %q", normAnchor)
	}
	switch normRange {
	case "day":
		start = normAnchor
		end = normAnchor
		prev := anchor.AddDate(0, 0, -1).Format(DateLayout)
		prevStart, prevEnd = prev, prev
	case "week":
		start = anchor.AddDate(0, 0, -6).Format(DateLayout)
		end = normAnchor
		prevStart = anchor.AddDate(0, 0, -13).Format(DateLayout)
		prevEnd = anchor.AddDate(0, 0, -7).Format(DateLayout)
	case "month":
		first := time.Date(anchor.Year(), anchor.Month(), 1, 0, 0, 0, 0, time.UTC)
		last := first.AddDate(0, 1, -1)
		prevFirst := first.AddDate(0, -1, 0)
		prevLast := first.AddDate(0, 0, -1)
		start = first.Format(DateLayout)
		end = last.Format(DateLayout)
		prevStart = prevFirst.Format(DateLayout)
		prevEnd = prevLast.Format(DateLayout)
	}
	return normRange, normAnchor, start, end, prevStart, prevEnd, nil
}

// ComputeStats gathers review metrics strictly from the read-only pool.
func (s *Store) ComputeStats(ctx context.Context, rangeKind, anchorKey, todayKey string) (StatsPayload, error) {
	normRange, normAnchor, start, end, prevStart, prevEnd, err := resolveStatsWindow(rangeKind, anchorKey, todayKey)
	if err != nil {
		return StatsPayload{}, err
	}
	today, err := time.Parse(DateLayout, todayKey)
	if err != nil {
		return StatsPayload{}, fmt.Errorf("无效的今日日期 %q", todayKey)
	}

	rdb := s.readDB()
	out := StatsPayload{
		Today:       todayKey,
		Range:       normRange,
		Anchor:      normAnchor,
		Start:       start,
		End:         end,
		DailyTrend:  make([]StatsDailyPoint, 0, 14),
		WeeklyTrend: make([]StatsWeeklyPoint, 0, 8),
		ByCategory:  make([]StatsCategoryItem, 0),
		ByTag:       make([]StatsTagItem, 0),
		ByPriority: []StatsPriorityItem{
			{Priority: 3, Label: "重要且紧急"},
			{Priority: 2, Label: "重要不紧急"},
			{Priority: 1, Label: "紧急不重要"},
			{Priority: 0, Label: "不重要不紧急"},
		},
		HabitWeek: make([]StatsHabitDay, 0, 7),
	}

	// Global headline counters.
	if err := rdb.QueryRowContext(ctx, `
		SELECT
			COALESCE(SUM(CASE WHEN status = 'open' THEN 1 ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN status = 'done' AND date_local = ? THEN 1 ELSE 0 END), 0)
		FROM items
		WHERE deleted_at IS NULL AND status != 'cancelled'`, todayKey).
		Scan(&out.Summary.TotalOpen, &out.Summary.TotalDone, &out.Summary.DoneToday); err != nil {
		return StatsPayload{}, fmt.Errorf("store: stats summary: %w", err)
	}
	_ = rdb.QueryRowContext(ctx, `SELECT COUNT(*) FROM categories`).Scan(&out.Summary.ListsCount)
	_ = rdb.QueryRowContext(ctx, `
		SELECT COUNT(DISTINCT d) FROM (
			SELECT date_local AS d FROM items WHERE deleted_at IS NULL AND status = 'done' AND date_local <> ''
			UNION
			SELECT date_local AS d FROM habit_logs WHERE date_local <> ''
		)`).Scan(&out.Summary.ActiveDays)

	// Selected range scheduled + unscheduled (updated_at fallback for date_local='').
	var schedDone, schedOpen, prevDone, prevOpen int
	if err := rdb.QueryRowContext(ctx, `
		SELECT
			COALESCE(SUM(CASE WHEN status = 'done' AND date_local <> '' THEN 1 ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN status = 'open' AND date_local <> '' THEN 1 ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN status = 'done' AND date_local <> '' AND carried_from = '' THEN 1 ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN status = 'done' AND carried_from <> '' THEN 1 ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN status = 'done' AND date_local = '' THEN 1 ELSE 0 END), 0)
		FROM items
		WHERE deleted_at IS NULL AND status != 'cancelled'
		  AND (
		    (date_local >= ? AND date_local <= ?)
		    OR (date_local = '' AND substr(updated_at, 1, 10) >= ? AND substr(updated_at, 1, 10) <= ?)
		  )`, start, end, start, end).
		Scan(&schedDone, &schedOpen, &out.StatusBreakdown.OnTime, &out.StatusBreakdown.Carried, &out.StatusBreakdown.Unscheduled); err != nil {
		return StatsPayload{}, fmt.Errorf("store: stats range: %w", err)
	}
	out.StatusBreakdown.Open = schedOpen
	out.Summary.DoneInRange = schedDone + out.StatusBreakdown.Unscheduled
	out.Summary.CompletionRate = calcRate(schedDone, schedDone+schedOpen)

	// Previous period scheduled rate + done count.
	var prevUnsched int
	if err := rdb.QueryRowContext(ctx, `
		SELECT
			COALESCE(SUM(CASE WHEN status = 'done' AND date_local <> '' THEN 1 ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN status = 'open' AND date_local <> '' THEN 1 ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN status = 'done' AND date_local = '' THEN 1 ELSE 0 END), 0)
		FROM items
		WHERE deleted_at IS NULL AND status != 'cancelled'
		  AND (
		    (date_local >= ? AND date_local <= ?)
		    OR (date_local = '' AND substr(updated_at, 1, 10) >= ? AND substr(updated_at, 1, 10) <= ?)
		  )`, prevStart, prevEnd, prevStart, prevEnd).
		Scan(&prevDone, &prevOpen, &prevUnsched); err != nil {
		return StatsPayload{}, fmt.Errorf("store: stats prev range: %w", err)
	}
	out.Summary.PrevDoneInRange = prevDone + prevUnsched
	out.Summary.PrevCompletionRate = calcRate(prevDone, prevDone+prevOpen)

	// Single query for 8-week (56-day) daily counts covers both daily_trend (14d) and weekly_trend (8w).
	w56Start := today.AddDate(0, 0, -55).Format(DateLayout)
	byDayDone := make(map[string]int, 56)
	byDayTotal := make(map[string]int, 56)
	dRows, err := rdb.QueryContext(ctx, `
		SELECT date_local,
		       COALESCE(SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END), 0),
		       COUNT(*)
		FROM items
		WHERE deleted_at IS NULL AND status != 'cancelled'
		  AND date_local >= ? AND date_local <= ?
		GROUP BY date_local`, w56Start, todayKey)
	if err != nil {
		return StatsPayload{}, fmt.Errorf("store: stats trend: %w", err)
	}
	for dRows.Next() {
		var d string
		var done, total int
		if err := dRows.Scan(&d, &done, &total); err != nil {
			dRows.Close()
			return StatsPayload{}, err
		}
		byDayDone[d] = done
		byDayTotal[d] = total
	}
	if err := dRows.Err(); err != nil {
		dRows.Close()
		return StatsPayload{}, err
	}
	dRows.Close()

	for i := 13; i >= 0; i-- {
		key := today.AddDate(0, 0, -i).Format(DateLayout)
		d, tot := byDayDone[key], byDayTotal[key]
		out.DailyTrend = append(out.DailyTrend, StatsDailyPoint{
			Date: key, Done: d, Total: tot, Rate: calcRate(d, tot),
		})
	}
	for w := 7; w >= 0; w-- {
		ws := today.AddDate(0, 0, -(w*7 + 6))
		var wd, wt int
		for d := 0; d < 7; d++ {
			key := ws.AddDate(0, 0, d).Format(DateLayout)
			wd += byDayDone[key]
			wt += byDayTotal[key]
		}
		out.WeeklyTrend = append(out.WeeklyTrend, StatsWeeklyPoint{
			Label: ws.Format("1/2"),
			Start: ws.Format(DateLayout),
			Done:  wd,
			Total: wt,
			Rate:  calcRate(wd, wt),
		})
	}

	// Done items by category in selected range.
	cRows, err := rdb.QueryContext(ctx, `
		SELECT COALESCE(c.id, ''), COALESCE(c.name, '未分类'), COUNT(*)
		FROM items i
		LEFT JOIN categories c ON c.id = i.category_id
		WHERE i.deleted_at IS NULL AND i.status = 'done'
		  AND (
		    (i.date_local >= ? AND i.date_local <= ?)
		    OR (i.date_local = '' AND substr(i.updated_at, 1, 10) >= ? AND substr(i.updated_at, 1, 10) <= ?)
		  )
		GROUP BY COALESCE(c.id, ''), COALESCE(c.name, '未分类')`,
		start, end, start, end)
	if err != nil {
		return StatsPayload{}, fmt.Errorf("store: stats by category: %w", err)
	}
	for cRows.Next() {
		var item StatsCategoryItem
		if err := cRows.Scan(&item.ID, &item.Name, &item.Count); err != nil {
			cRows.Close()
			return StatsPayload{}, err
		}
		out.ByCategory = append(out.ByCategory, item)
	}
	if err := cRows.Err(); err != nil {
		cRows.Close()
		return StatsPayload{}, err
	}
	cRows.Close()
	sort.Slice(out.ByCategory, func(i, j int) bool {
		if out.ByCategory[i].Count != out.ByCategory[j].Count {
			return out.ByCategory[i].Count > out.ByCategory[j].Count
		}
		return out.ByCategory[i].Name < out.ByCategory[j].Name
	})

	// Done items by tag in selected range.
	tRows, err := rdb.QueryContext(ctx, `
		SELECT t.id, t.name, t.color, COUNT(*)
		FROM items i
		JOIN item_tags it ON it.item_id = i.id
		JOIN tags t ON t.id = it.tag_id
		WHERE i.deleted_at IS NULL AND i.status = 'done'
		  AND (
		    (i.date_local >= ? AND i.date_local <= ?)
		    OR (i.date_local = '' AND substr(i.updated_at, 1, 10) >= ? AND substr(i.updated_at, 1, 10) <= ?)
		  )
		GROUP BY t.id, t.name, t.color`,
		start, end, start, end)
	if err != nil {
		return StatsPayload{}, fmt.Errorf("store: stats by tag: %w", err)
	}
	for tRows.Next() {
		var item StatsTagItem
		if err := tRows.Scan(&item.ID, &item.Name, &item.Color, &item.Count); err != nil {
			tRows.Close()
			return StatsPayload{}, err
		}
		out.ByTag = append(out.ByTag, item)
	}
	if err := tRows.Err(); err != nil {
		tRows.Close()
		return StatsPayload{}, err
	}
	tRows.Close()
	sort.Slice(out.ByTag, func(i, j int) bool {
		if out.ByTag[i].Count != out.ByTag[j].Count {
			return out.ByTag[i].Count > out.ByTag[j].Count
		}
		return out.ByTag[i].Name < out.ByTag[j].Name
	})

	// Done items by priority bucket (3, 2, 1, 0) in selected range.
	pRows, err := rdb.QueryContext(ctx, `
		SELECT CASE
			WHEN priority = 3 OR (important = 1 AND urgent = 1) THEN 3
			WHEN priority = 2 OR (important = 1 AND urgent = 0) THEN 2
			WHEN priority = 1 OR (important = 0 AND urgent = 1) THEN 1
			ELSE 0
		END AS bucket, COUNT(*)
		FROM items
		WHERE deleted_at IS NULL AND status = 'done'
		  AND (
		    (date_local >= ? AND date_local <= ?)
		    OR (date_local = '' AND substr(updated_at, 1, 10) >= ? AND substr(updated_at, 1, 10) <= ?)
		  )
		GROUP BY bucket`,
		start, end, start, end)
	if err != nil {
		return StatsPayload{}, fmt.Errorf("store: stats by priority: %w", err)
	}
	for pRows.Next() {
		var bucket, count int
		if err := pRows.Scan(&bucket, &count); err != nil {
			pRows.Close()
			return StatsPayload{}, err
		}
		// out.ByPriority is ordered 3, 2, 1, 0 -> index is 3 - bucket.
		if bucket >= 0 && bucket <= 3 {
			out.ByPriority[3-bucket].Count = count
		}
	}
	if err := pRows.Err(); err != nil {
		pRows.Close()
		return StatsPayload{}, err
	}
	pRows.Close()

	// Habit 7-day completion ring (active non-archived habits).
	var habitTotal int
	_ = rdb.QueryRowContext(ctx, `SELECT COUNT(*) FROM habits WHERE archived = 0`).Scan(&habitTotal)
	hStart := today.AddDate(0, 0, -6).Format(DateLayout)
	habitDoneByDay := make(map[string]int, 7)
	hRows, err := rdb.QueryContext(ctx, `
		SELECT hl.date_local, COUNT(DISTINCT hl.habit_id)
		FROM habit_logs hl
		JOIN habits h ON h.id = hl.habit_id
		WHERE h.archived = 0 AND hl.date_local >= ? AND hl.date_local <= ?
		GROUP BY hl.date_local`, hStart, todayKey)
	if err != nil {
		return StatsPayload{}, fmt.Errorf("store: stats habit week: %w", err)
	}
	for hRows.Next() {
		var d string
		var cnt int
		if err := hRows.Scan(&d, &cnt); err != nil {
			hRows.Close()
			return StatsPayload{}, err
		}
		habitDoneByDay[d] = cnt
	}
	if err := hRows.Err(); err != nil {
		hRows.Close()
		return StatsPayload{}, err
	}
	hRows.Close()

	for i := 6; i >= 0; i-- {
		dt := today.AddDate(0, 0, -i)
		key := dt.Format(DateLayout)
		out.HabitWeek = append(out.HabitWeek, StatsHabitDay{
			Date:    key,
			Weekday: statsWeekdaysZH[dt.Weekday()],
			Done:    habitDoneByDay[key],
			Total:   habitTotal,
		})
	}

	return out, nil
}

// ComputeSidebarCounts returns open item counts for the navigation sidebar.
func (s *Store) ComputeSidebarCounts(ctx context.Context, todayKey string) (SidebarCounts, error) {
	rdb := s.readDB()
	out := SidebarCounts{
		Categories: make(map[string]int),
		Tags:       make(map[string]int),
	}
	if err := rdb.QueryRowContext(ctx, `
		SELECT
			COALESCE(SUM(CASE WHEN inbox = 0 AND date_local = ? THEN 1 ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN inbox = 1 OR date_local = '' THEN 1 ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN inbox = 0 AND date_local <> '' THEN 1 ELSE 0 END), 0)
		FROM items
		WHERE deleted_at IS NULL AND status = 'open'`, todayKey).
		Scan(&out.Today, &out.Inbox, &out.Upcoming); err != nil {
		return SidebarCounts{}, fmt.Errorf("store: sidebar counts: %w", err)
	}

	cRows, err := rdb.QueryContext(ctx, `
		SELECT category_id, COUNT(*)
		FROM items
		WHERE deleted_at IS NULL AND status = 'open' AND COALESCE(category_id, '') <> ''
		GROUP BY category_id`)
	if err != nil {
		return SidebarCounts{}, fmt.Errorf("store: sidebar category counts: %w", err)
	}
	for cRows.Next() {
		var id string
		var cnt int
		if err := cRows.Scan(&id, &cnt); err != nil {
			cRows.Close()
			return SidebarCounts{}, err
		}
		out.Categories[id] = cnt
	}
	if err := cRows.Err(); err != nil {
		cRows.Close()
		return SidebarCounts{}, err
	}
	cRows.Close()

	tRows, err := rdb.QueryContext(ctx, `
		SELECT it.tag_id, COUNT(*)
		FROM items i
		JOIN item_tags it ON it.item_id = i.id
		WHERE i.deleted_at IS NULL AND i.status = 'open'
		GROUP BY it.tag_id`)
	if err != nil {
		return SidebarCounts{}, fmt.Errorf("store: sidebar tag counts: %w", err)
	}
	for tRows.Next() {
		var id string
		var cnt int
		if err := tRows.Scan(&id, &cnt); err != nil {
			tRows.Close()
			return SidebarCounts{}, err
		}
		out.Tags[id] = cnt
	}
	if err := tRows.Err(); err != nil {
		tRows.Close()
		return SidebarCounts{}, err
	}
	tRows.Close()

	if _, summary, err := s.ListSubscriptions(ctx, todayKey); err == nil {
		out.SubscriptionsDue = summary.DueSoonCount
	}

	return out, nil
}

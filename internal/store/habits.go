package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"math"
	"sort"
	"strings"
	"time"

	"github.com/google/uuid"
)

// HabitGroup organizes habits (e.g., daily, health, study).
type HabitGroup struct {
	ID        string    `json:"id"`
	Name      string    `json:"name"`
	SortOrder int       `json:"sort_order"`
	CreatedAt time.Time `json:"created_at"`
}

// SubprojectKind is either numeric/count or positive-timer duration.
type SubprojectKind string

const (
	SubprojectKindCount SubprojectKind = "count"
	SubprojectKindTimed SubprojectKind = "timed"
)

// HabitSubproject is a trackable metric inside a habit (e.g., push-ups, running km, meditation min).
type HabitSubproject struct {
	ID        string         `json:"id"`
	HabitID   string         `json:"habit_id"`
	Name      string         `json:"name"`
	Kind      SubprojectKind `json:"kind"`
	Unit      string         `json:"unit"`
	Step      float64        `json:"step"`
	Target    float64        `json:"target"`
	Color     string         `json:"color"`
	SortOrder int            `json:"sort_order"`
	CreatedAt time.Time      `json:"created_at"`

	// Aggregated rollups for the habit card.
	TodayTotal float64 `json:"today_total"`
	WeekTotal  float64 `json:"week_total"`
	MonthTotal float64 `json:"month_total"`
	YearTotal  float64 `json:"year_total"`
	AllTotal   float64 `json:"all_total"`
	LogCount   int     `json:"log_count"`
}

// HabitDayDot represents one day cell in the card's recent-21-day strip.
type HabitDayDot struct {
	Date   string   `json:"date"`
	Colors []string `json:"colors"`
}

// Habit is a top-level habit project containing one or more subprojects.
type Habit struct {
	ID          string            `json:"id"`
	GroupID     string            `json:"group_id"`
	Name        string            `json:"name"`
	Description string            `json:"description"`
	Icon        string            `json:"icon"`
	Color       string            `json:"color"`
	Archived    bool              `json:"archived"`
	SortOrder   int               `json:"sort_order"`
	CreatedAt   time.Time         `json:"created_at"`
	UpdatedAt   time.Time         `json:"updated_at"`
	Subprojects []HabitSubproject `json:"subprojects"`

	// Rollups for overview cards.
	TotalDays    int           `json:"total_days"`
	TotalLogs    int           `json:"total_logs"`
	DoneToday    bool          `json:"done_today"`
	LastLoggedAt string        `json:"last_logged_at,omitempty"`
	RecentDots   []HabitDayDot `json:"recent_dots"`
}

// HabitLog is a single check-in record for one subproject.
type HabitLog struct {
	ID             string    `json:"id"`
	HabitID        string    `json:"habit_id"`
	HabitName      string    `json:"habit_name,omitempty"`
	HabitIcon      string    `json:"habit_icon,omitempty"`
	HabitColor     string    `json:"habit_color,omitempty"`
	SubprojectID   string    `json:"subproject_id"`
	SubprojectName string    `json:"subproject_name,omitempty"`
	SubprojectUnit string    `json:"subproject_unit,omitempty"`
	SubprojectKind string    `json:"subproject_kind,omitempty"`
	SubprojectCol  string    `json:"subproject_color,omitempty"`
	DateLocal      string    `json:"date_local"`
	Value          float64   `json:"value"`
	DurationSec    int       `json:"duration_sec"`
	Note           string    `json:"note"`
	PhotoPath      string    `json:"photo_path,omitempty"`
	PhotoURL       string    `json:"photo_url,omitempty"`
	LoggedAt       time.Time `json:"logged_at"`
}

// HabitTimer is a live running positive timer for a timed subproject.
type HabitTimer struct {
	SubprojectID   string    `json:"subproject_id"`
	HabitID        string    `json:"habit_id"`
	HabitName      string    `json:"habit_name,omitempty"`
	SubprojectName string    `json:"subproject_name,omitempty"`
	SubprojectCol  string    `json:"subproject_color,omitempty"`
	StartedAt      time.Time `json:"started_at"`
}

// HabitCheckinEntry is one subproject measurement inside a batch check-in.
type HabitCheckinEntry struct {
	SubprojectID string  `json:"subproject_id"`
	Value        float64 `json:"value"`
	DurationSec  int     `json:"duration_sec"`
}

// HabitStatsSeriesPoint is one bar point in a subproject trend chart.
type HabitStatsSeriesPoint struct {
	Date  string  `json:"date"`
	Value float64 `json:"value"`
}

// HabitSubprojectStat summarizes one subproject over a selected range.
type HabitSubprojectStat struct {
	ID          string                  `json:"id"`
	Name        string                  `json:"name"`
	Kind        SubprojectKind          `json:"kind"`
	Unit        string                  `json:"unit"`
	Color       string                  `json:"color"`
	Total       float64                 `json:"total"`
	Count       int                     `json:"count"`
	Days        int                     `json:"days"`
	AvgPerLog   float64                 `json:"avg_per_log"`
	MaxValue    float64                 `json:"max_value"`
	MinValue    float64                 `json:"min_value"`
	ShareCount  float64                 `json:"share_count"`
	ShareValue  float64                 `json:"share_value"`
	Series      []HabitStatsSeriesPoint `json:"series"`
}

// HabitStatsPayload is the complete statistics & annual heatmap response for one habit.
type HabitStatsPayload struct {
	Habit       Habit                 `json:"habit"`
	Range       string                `json:"range"`
	Anchor      string                `json:"anchor"`
	StartDate   string                `json:"start_date"`
	EndDate     string                `json:"end_date"`
	Year        int                   `json:"year"`
	Days        int                   `json:"days"`
	Logs        int                   `json:"logs"`
	AvgInterval float64               `json:"avg_interval"`
	Subprojects []HabitSubprojectStat `json:"subprojects"`
	Heatmap     map[string][]string   `json:"heatmap"`
	WeekDates   []HabitDayDot         `json:"week_dates"`
}

var defaultSubprojectColors = []string{
	"#3b5bdb", "#e67700", "#2f9e44", "#0c8599", "#c2255c", "#7048e8",
}

func round2(v float64) float64 {
	return math.Round(v*100) / 100
}

func weekBoundsMonday(d time.Time) (string, string) {
	wd := int(d.Weekday())
	if wd == 0 {
		wd = 7
	}
	mon := d.AddDate(0, 0, -(wd - 1))
	sun := mon.AddDate(0, 0, 6)
	return mon.Format("2006-01-02"), sun.Format("2006-01-02")
}

// ListHabitGroups returns all habit groups sorted by sort_order, created_at.
func (s *Store) ListHabitGroups(ctx context.Context) ([]HabitGroup, error) {
	rows, err := s.readDB().QueryContext(ctx, `
		SELECT id, name, sort_order, created_at
		FROM habit_groups
		ORDER BY sort_order ASC, created_at ASC`)
	if err != nil {
		return nil, fmt.Errorf("store: list habit groups: %w", err)
	}
	defer rows.Close()
	out := make([]HabitGroup, 0)
	for rows.Next() {
		var g HabitGroup
		var created string
		if err := rows.Scan(&g.ID, &g.Name, &g.SortOrder, &created); err != nil {
			return nil, fmt.Errorf("store: scan habit group: %w", err)
		}
		if t := parseTime(created); t != nil {
			g.CreatedAt = *t
		}
		out = append(out, g)
	}
	return out, rows.Err()
}

// CreateHabitGroup inserts a new habit group.
func (s *Store) CreateHabitGroup(ctx context.Context, name string) (HabitGroup, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return HabitGroup{}, errors.New("分组名称不能为空")
	}
	if len([]rune(name)) > 30 {
		return HabitGroup{}, errors.New("分组名称不能超过 30 个字符")
	}
	g := HabitGroup{
		ID:        uuid.NewString(),
		Name:      name,
		CreatedAt: s.Now().UTC(),
	}
	_, err := s.db.ExecContext(ctx,
		`INSERT INTO habit_groups (id, name, sort_order, created_at) VALUES (?, ?, 0, ?)`,
		g.ID, g.Name, timeStr(g.CreatedAt),
	)
	if err != nil {
		if strings.Contains(strings.ToLower(err.Error()), "unique") {
			return HabitGroup{}, errors.New("已有同名分组")
		}
		return HabitGroup{}, fmt.Errorf("store: create habit group: %w", err)
	}
	return g, nil
}

// DeleteHabitGroup removes a group and clears group_id on habits using it.
func (s *Store) DeleteHabitGroup(ctx context.Context, id string) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, `UPDATE habits SET group_id='' WHERE group_id=?`, id); err != nil {
		return err
	}
	res, err := tx.ExecContext(ctx, `DELETE FROM habit_groups WHERE id=?`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return tx.Commit()
}

// ListHabits returns all habits (active or archived based on includeArchived)
// enriched with subprojects, totals, and a 21-day color dot matrix.
func (s *Store) ListHabits(ctx context.Context, todayKey string, includeArchived bool) ([]Habit, error) {
	q := `
		SELECT id, group_id, name, description, icon, color, archived, sort_order, created_at, updated_at
		FROM habits`
	if !includeArchived {
		q += ` WHERE archived = 0`
	}
	q += ` ORDER BY sort_order ASC, created_at ASC`
	rows, err := s.readDB().QueryContext(ctx, q)
	if err != nil {
		return nil, fmt.Errorf("store: list habits: %w", err)
	}
	defer rows.Close()

	habits := make([]Habit, 0)
	byID := make(map[string]int)
	for rows.Next() {
		var h Habit
		var archived int
		var created, updated string
		if err := rows.Scan(
			&h.ID, &h.GroupID, &h.Name, &h.Description, &h.Icon, &h.Color,
			&archived, &h.SortOrder, &created, &updated,
		); err != nil {
			return nil, fmt.Errorf("store: scan habit: %w", err)
		}
		h.Archived = archived != 0
		if t := parseTime(created); t != nil {
			h.CreatedAt = *t
		}
		if t := parseTime(updated); t != nil {
			h.UpdatedAt = *t
		}
		h.Subprojects = make([]HabitSubproject, 0)
		byID[h.ID] = len(habits)
		habits = append(habits, h)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if len(habits) == 0 {
		return habits, nil
	}

	// Load subprojects.
	subRows, err := s.readDB().QueryContext(ctx, `
		SELECT id, habit_id, name, kind, unit, step, target, color, sort_order, created_at
		FROM habit_subprojects
		ORDER BY sort_order ASC, created_at ASC`)
	if err != nil {
		return nil, fmt.Errorf("store: list subprojects: %w", err)
	}
	defer subRows.Close()

	subIndex := make(map[string][2]int) // subID -> [habitIdx, subIdx]
	subColor := make(map[string]string)
	for subRows.Next() {
		var sp HabitSubproject
		var kind, created string
		if err := subRows.Scan(
			&sp.ID, &sp.HabitID, &sp.Name, &kind, &sp.Unit, &sp.Step,
			&sp.Target, &sp.Color, &sp.SortOrder, &created,
		); err != nil {
			return nil, fmt.Errorf("store: scan subproject: %w", err)
		}
		sp.Kind = SubprojectKind(kind)
		if t := parseTime(created); t != nil {
			sp.CreatedAt = *t
		}
		hIdx, ok := byID[sp.HabitID]
		if !ok {
			continue
		}
		sIdx := len(habits[hIdx].Subprojects)
		habits[hIdx].Subprojects = append(habits[hIdx].Subprojects, sp)
		subIndex[sp.ID] = [2]int{hIdx, sIdx}
		subColor[sp.ID] = sp.Color
	}
	if err := subRows.Err(); err != nil {
		return nil, err
	}

	today, err := parseDateOnly(todayKey)
	if err != nil {
		today = s.Now().UTC()
		todayKey = today.Format("2006-01-02")
	}
	weekStart, weekEnd := weekBoundsMonday(today)
	monthPrefix := todayKey[:7]
	yearPrefix := todayKey[:4]
	recentStart := today.AddDate(0, 0, -20).Format("2006-01-02")

	// Precompute recent 21 dates.
	recentDates := make([]string, 21)
	for i := 0; i < 21; i++ {
		recentDates[i] = today.AddDate(0, 0, -(20 - i)).Format("2006-01-02")
	}

	// 1. Habit-level totals in SQL (one row per habit, no full-history scan into Go).
	hAggRows, err := s.readDB().QueryContext(ctx, `
		SELECT habit_id,
		       COUNT(*),
		       COUNT(DISTINCT date_local),
		       COALESCE(MAX(logged_at), ''),
		       MAX(CASE WHEN date_local = ? THEN 1 ELSE 0 END)
		FROM habit_logs
		GROUP BY habit_id`, todayKey)
	if err != nil {
		return nil, fmt.Errorf("store: aggregate habits: %w", err)
	}
	for hAggRows.Next() {
		var hID, lastLogged string
		var totalLogs, totalDays, doneToday int
		if err := hAggRows.Scan(&hID, &totalLogs, &totalDays, &lastLogged, &doneToday); err != nil {
			hAggRows.Close()
			return nil, fmt.Errorf("store: scan habit agg: %w", err)
		}
		if hIdx, ok := byID[hID]; ok {
			habits[hIdx].TotalLogs = totalLogs
			habits[hIdx].TotalDays = totalDays
			habits[hIdx].LastLoggedAt = lastLogged
			habits[hIdx].DoneToday = doneToday != 0
		}
	}
	if err := hAggRows.Err(); err != nil {
		hAggRows.Close()
		return nil, err
	}
	hAggRows.Close()

	// 2. Subproject rollups in SQL (one row per subproject).
	sAggRows, err := s.readDB().QueryContext(ctx, `
		SELECT subproject_id,
		       COUNT(*),
		       COALESCE(SUM(value), 0),
		       COALESCE(SUM(CASE WHEN date_local = ? THEN value ELSE 0 END), 0),
		       COALESCE(SUM(CASE WHEN date_local >= ? AND date_local <= ? THEN value ELSE 0 END), 0),
		       COALESCE(SUM(CASE WHEN date_local LIKE ? THEN value ELSE 0 END), 0),
		       COALESCE(SUM(CASE WHEN date_local LIKE ? THEN value ELSE 0 END), 0)
		FROM habit_logs
		GROUP BY subproject_id`,
		todayKey, weekStart, weekEnd, monthPrefix+"%", yearPrefix+"%")
	if err != nil {
		return nil, fmt.Errorf("store: aggregate habit subprojects: %w", err)
	}
	for sAggRows.Next() {
		var sID string
		var logCount int
		var allTotal, todayTotal, weekTotal, monthTotal, yearTotal float64
		if err := sAggRows.Scan(&sID, &logCount, &allTotal, &todayTotal, &weekTotal, &monthTotal, &yearTotal); err != nil {
			sAggRows.Close()
			return nil, fmt.Errorf("store: scan subproject agg: %w", err)
		}
		if pair, ok := subIndex[sID]; ok {
			sp := &habits[pair[0]].Subprojects[pair[1]]
			sp.LogCount = logCount
			sp.AllTotal = round2(allTotal)
			sp.TodayTotal = round2(todayTotal)
			sp.WeekTotal = round2(weekTotal)
			sp.MonthTotal = round2(monthTotal)
			sp.YearTotal = round2(yearTotal)
		}
	}
	if err := sAggRows.Err(); err != nil {
		sAggRows.Close()
		return nil, err
	}
	sAggRows.Close()

	// 3. Only the bounded 21-day window is scanned to build recent dot colors in order.
	habitDotColors := make([]map[string][]string, len(habits))
	for i := range habits {
		habitDotColors[i] = make(map[string][]string)
	}
	dotRows, err := s.readDB().QueryContext(ctx, `
		SELECT habit_id, subproject_id, date_local
		FROM habit_logs
		WHERE date_local >= ? AND date_local <= ?
		ORDER BY logged_at ASC`, recentStart, todayKey)
	if err != nil {
		return nil, fmt.Errorf("store: recent habit dots: %w", err)
	}
	for dotRows.Next() {
		var hID, sID, dateLocal string
		if err := dotRows.Scan(&hID, &sID, &dateLocal); err != nil {
			dotRows.Close()
			return nil, fmt.Errorf("store: scan habit dot: %w", err)
		}
		hIdx, ok := byID[hID]
		if !ok {
			continue
		}
		col := subColor[sID]
		if col == "" {
			col = habits[hIdx].Color
		}
		curCols := habitDotColors[hIdx][dateLocal]
		exists := false
		for _, c := range curCols {
			if c == col {
				exists = true
				break
			}
		}
		if !exists {
			habitDotColors[hIdx][dateLocal] = append(curCols, col)
		}
	}
	if err := dotRows.Err(); err != nil {
		dotRows.Close()
		return nil, err
	}
	dotRows.Close()

	for i := range habits {
		dots := make([]HabitDayDot, len(recentDates))
		for dIdx, d := range recentDates {
			cols := habitDotColors[i][d]
			if cols == nil {
				cols = []string{}
			}
			dots[dIdx] = HabitDayDot{Date: d, Colors: cols}
		}
		habits[i].RecentDots = dots
	}

	return habits, nil
}

// CreateHabit creates a habit along with its initial subprojects (at least one default).
func (s *Store) CreateHabit(ctx context.Context, in Habit, todayKey string) (Habit, error) {
	in.Name = strings.TrimSpace(in.Name)
	if in.Name == "" {
		return Habit{}, errors.New("习惯名称不能为空")
	}
	if len([]rune(in.Name)) > 60 {
		return Habit{}, errors.New("习惯名称不能超过 60 个字符")
	}
	if in.Icon == "" {
		in.Icon = "flame"
	}
	if in.Color == "" {
		in.Color = "#3b5bdb"
	}
	now := s.Now().UTC()
	in.ID = uuid.NewString()
	in.CreatedAt = now
	in.UpdatedAt = now

	if len(in.Subprojects) == 0 {
		in.Subprojects = []HabitSubproject{{
			Name:  in.Name,
			Kind:  SubprojectKindCount,
			Unit:  "次",
			Step:  1,
			Color: in.Color,
		}}
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return Habit{}, err
	}
	defer tx.Rollback()

	_, err = tx.ExecContext(ctx, `
		INSERT INTO habits (id, group_id, name, description, icon, color, archived, sort_order, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
		in.ID, strings.TrimSpace(in.GroupID), in.Name, strings.TrimSpace(in.Description),
		in.Icon, in.Color, in.SortOrder, timeStr(now), timeStr(now),
	)
	if err != nil {
		return Habit{}, fmt.Errorf("store: create habit: %w", err)
	}

	for i, sp := range in.Subprojects {
		spName := strings.TrimSpace(sp.Name)
		if spName == "" {
			continue
		}
		if sp.Kind != SubprojectKindTimed {
			sp.Kind = SubprojectKindCount
		}
		unit := strings.TrimSpace(sp.Unit)
		if unit == "" {
			if sp.Kind == SubprojectKindTimed {
				unit = "分钟"
			} else {
				unit = "次"
			}
		}
		step := sp.Step
		if step <= 0 {
			if sp.Kind == SubprojectKindTimed {
				step = 15
			} else {
				step = 1
			}
		}
		col := strings.TrimSpace(sp.Color)
		if col == "" {
			col = defaultSubprojectColors[i%len(defaultSubprojectColors)]
		}
		spID := uuid.NewString()
		_, err = tx.ExecContext(ctx, `
			INSERT INTO habit_subprojects (id, habit_id, name, kind, unit, step, target, color, sort_order, created_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			spID, in.ID, spName, string(sp.Kind), unit, step, sp.Target, col, i, timeStr(now),
		)
		if err != nil {
			return Habit{}, fmt.Errorf("store: create subproject: %w", err)
		}
	}

	if err := tx.Commit(); err != nil {
		return Habit{}, err
	}
	all, err := s.ListHabits(ctx, todayKey, true)
	if err != nil {
		return Habit{}, err
	}
	for _, h := range all {
		if h.ID == in.ID {
			return h, nil
		}
	}
	return Habit{}, ErrNotFound
}

// HabitPatch carries fields to update on a habit (and optionally replace/upsert subprojects).
type HabitPatch struct {
	GroupID     *string
	Name        *string
	Description *string
	Icon        *string
	Color       *string
	Archived    *bool
	Subprojects *[]HabitSubproject
}

// UpdateHabit updates a habit's metadata and optionally synchronizes its subprojects.
func (s *Store) UpdateHabit(ctx context.Context, id string, patch HabitPatch, todayKey string) (Habit, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return Habit{}, err
	}
	defer tx.Rollback()

	var cur Habit
	var archived int
	err = tx.QueryRowContext(ctx, `
		SELECT id, group_id, name, description, icon, color, archived, sort_order
		FROM habits WHERE id=?`, id).Scan(
		&cur.ID, &cur.GroupID, &cur.Name, &cur.Description, &cur.Icon, &cur.Color, &archived, &cur.SortOrder,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return Habit{}, ErrNotFound
	}
	if err != nil {
		return Habit{}, err
	}
	cur.Archived = archived != 0

	if patch.GroupID != nil {
		cur.GroupID = strings.TrimSpace(*patch.GroupID)
	}
	if patch.Name != nil {
		n := strings.TrimSpace(*patch.Name)
		if n == "" {
			return Habit{}, errors.New("习惯名称不能为空")
		}
		cur.Name = n
	}
	if patch.Description != nil {
		cur.Description = strings.TrimSpace(*patch.Description)
	}
	if patch.Icon != nil && strings.TrimSpace(*patch.Icon) != "" {
		cur.Icon = strings.TrimSpace(*patch.Icon)
	}
	if patch.Color != nil && strings.TrimSpace(*patch.Color) != "" {
		cur.Color = strings.TrimSpace(*patch.Color)
	}
	if patch.Archived != nil {
		cur.Archived = *patch.Archived
	}
	now := s.Now().UTC()
	_, err = tx.ExecContext(ctx, `
		UPDATE habits SET group_id=?, name=?, description=?, icon=?, color=?, archived=?, updated_at=?
		WHERE id=?`,
		cur.GroupID, cur.Name, cur.Description, cur.Icon, cur.Color, boolInt(cur.Archived), timeStr(now), id,
	)
	if err != nil {
		return Habit{}, fmt.Errorf("store: update habit: %w", err)
	}

	if patch.Subprojects != nil {
		keep := make(map[string]bool)
		for i, sp := range *patch.Subprojects {
			spName := strings.TrimSpace(sp.Name)
			if spName == "" {
				continue
			}
			if sp.Kind != SubprojectKindTimed {
				sp.Kind = SubprojectKindCount
			}
			unit := strings.TrimSpace(sp.Unit)
			if unit == "" {
				if sp.Kind == SubprojectKindTimed {
					unit = "分钟"
				} else {
					unit = "次"
				}
			}
			step := sp.Step
			if step <= 0 {
				step = 1
			}
			col := strings.TrimSpace(sp.Color)
			if col == "" {
				col = defaultSubprojectColors[i%len(defaultSubprojectColors)]
			}
			if sp.ID != "" {
				res, err := tx.ExecContext(ctx, `
					UPDATE habit_subprojects
					SET name=?, kind=?, unit=?, step=?, target=?, color=?, sort_order=?
					WHERE id=? AND habit_id=?`,
					spName, string(sp.Kind), unit, step, sp.Target, col, i, sp.ID, id,
				)
				if err != nil {
					return Habit{}, err
				}
				if n, _ := res.RowsAffected(); n > 0 {
					keep[sp.ID] = true
					continue
				}
			}
			spID := uuid.NewString()
			_, err = tx.ExecContext(ctx, `
				INSERT INTO habit_subprojects (id, habit_id, name, kind, unit, step, target, color, sort_order, created_at)
				VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
				spID, id, spName, string(sp.Kind), unit, step, sp.Target, col, i, timeStr(now),
			)
			if err != nil {
				return Habit{}, err
			}
			keep[spID] = true
		}
		if len(keep) > 0 {
			existing, err := tx.QueryContext(ctx, `SELECT id FROM habit_subprojects WHERE habit_id=?`, id)
			if err != nil {
				return Habit{}, err
			}
			var toDelete []string
			for existing.Next() {
				var sid string
				if err := existing.Scan(&sid); err == nil && !keep[sid] {
					toDelete = append(toDelete, sid)
				}
			}
			existing.Close()
			for _, sid := range toDelete {
				if _, err := tx.ExecContext(ctx, `DELETE FROM habit_subprojects WHERE id=? AND habit_id=?`, sid, id); err != nil {
					return Habit{}, err
				}
			}
		}
	}

	if err := tx.Commit(); err != nil {
		return Habit{}, err
	}
	all, err := s.ListHabits(ctx, todayKey, true)
	if err != nil {
		return Habit{}, err
	}
	for _, h := range all {
		if h.ID == id {
			return h, nil
		}
	}
	return Habit{}, ErrNotFound
}

// DeleteHabit deletes a habit and returns any photo_paths from its logs so the
// server can unlink files from disk.
func (s *Store) DeleteHabit(ctx context.Context, id string) ([]string, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT DISTINCT photo_path FROM habit_logs WHERE habit_id=? AND photo_path <> ''`, id)
	if err != nil {
		return nil, err
	}
	var photos []string
	for rows.Next() {
		var p string
		if err := rows.Scan(&p); err == nil && p != "" {
			photos = append(photos, p)
		}
	}
	rows.Close()

	res, err := s.db.ExecContext(ctx, `DELETE FROM habits WHERE id=?`, id)
	if err != nil {
		return nil, fmt.Errorf("store: delete habit: %w", err)
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return nil, ErrNotFound
	}
	return photos, nil
}

// ToggleHabitDay deletes all logs for habitID on dateLocal if any exist, or
// records one default check-in on its first subproject otherwise.
// Returned photos are orphaned photo paths safe to remove from disk.
func (s *Store) ToggleHabitDay(ctx context.Context, habitID, dateLocal string) (checked bool, photos []string, err error) {
	dateLocal = strings.TrimSpace(dateLocal)
	if _, perr := parseDateOnly(dateLocal); perr != nil {
		return false, nil, errors.New("打卡日期无效")
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return false, nil, err
	}
	defer tx.Rollback()

	var exists int
	if err := tx.QueryRowContext(ctx, `SELECT 1 FROM habits WHERE id=?`, habitID).Scan(&exists); errors.Is(err, sql.ErrNoRows) {
		return false, nil, ErrNotFound
	} else if err != nil {
		return false, nil, err
	}

	var count int
	if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM habit_logs WHERE habit_id=? AND date_local=?`, habitID, dateLocal).Scan(&count); err != nil {
		return false, nil, err
	}
	if count > 0 {
		pRows, err := tx.QueryContext(ctx, `SELECT DISTINCT photo_path FROM habit_logs WHERE habit_id=? AND date_local=? AND photo_path <> ''`, habitID, dateLocal)
		if err != nil {
			return false, nil, err
		}
		var candidatePhotos []string
		for pRows.Next() {
			var p string
			if err := pRows.Scan(&p); err == nil && p != "" {
				candidatePhotos = append(candidatePhotos, p)
			}
		}
		pRows.Close()

		if _, err := tx.ExecContext(ctx, `DELETE FROM habit_logs WHERE habit_id=? AND date_local=?`, habitID, dateLocal); err != nil {
			return false, nil, fmt.Errorf("store: toggle delete habit logs: %w", err)
		}
		for _, p := range candidatePhotos {
			var refs int
			_ = tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM habit_logs WHERE photo_path=?`, p).Scan(&refs)
			if refs == 0 {
				photos = append(photos, p)
			}
		}
		if err := tx.Commit(); err != nil {
			return false, nil, err
		}
		return false, photos, nil
	}

	var spID, kind string
	var step float64
	err = tx.QueryRowContext(ctx, `
		SELECT id, kind, step FROM habit_subprojects
		WHERE habit_id=? ORDER BY sort_order ASC, created_at ASC LIMIT 1`, habitID).
		Scan(&spID, &kind, &step)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil, errors.New("该习惯没有可用子项目")
	}
	if err != nil {
		return false, nil, err
	}
	val := step
	if val <= 0 {
		val = 1
	}
	dur := 0
	if SubprojectKind(kind) == SubprojectKindTimed {
		dur = int(math.Round(val * 60))
	}
	now := s.Now().UTC()
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO habit_logs (id, habit_id, subproject_id, date_local, value, duration_sec, note, photo_path, logged_at)
		VALUES (?, ?, ?, ?, ?, ?, '', '', ?)`,
		uuid.NewString(), habitID, spID, dateLocal, val, dur, timeStr(now),
	); err != nil {
		return false, nil, fmt.Errorf("store: toggle insert habit log: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return false, nil, err
	}
	return true, nil, nil
}

// CheckinHabit records one or more subproject entries in a single check-in.
func (s *Store) CheckinHabit(ctx context.Context, habitID, dateLocal, note, photoPath string, entries []HabitCheckinEntry) ([]HabitLog, error) {
	if len(entries) == 0 {
		return nil, errors.New("请至少选择一个子项目打卡")
	}
	dateLocal = strings.TrimSpace(dateLocal)
	if _, err := parseDateOnly(dateLocal); err != nil {
		return nil, errors.New("打卡日期无效")
	}

	// Verify habit and subprojects exist.
	var exists int
	if err := s.db.QueryRowContext(ctx, `SELECT 1 FROM habits WHERE id=?`, habitID).Scan(&exists); errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	} else if err != nil {
		return nil, err
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	now := s.Now().UTC()
	note = strings.TrimSpace(note)
	photoPath = strings.TrimSpace(photoPath)
	logs := make([]HabitLog, 0, len(entries))

	for i, e := range entries {
		var spHabitID string
		err := tx.QueryRowContext(ctx, `SELECT habit_id FROM habit_subprojects WHERE id=?`, e.SubprojectID).Scan(&spHabitID)
		if errors.Is(err, sql.ErrNoRows) || spHabitID != habitID {
			return nil, errors.New("子项目不存在")
		}
		if err != nil {
			return nil, err
		}
		val := e.Value
		if val <= 0 && e.DurationSec > 0 {
			val = round2(float64(e.DurationSec) / 60.0)
			if val < 0.1 {
				val = 0.1
			}
		}
		if val <= 0 {
			return nil, errors.New("打卡数值必须大于 0")
		}
		logItem := HabitLog{
			ID:           uuid.NewString(),
			HabitID:      habitID,
			SubprojectID: e.SubprojectID,
			DateLocal:    dateLocal,
			Value:        round2(val),
			DurationSec:  e.DurationSec,
			Note:         note,
			PhotoPath:    photoPath,
			LoggedAt:     now.Add(time.Duration(i) * time.Millisecond),
		}
		_, err = tx.ExecContext(ctx, `
			INSERT INTO habit_logs (id, habit_id, subproject_id, date_local, value, duration_sec, note, photo_path, logged_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			logItem.ID, logItem.HabitID, logItem.SubprojectID, logItem.DateLocal,
			logItem.Value, logItem.DurationSec, logItem.Note, logItem.PhotoPath, timeStr(logItem.LoggedAt),
		)
		if err != nil {
			return nil, fmt.Errorf("store: insert habit log: %w", err)
		}
		logs = append(logs, logItem)
	}

	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return logs, nil
}

// ListActiveHabitTimers returns all currently running subproject timers.
func (s *Store) ListActiveHabitTimers(ctx context.Context) ([]HabitTimer, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT t.subproject_id, t.habit_id, h.name, sp.name, sp.color, t.started_at
		FROM habit_timers t
		JOIN habits h ON h.id = t.habit_id
		JOIN habit_subprojects sp ON sp.id = t.subproject_id
		ORDER BY t.started_at ASC`)
	if err != nil {
		return nil, fmt.Errorf("store: list timers: %w", err)
	}
	defer rows.Close()
	out := make([]HabitTimer, 0)
	for rows.Next() {
		var tm HabitTimer
		var started string
		if err := rows.Scan(&tm.SubprojectID, &tm.HabitID, &tm.HabitName, &tm.SubprojectName, &tm.SubprojectCol, &started); err != nil {
			return nil, err
		}
		if t := parseTime(started); t != nil {
			tm.StartedAt = *t
		}
		out = append(out, tm)
	}
	return out, rows.Err()
}

// StartHabitTimer starts (or keeps) a live positive timer on a subproject.
func (s *Store) StartHabitTimer(ctx context.Context, habitID, subprojectID string) (HabitTimer, error) {
	var spHabitID, hName, spName, spCol string
	err := s.db.QueryRowContext(ctx, `
		SELECT sp.habit_id, h.name, sp.name, sp.color
		FROM habit_subprojects sp
		JOIN habits h ON h.id = sp.habit_id
		WHERE sp.id = ?`, subprojectID).Scan(&spHabitID, &hName, &spName, &spCol)
	if errors.Is(err, sql.ErrNoRows) || spHabitID != habitID {
		return HabitTimer{}, ErrNotFound
	}
	if err != nil {
		return HabitTimer{}, err
	}
	now := s.Now().UTC()
	_, err = s.db.ExecContext(ctx, `
		INSERT INTO habit_timers (subproject_id, habit_id, started_at)
		VALUES (?, ?, ?)
		ON CONFLICT(subproject_id) DO NOTHING`,
		subprojectID, habitID, timeStr(now),
	)
	if err != nil {
		return HabitTimer{}, err
	}
	var started string
	_ = s.db.QueryRowContext(ctx, `SELECT started_at FROM habit_timers WHERE subproject_id=?`, subprojectID).Scan(&started)
	st := now
	if parsed := parseTime(started); parsed != nil {
		st = *parsed
	}
	return HabitTimer{
		SubprojectID:   subprojectID,
		HabitID:        habitID,
		HabitName:      hName,
		SubprojectName: spName,
		SubprojectCol:  spCol,
		StartedAt:      st,
	}, nil
}

// StopHabitTimer stops a running timer and optionally logs the elapsed minutes immediately.
func (s *Store) StopHabitTimer(ctx context.Context, habitID, subprojectID, dateLocal, note, photoPath string, commit bool) (int, *HabitLog, error) {
	var started string
	err := s.db.QueryRowContext(ctx,
		`SELECT started_at FROM habit_timers WHERE subproject_id=? AND habit_id=?`,
		subprojectID, habitID,
	).Scan(&started)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, nil, ErrNotFound
	}
	if err != nil {
		return 0, nil, err
	}
	_, _ = s.db.ExecContext(ctx, `DELETE FROM habit_timers WHERE subproject_id=?`, subprojectID)

	st := parseTime(started)
	elapsedSec := 60
	if st != nil {
		sec := int(s.Now().UTC().Sub(*st).Seconds())
		if sec < 1 {
			sec = 1
		}
		elapsedSec = sec
	}
	if !commit {
		return elapsedSec, nil, nil
	}
	mins := round2(float64(elapsedSec) / 60.0)
	if mins < 0.1 {
		mins = 0.1
	}
	logs, err := s.CheckinHabit(ctx, habitID, dateLocal, note, photoPath, []HabitCheckinEntry{{
		SubprojectID: subprojectID,
		Value:        mins,
		DurationSec:  elapsedSec,
	}})
	if err != nil {
		return elapsedSec, nil, err
	}
	return elapsedSec, &logs[0], nil
}

// ListHabitTimeline returns chronological check-in logs filtered optionally by year and habitID.
func (s *Store) ListHabitTimeline(ctx context.Context, year int, habitID string, limit int) ([]HabitLog, error) {
	if limit <= 0 || limit > 500 {
		limit = 200
	}
	var args []any
	var conds []string
	if year > 0 {
		conds = append(conds, `l.date_local >= ? AND l.date_local <= ?`)
		args = append(args, fmt.Sprintf("%04d-01-01", year), fmt.Sprintf("%04d-12-31", year))
	}
	if habitID != "" {
		conds = append(conds, `l.habit_id = ?`)
		args = append(args, habitID)
	}
	where := ""
	if len(conds) > 0 {
		where = "WHERE " + strings.Join(conds, " AND ")
	}
	args = append(args, limit)
	rows, err := s.db.QueryContext(ctx, fmt.Sprintf(`
		SELECT l.id, l.habit_id, h.name, h.icon, h.color,
		       l.subproject_id, sp.name, sp.unit, sp.kind, sp.color,
		       l.date_local, l.value, l.duration_sec, l.note, l.photo_path, l.logged_at
		FROM habit_logs l
		JOIN habits h ON h.id = l.habit_id
		JOIN habit_subprojects sp ON sp.id = l.subproject_id
		%s
		ORDER BY l.logged_at DESC
		LIMIT ?`, where), args...)
	if err != nil {
		return nil, fmt.Errorf("store: list habit timeline: %w", err)
	}
	defer rows.Close()
	out := make([]HabitLog, 0)
	for rows.Next() {
		var item HabitLog
		var logged string
		if err := rows.Scan(
			&item.ID, &item.HabitID, &item.HabitName, &item.HabitIcon, &item.HabitColor,
			&item.SubprojectID, &item.SubprojectName, &item.SubprojectUnit, &item.SubprojectKind, &item.SubprojectCol,
			&item.DateLocal, &item.Value, &item.DurationSec, &item.Note, &item.PhotoPath, &logged,
		); err != nil {
			return nil, fmt.Errorf("store: scan timeline: %w", err)
		}
		if t := parseTime(logged); t != nil {
			item.LoggedAt = *t
		}
		if item.PhotoPath != "" {
			item.PhotoURL = "/api/v2/media/" + item.PhotoPath
		}
		out = append(out, item)
	}
	return out, rows.Err()
}

// DeleteHabitLog deletes one log and returns its photo_path if no other log references it.
func (s *Store) DeleteHabitLog(ctx context.Context, logID string) (string, error) {
	var photo string
	err := s.db.QueryRowContext(ctx, `SELECT photo_path FROM habit_logs WHERE id=?`, logID).Scan(&photo)
	if errors.Is(err, sql.ErrNoRows) {
		return "", ErrNotFound
	}
	if err != nil {
		return "", err
	}
	if _, err := s.db.ExecContext(ctx, `DELETE FROM habit_logs WHERE id=?`, logID); err != nil {
		return "", err
	}
	if photo != "" {
		var refs int
		_ = s.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM habit_logs WHERE photo_path=?`, photo).Scan(&refs)
		if refs == 0 {
			return photo, nil
		}
	}
	return "", nil
}

// HabitStats builds the period statistics, subproject shares/series, and annual multi-color heatmap.
func (s *Store) HabitStats(ctx context.Context, habitID, rangeKind, anchor, todayKey string, year int) (HabitStatsPayload, error) {
	allHabits, err := s.ListHabits(ctx, todayKey, true)
	if err != nil {
		return HabitStatsPayload{}, err
	}
	var habit Habit
	found := false
	for _, h := range allHabits {
		if h.ID == habitID {
			habit = h
			found = true
			break
		}
	}
	if !found {
		return HabitStatsPayload{}, ErrNotFound
	}

	anchorDate, err := parseDateOnly(anchor)
	if err != nil {
		anchorDate, _ = parseDateOnly(todayKey)
		anchor = todayKey
	}
	if year <= 0 {
		year = anchorDate.Year()
	}

	var startDate, endDate string
	switch rangeKind {
	case "day":
		startDate, endDate = anchor, anchor
	case "week":
		startDate, endDate = weekBoundsMonday(anchorDate)
	case "year":
		startDate = fmt.Sprintf("%04d-01-01", anchorDate.Year())
		endDate = fmt.Sprintf("%04d-12-31", anchorDate.Year())
	case "all":
		startDate, endDate = "0001-01-01", "9999-12-31"
	default:
		rangeKind = "month"
		first := time.Date(anchorDate.Year(), anchorDate.Month(), 1, 0, 0, 0, 0, time.UTC)
		last := first.AddDate(0, 1, -1)
		startDate = first.Format("2006-01-02")
		endDate = last.Format("2006-01-02")
	}

	// Build subproject stat map.
	stats := make([]HabitSubprojectStat, len(habit.Subprojects))
	spIdx := make(map[string]int, len(habit.Subprojects))
	spColors := make(map[string]string, len(habit.Subprojects))
	spDays := make([]map[string]struct{}, len(habit.Subprojects))
	spSeries := make([]map[string]float64, len(habit.Subprojects))
	for i, sp := range habit.Subprojects {
		stats[i] = HabitSubprojectStat{
			ID:    sp.ID,
			Name:  sp.Name,
			Kind:  sp.Kind,
			Unit:  sp.Unit,
			Color: sp.Color,
		}
		spIdx[sp.ID] = i
		spColors[sp.ID] = sp.Color
		spDays[i] = make(map[string]struct{})
		spSeries[i] = make(map[string]float64)
	}

	rows, err := s.db.QueryContext(ctx, `
		SELECT subproject_id, date_local, value
		FROM habit_logs
		WHERE habit_id = ?
		ORDER BY date_local ASC, logged_at ASC`, habitID)
	if err != nil {
		return HabitStatsPayload{}, fmt.Errorf("store: habit stats query: %w", err)
	}
	defer rows.Close()

	heatmap := make(map[string][]string)
	yearStart := fmt.Sprintf("%04d-01-01", year)
	yearEnd := fmt.Sprintf("%04d-12-31", year)

	// Current week around todayKey for header strip.
	todayDate, _ := parseDateOnly(todayKey)
	wkStart, wkEnd := weekBoundsMonday(todayDate)
	wkColors := make(map[string][]string)

	totalDaysSet := make(map[string]struct{})
	totalLogs := 0
	var totalValue float64

	for rows.Next() {
		var sID, d string
		var val float64
		if err := rows.Scan(&sID, &d, &val); err != nil {
			return HabitStatsPayload{}, err
		}
		col := spColors[sID]
		if col == "" {
			col = habit.Color
		}
		if d >= yearStart && d <= yearEnd {
			cur := heatmap[d]
			exists := false
			for _, c := range cur {
				if c == col {
					exists = true
					break
				}
			}
			if !exists {
				heatmap[d] = append(cur, col)
			}
		}
		if d >= wkStart && d <= wkEnd {
			cur := wkColors[d]
			exists := false
			for _, c := range cur {
				if c == col {
					exists = true
					break
				}
			}
			if !exists {
				wkColors[d] = append(cur, col)
			}
		}
		if d < startDate || d > endDate {
			continue
		}
		totalLogs++
		totalValue += val
		totalDaysSet[d] = struct{}{}
		if idx, ok := spIdx[sID]; ok {
			st := &stats[idx]
			st.Count++
			st.Total = round2(st.Total + val)
			if st.Count == 1 || val > st.MaxValue {
				st.MaxValue = round2(val)
			}
			if st.Count == 1 || val < st.MinValue {
				st.MinValue = round2(val)
			}
			spDays[idx][d] = struct{}{}
			spSeries[idx][d] = round2(spSeries[idx][d] + val)
		}
	}
	if err := rows.Err(); err != nil {
		return HabitStatsPayload{}, err
	}

	for i := range stats {
		stats[i].Days = len(spDays[i])
		if stats[i].Count > 0 {
			stats[i].AvgPerLog = round2(stats[i].Total / float64(stats[i].Count))
		}
		if totalLogs > 0 {
			stats[i].ShareCount = round2(float64(stats[i].Count) * 100 / float64(totalLogs))
		}
		if totalValue > 0 {
			stats[i].ShareValue = round2(stats[i].Total * 100 / totalValue)
		}
		pts := make([]HabitStatsSeriesPoint, 0, len(spSeries[i]))
		for d, v := range spSeries[i] {
			pts = append(pts, HabitStatsSeriesPoint{Date: d, Value: v})
		}
		sort.Slice(pts, func(a, b int) bool { return pts[a].Date < pts[b].Date })
		stats[i].Series = pts
	}

	// Calculate average interval (days between check-in days).
	avgInterval := 0.0
	if len(totalDaysSet) > 0 {
		sD, err1 := parseDateOnly(startDate)
		eD, err2 := parseDateOnly(endDate)
		if rangeKind == "all" {
			// Span from earliest to latest logged day.
			var dates []string
			for d := range totalDaysSet {
				dates = append(dates, d)
			}
			sort.Strings(dates)
			sD, err1 = parseDateOnly(dates[0])
			eD, err2 = parseDateOnly(dates[len(dates)-1])
		}
		if err1 == nil && err2 == nil {
			spanDays := int(eD.Sub(sD).Hours()/24) + 1
			if spanDays < 1 {
				spanDays = 1
			}
			avgInterval = round2(float64(spanDays) / float64(len(totalDaysSet)))
		}
	}

	// Build 7-day week strip.
	wkStartDate, _ := parseDateOnly(wkStart)
	weekDates := make([]HabitDayDot, 7)
	for i := 0; i < 7; i++ {
		d := wkStartDate.AddDate(0, 0, i).Format("2006-01-02")
		cols := wkColors[d]
		if cols == nil {
			cols = []string{}
		}
		weekDates[i] = HabitDayDot{Date: d, Colors: cols}
	}

	return HabitStatsPayload{
		Habit:       habit,
		Range:       rangeKind,
		Anchor:      anchor,
		StartDate:   startDate,
		EndDate:     endDate,
		Year:        year,
		Days:        len(totalDaysSet),
		Logs:        totalLogs,
		AvgInterval: avgInterval,
		Subprojects: stats,
		Heatmap:     heatmap,
		WeekDates:   weekDates,
	}, nil
}

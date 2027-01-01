package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/google/uuid"
)

// DayKind distinguishes countdowns, countups, and timeless bucket-list wishes.
type DayKind string

const (
	DayKindCountdown DayKind = "countdown"
	DayKindCountup   DayKind = "countup"
	DayKindBucket    DayKind = "bucket"
)

// DayRepeat is the recurrence cadence for countdowns.
type DayRepeat string

const (
	DayRepeatNone    DayRepeat = "none"
	DayRepeatWeekly  DayRepeat = "weekly"
	DayRepeatMonthly DayRepeat = "monthly"
	DayRepeatYearly  DayRepeat = "yearly"
)

// DayEvent is a persisted countdown, countup, or bucket-list item.
type DayEvent struct {
	ID               string     `json:"id"`
	Title            string     `json:"title"`
	Kind             DayKind    `json:"kind"`
	TargetDate       string     `json:"target_date"`
	RepeatRule       DayRepeat  `json:"repeat_rule"`
	Icon             string     `json:"icon"`
	Color            string     `json:"color"`
	Pinned           bool       `json:"pinned"`
	RemindDaysBefore int        `json:"remind_days_before"`
	ReminderSentFor  string     `json:"reminder_sent_for,omitempty"`
	Done             bool       `json:"done"`
	DoneAt           *time.Time `json:"done_at,omitempty"`
	Notes            string     `json:"notes"`
	SortOrder        int        `json:"sort_order"`
	CreatedAt        time.Time  `json:"created_at"`
	UpdatedAt        time.Time  `json:"updated_at"`

	// Computed fields populated relative to todayKey when listing.
	NextDate         string `json:"next_date,omitempty"`
	DaysDelta        int    `json:"days_delta"`
	HistoryCount     int    `json:"history_count,omitempty"`
	BestDays         int    `json:"best_days,omitempty"`
	LastDurationDays int    `json:"last_duration_days,omitempty"`
	LastLoggedDate   string `json:"last_logged_date,omitempty"`
}

// DayEventLog kinds distinguish countup reset archives from recurring countdown cycles.
const (
	DayEventLogReset = "reset"
	DayEventLogCycle = "cycle"
)

// DayEventLog records a historical countup reset or completed recurring countdown cycle.
type DayEventLog struct {
	ID           string    `json:"id"`
	EventID      string    `json:"event_id"`
	Kind         string    `json:"kind"` // "reset" | "cycle"
	StartedDate  string    `json:"started_date,omitempty"`
	EndedDate    string    `json:"ended_date"`
	DurationDays int       `json:"duration_days"`
	Note         string    `json:"note,omitempty"`
	CreatedAt    time.Time `json:"created_at"`
}

type dayLogSummary struct {
	count    int
	maxDur   int
	lastDur  int
	lastDate string
}

const maxDayLogNoteRunes = 200

func normalizeDayLogNote(note string) string {
	note = strings.TrimSpace(note)
	runes := []rune(note)
	if len(runes) > maxDayLogNoteRunes {
		return string(runes[:maxDayLogNoteRunes])
	}
	return note
}

func parseStrictDateOnly(raw string) (time.Time, string, error) {
	s := strings.TrimSpace(raw)
	t, err := time.Parse("2006-01-02", s)
	if err != nil || t.Format("2006-01-02") != s {
		return time.Time{}, "", errors.New("日期格式无效，应为 YYYY-MM-DD")
	}
	return t, s, nil
}

func daysBetweenDates(start, end string) int {
	a, err1 := parseDateOnly(start)
	b, err2 := parseDateOnly(end)
	if err1 != nil || err2 != nil {
		return 0
	}
	return int(b.Sub(a).Hours() / 24)
}

func applyDayLogSummaryFields(e *DayEvent, sum dayLogSummary) {
	if sum.count <= 0 {
		return
	}
	e.HistoryCount = sum.count
	e.LastDurationDays = sum.lastDur
	e.LastLoggedDate = sum.lastDate
	if e.Kind == DayKindCountup {
		best := sum.maxDur
		if e.DaysDelta > best {
			best = e.DaysDelta
		}
		e.BestDays = best
	}
}

// DayEventPatch carries optional fields for updating a DayEvent.
type DayEventPatch struct {
	Title            *string
	Kind             *DayKind
	TargetDate       *string
	RepeatRule       *DayRepeat
	Icon             *string
	Color            *string
	Pinned           *bool
	RemindDaysBefore *int
	Done             *bool
	Notes            *string
	SortOrder        *int
}

func isValidDayKind(k DayKind) bool {
	return k == DayKindCountdown || k == DayKindCountup || k == DayKindBucket
}

func isValidDayRepeat(r DayRepeat) bool {
	return r == DayRepeatNone || r == DayRepeatWeekly || r == DayRepeatMonthly || r == DayRepeatYearly
}

func parseDateOnly(raw string) (time.Time, error) {
	return time.Parse("2006-01-02", strings.TrimSpace(raw))
}

func clampMonthDay(year int, month time.Month, day int) time.Time {
	firstNext := time.Date(year, month+1, 1, 0, 0, 0, 0, time.UTC)
	lastDay := firstNext.AddDate(0, 0, -1).Day()
	if day > lastDay {
		day = lastDay
	}
	return time.Date(year, month, day, 0, 0, 0, 0, time.UTC)
}

// ComputeDayProjection returns the effective date (handling weekly/monthly/yearly
// recurrence for countdowns) and signed day delta relative to todayKey:
//   - countdown: >= 0 means days remaining (0 = today); < 0 means past one-off countdown
//   - countup:   >= 0 means days elapsed since start; < 0 means start is still in the future
//   - bucket:    0 (unless target_date is set, in which case remaining days)
func ComputeDayProjection(e DayEvent, todayKey string) (nextDate string, delta int) {
	today, err := parseDateOnly(todayKey)
	if err != nil || e.TargetDate == "" {
		return e.TargetDate, 0
	}
	base, err := parseDateOnly(e.TargetDate)
	if err != nil {
		return e.TargetDate, 0
	}
	daysBetween := func(a, b time.Time) int {
		return int(b.Sub(a).Hours() / 24)
	}
	if e.Kind == DayKindCountup {
		return e.TargetDate, daysBetween(base, today)
	}
	if e.Kind == DayKindBucket {
		return e.TargetDate, daysBetween(today, base)
	}
	// Countdown: advance recurring occurrences until >= today.
	occ := base
	switch e.RepeatRule {
	case DayRepeatWeekly:
		if occ.Before(today) {
			diff := daysBetween(occ, today)
			weeks := (diff + 6) / 7
			occ = occ.AddDate(0, 0, weeks*7)
		}
	case DayRepeatMonthly:
		if occ.Before(today) {
			months := (today.Year()-base.Year())*12 + int(today.Month()-base.Month())
			occ = clampMonthDay(base.Year(), base.Month()+time.Month(months), base.Day())
			if occ.Before(today) {
				occ = clampMonthDay(base.Year(), base.Month()+time.Month(months+1), base.Day())
			}
		}
	case DayRepeatYearly:
		if occ.Before(today) {
			years := today.Year() - base.Year()
			occ = clampMonthDay(base.Year()+years, base.Month(), base.Day())
			if occ.Before(today) {
				occ = clampMonthDay(base.Year()+years+1, base.Month(), base.Day())
			}
		}
	}
	return occ.Format("2006-01-02"), daysBetween(today, occ)
}

type dayRowScanner interface {
	Scan(dest ...any) error
}

func scanDayEvent(s dayRowScanner) (DayEvent, error) {
	var e DayEvent
	var kind, repeat, created, updated string
	var doneAt sql.NullString
	var pinned, done int
	err := s.Scan(
		&e.ID, &e.Title, &kind, &e.TargetDate, &repeat, &e.Icon, &e.Color,
		&pinned, &e.RemindDaysBefore, &e.ReminderSentFor, &done, &doneAt,
		&e.Notes, &e.SortOrder, &created, &updated,
	)
	if err != nil {
		return DayEvent{}, err
	}
	e.Kind = DayKind(kind)
	e.RepeatRule = DayRepeat(repeat)
	e.Pinned = pinned != 0
	e.Done = done != 0
	if doneAt.Valid && doneAt.String != "" {
		e.DoneAt = parseTime(doneAt.String)
	}
	if t := parseTime(created); t != nil {
		e.CreatedAt = *t
	}
	if t := parseTime(updated); t != nil {
		e.UpdatedAt = *t
	}
	return e, nil
}

// ListDayEvents lists all days/bucket events with projections computed against todayKey.
func (s *Store) ListDayEvents(ctx context.Context, todayKey string) ([]DayEvent, error) {
	rows, err := s.readDB().QueryContext(ctx, `
		SELECT id, title, kind, target_date, repeat_rule, icon, color,
		       pinned, remind_days_before, reminder_sent_for, done, done_at,
		       notes, sort_order, created_at, updated_at
		FROM days_events
		ORDER BY pinned DESC, sort_order ASC, created_at DESC`)
	if err != nil {
		return nil, fmt.Errorf("store: list day events: %w", err)
	}
	defer rows.Close()

	out := make([]DayEvent, 0)
	for rows.Next() {
		e, err := scanDayEvent(rows)
		if err != nil {
			return nil, fmt.Errorf("store: scan day event: %w", err)
		}
		e.NextDate, e.DaysDelta = ComputeDayProjection(e, todayKey)
		out = append(out, e)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("store: list day events rows: %w", err)
	}
	if err := rows.Close(); err != nil {
		return nil, fmt.Errorf("store: close day events rows: %w", err)
	}
	if len(out) > 0 {
		sums, err := s.loadDayLogSummaries(ctx, "")
		if err != nil {
			return nil, err
		}
		for i := range out {
			if sum, ok := sums[out[i].ID]; ok {
				applyDayLogSummaryFields(&out[i], sum)
			}
		}
	}
	sort.SliceStable(out, func(i, j int) bool {
		a, b := out[i], out[j]
		if a.Kind != b.Kind {
			return a.Kind < b.Kind
		}
		if a.Kind == DayKindBucket {
			if a.Done != b.Done {
				return !a.Done
			}
			if a.Pinned != b.Pinned {
				return a.Pinned
			}
			return a.CreatedAt.After(b.CreatedAt)
		}
		if a.Kind == DayKindCountdown {
			aPast := a.DaysDelta < 0
			bPast := b.DaysDelta < 0
			if aPast != bPast {
				return !aPast
			}
			if !aPast {
				if a.DaysDelta != b.DaysDelta {
					return a.DaysDelta < b.DaysDelta
				}
			} else if a.DaysDelta != b.DaysDelta {
				return a.DaysDelta > b.DaysDelta
			}
			return a.Pinned && !b.Pinned
		}
		// Countup: pinned first, then largest elapsed days.
		if a.Pinned != b.Pinned {
			return a.Pinned
		}
		if a.DaysDelta != b.DaysDelta {
			return a.DaysDelta > b.DaysDelta
		}
		return a.CreatedAt.After(b.CreatedAt)
	})
	return out, nil
}

// GetDayEvent loads a single DayEvent by id.
func (s *Store) GetDayEvent(ctx context.Context, id, todayKey string) (DayEvent, error) {
	row := s.readDB().QueryRowContext(ctx, `
		SELECT id, title, kind, target_date, repeat_rule, icon, color,
		       pinned, remind_days_before, reminder_sent_for, done, done_at,
		       notes, sort_order, created_at, updated_at
		FROM days_events WHERE id = ?`, id)
	e, err := scanDayEvent(row)
	if errors.Is(err, sql.ErrNoRows) {
		return DayEvent{}, ErrNotFound
	}
	if err != nil {
		return DayEvent{}, fmt.Errorf("store: get day event: %w", err)
	}
	e.NextDate, e.DaysDelta = ComputeDayProjection(e, todayKey)
	return e, nil
}

// CreateDayEvent validates and inserts a new DayEvent.
func (s *Store) CreateDayEvent(ctx context.Context, in DayEvent, todayKey string) (DayEvent, error) {
	in.Title = strings.TrimSpace(in.Title)
	if in.Title == "" {
		return DayEvent{}, errors.New("标题不能为空")
	}
	if len([]rune(in.Title)) > 120 {
		return DayEvent{}, errors.New("标题不能超过 120 个字符")
	}
	if in.Kind == "" {
		in.Kind = DayKindCountdown
	}
	if !isValidDayKind(in.Kind) {
		return DayEvent{}, errors.New("类型无效")
	}
	if in.RepeatRule == "" {
		in.RepeatRule = DayRepeatNone
	}
	if !isValidDayRepeat(in.RepeatRule) {
		return DayEvent{}, errors.New("重复周期无效")
	}
	if in.Kind != DayKindCountdown {
		in.RepeatRule = DayRepeatNone
	}
	in.TargetDate = strings.TrimSpace(in.TargetDate)
	if in.Kind != DayKindBucket {
		if _, err := parseDateOnly(in.TargetDate); err != nil {
			return DayEvent{}, errors.New("请选择有效日期")
		}
	} else if in.TargetDate != "" {
		if _, err := parseDateOnly(in.TargetDate); err != nil {
			return DayEvent{}, errors.New("目标日期格式无效")
		}
	}
	if in.Icon == "" {
		if in.Kind == DayKindBucket {
			in.Icon = "sparkles"
		} else if in.Kind == DayKindCountup {
			in.Icon = "heart"
		} else {
			in.Icon = "calendar"
		}
	}
	if in.RemindDaysBefore < -1 || in.RemindDaysBefore > 365 {
		return DayEvent{}, errors.New("提醒提前天数无效")
	}
	if in.ID == "" {
		in.ID = uuid.NewString()
	}
	now := s.Now().UTC()
	in.CreatedAt = now
	in.UpdatedAt = now
	if in.Done && in.DoneAt == nil {
		t := now
		in.DoneAt = &t
	}

	_, err := s.db.ExecContext(ctx, `
		INSERT INTO days_events (
			id, title, kind, target_date, repeat_rule, icon, color,
			pinned, remind_days_before, reminder_sent_for, done, done_at,
			notes, sort_order, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?)`,
		in.ID, in.Title, string(in.Kind), in.TargetDate, string(in.RepeatRule),
		in.Icon, in.Color, boolInt(in.Pinned), in.RemindDaysBefore,
		boolInt(in.Done), nullTime(in.DoneAt), strings.TrimSpace(in.Notes),
		in.SortOrder, timeStr(in.CreatedAt), timeStr(in.UpdatedAt),
	)
	if err != nil {
		return DayEvent{}, fmt.Errorf("store: create day event: %w", err)
	}
	in.NextDate, in.DaysDelta = ComputeDayProjection(in, todayKey)
	return in, nil
}

// UpdateDayEvent patches an existing DayEvent.
func (s *Store) UpdateDayEvent(ctx context.Context, id string, patch DayEventPatch, todayKey string) (DayEvent, error) {
	cur, err := s.GetDayEvent(ctx, id, todayKey)
	if err != nil {
		return DayEvent{}, err
	}
	resetReminder := false
	if patch.Title != nil {
		t := strings.TrimSpace(*patch.Title)
		if t == "" {
			return DayEvent{}, errors.New("标题不能为空")
		}
		if len([]rune(t)) > 120 {
			return DayEvent{}, errors.New("标题不能超过 120 个字符")
		}
		cur.Title = t
	}
	if patch.Kind != nil {
		if !isValidDayKind(*patch.Kind) {
			return DayEvent{}, errors.New("类型无效")
		}
		cur.Kind = *patch.Kind
		if cur.Kind != DayKindCountdown {
			cur.RepeatRule = DayRepeatNone
		}
		resetReminder = true
	}
	if patch.TargetDate != nil {
		d := strings.TrimSpace(*patch.TargetDate)
		if d != "" {
			if _, err := parseDateOnly(d); err != nil {
				return DayEvent{}, errors.New("日期格式无效")
			}
		} else if cur.Kind != DayKindBucket {
			return DayEvent{}, errors.New("请选择有效日期")
		}
		if d != cur.TargetDate {
			cur.TargetDate = d
			resetReminder = true
		}
	}
	if patch.RepeatRule != nil {
		if !isValidDayRepeat(*patch.RepeatRule) {
			return DayEvent{}, errors.New("重复周期无效")
		}
		if cur.Kind == DayKindCountdown {
			cur.RepeatRule = *patch.RepeatRule
		} else {
			cur.RepeatRule = DayRepeatNone
		}
		resetReminder = true
	}
	if patch.Icon != nil {
		if v := strings.TrimSpace(*patch.Icon); v != "" {
			cur.Icon = v
		}
	}
	if patch.Color != nil {
		cur.Color = strings.TrimSpace(*patch.Color)
	}
	if patch.Pinned != nil {
		cur.Pinned = *patch.Pinned
	}
	if patch.RemindDaysBefore != nil {
		if *patch.RemindDaysBefore < -1 || *patch.RemindDaysBefore > 365 {
			return DayEvent{}, errors.New("提醒提前天数无效")
		}
		if *patch.RemindDaysBefore != cur.RemindDaysBefore {
			cur.RemindDaysBefore = *patch.RemindDaysBefore
			resetReminder = true
		}
	}
	if patch.Done != nil {
		cur.Done = *patch.Done
		if cur.Done {
			now := s.Now().UTC()
			cur.DoneAt = &now
		} else {
			cur.DoneAt = nil
		}
	}
	if patch.Notes != nil {
		cur.Notes = strings.TrimSpace(*patch.Notes)
	}
	if patch.SortOrder != nil {
		cur.SortOrder = *patch.SortOrder
	}
	if resetReminder {
		cur.ReminderSentFor = ""
	}
	cur.UpdatedAt = s.Now().UTC()

	_, err = s.db.ExecContext(ctx, `
		UPDATE days_events
		SET title=?, kind=?, target_date=?, repeat_rule=?, icon=?, color=?,
		    pinned=?, remind_days_before=?, reminder_sent_for=?, done=?, done_at=?,
		    notes=?, sort_order=?, updated_at=?
		WHERE id=?`,
		cur.Title, string(cur.Kind), cur.TargetDate, string(cur.RepeatRule),
		cur.Icon, cur.Color, boolInt(cur.Pinned), cur.RemindDaysBefore,
		cur.ReminderSentFor, boolInt(cur.Done), nullTime(cur.DoneAt),
		cur.Notes, cur.SortOrder, timeStr(cur.UpdatedAt), cur.ID,
	)
	if err != nil {
		return DayEvent{}, fmt.Errorf("store: update day event: %w", err)
	}
	cur.NextDate, cur.DaysDelta = ComputeDayProjection(cur, todayKey)
	return cur, nil
}

// DeleteDayEvent permanently removes a DayEvent and its history logs.
func (s *Store) DeleteDayEvent(ctx context.Context, id string) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("store: begin delete day event: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	res, err := tx.ExecContext(ctx, `DELETE FROM days_events WHERE id = ?`, id)
	if err != nil {
		return fmt.Errorf("store: delete day event: %w", err)
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM days_event_logs WHERE event_id = ?`, id); err != nil {
		return fmt.Errorf("store: delete day event logs: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("store: commit delete day event: %w", err)
	}
	s.BumpRev()
	return nil
}

func (s *Store) loadDayLogSummaries(ctx context.Context, eventID string) (map[string]dayLogSummary, error) {
	where := ""
	var args []any
	if eventID != "" {
		where = "WHERE event_id = ?"
		args = append(args, eventID)
	}
	query := fmt.Sprintf(`
		SELECT event_id, cnt, max_dur, last_dur, last_date
		FROM (
			SELECT event_id,
			       duration_days AS last_dur,
			       ended_date AS last_date,
			       COUNT(*) OVER (PARTITION BY event_id) AS cnt,
			       MAX(duration_days) OVER (PARTITION BY event_id) AS max_dur,
			       ROW_NUMBER() OVER (PARTITION BY event_id ORDER BY ended_date DESC, created_at DESC) AS rn
			FROM days_event_logs
			%s
		)
		WHERE rn = 1`, where)
	rows, err := s.readDB().QueryContext(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("store: load day log summaries: %w", err)
	}
	defer rows.Close()

	out := make(map[string]dayLogSummary)
	for rows.Next() {
		var id string
		var sum dayLogSummary
		if err := rows.Scan(&id, &sum.count, &sum.maxDur, &sum.lastDur, &sum.lastDate); err != nil {
			return nil, fmt.Errorf("store: scan day log summary: %w", err)
		}
		out[id] = sum
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("store: day log summary rows: %w", err)
	}
	return out, nil
}

func scanDayEventLog(s dayRowScanner) (DayEventLog, error) {
	var l DayEventLog
	var createdRaw string
	if err := s.Scan(&l.ID, &l.EventID, &l.Kind, &l.StartedDate, &l.EndedDate, &l.DurationDays, &l.Note, &createdRaw); err != nil {
		return DayEventLog{}, err
	}
	if t := parseTime(createdRaw); t != nil {
		l.CreatedAt = *t
	}
	return l, nil
}

// ListDayEventLogs lists archived reset/cycle logs for a single DayEvent.
// Returns sql.ErrNoRows if the parent event does not exist.
func (s *Store) ListDayEventLogs(ctx context.Context, eventID string) ([]DayEventLog, error) {
	eventID = strings.TrimSpace(eventID)
	if eventID == "" {
		return nil, sql.ErrNoRows
	}
	var exists int
	if err := s.readDB().QueryRowContext(ctx, `SELECT 1 FROM days_events WHERE id = ?`, eventID).Scan(&exists); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, sql.ErrNoRows
		}
		return nil, fmt.Errorf("store: check day event: %w", err)
	}
	rows, err := s.readDB().QueryContext(ctx, `
		SELECT id, event_id, kind, started_date, ended_date, duration_days, note, created_at
		FROM days_event_logs
		WHERE event_id = ?
		ORDER BY ended_date DESC, created_at DESC`, eventID)
	if err != nil {
		return nil, fmt.Errorf("store: list day event logs: %w", err)
	}
	defer rows.Close()

	out := make([]DayEventLog, 0)
	for rows.Next() {
		l, err := scanDayEventLog(rows)
		if err != nil {
			return nil, fmt.Errorf("store: scan day event log: %w", err)
		}
		out = append(out, l)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("store: list day event logs rows: %w", err)
	}
	return out, nil
}

// ListAllDayEventLogs returns all day event logs for account export.
func (s *Store) ListAllDayEventLogs(ctx context.Context, limit int) ([]DayEventLog, error) {
	if limit <= 0 {
		limit = 10000
	}
	rows, err := s.readDB().QueryContext(ctx, `
		SELECT id, event_id, kind, started_date, ended_date, duration_days, note, created_at
		FROM days_event_logs
		ORDER BY ended_date DESC, created_at DESC
		LIMIT ?`, limit)
	if err != nil {
		return nil, fmt.Errorf("store: list all day event logs: %w", err)
	}
	defer rows.Close()

	out := make([]DayEventLog, 0)
	for rows.Next() {
		l, err := scanDayEventLog(rows)
		if err != nil {
			return nil, fmt.Errorf("store: scan day event log: %w", err)
		}
		out = append(out, l)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("store: list all day event logs rows: %w", err)
	}
	return out, nil
}

// ResetCountupEvent archives the elapsed streak of a countup event and restarts it from resetDate.
func (s *Store) ResetCountupEvent(ctx context.Context, eventID, resetDate, note, todayKey string) (DayEvent, DayEventLog, error) {
	eventID = strings.TrimSpace(eventID)
	if eventID == "" {
		return DayEvent{}, DayEventLog{}, ErrNotFound
	}
	if strings.TrimSpace(resetDate) == "" {
		resetDate = todayKey
	}
	_, normalizedDate, err := parseStrictDateOnly(resetDate)
	if err != nil {
		return DayEvent{}, DayEventLog{}, err
	}
	note = normalizeDayLogNote(note)
	now := s.Now().UTC()

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return DayEvent{}, DayEventLog{}, fmt.Errorf("store: begin reset countup: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	row := tx.QueryRowContext(ctx, `
		SELECT id, title, kind, target_date, repeat_rule, icon, color,
		       pinned, remind_days_before, reminder_sent_for, done, done_at,
		       notes, sort_order, created_at, updated_at
		FROM days_events WHERE id = ?`, eventID)
	cur, err := scanDayEvent(row)
	if errors.Is(err, sql.ErrNoRows) {
		return DayEvent{}, DayEventLog{}, ErrNotFound
	}
	if err != nil {
		return DayEvent{}, DayEventLog{}, fmt.Errorf("store: load countup for reset: %w", err)
	}
	if cur.Kind != DayKindCountup {
		return DayEvent{}, DayEventLog{}, errors.New("仅正数日事件支持重新开始")
	}

	duration := daysBetweenDates(cur.TargetDate, normalizedDate)
	if duration < 0 {
		duration = 0
	}
	logEntry := DayEventLog{
		ID:           uuid.NewString(),
		EventID:      cur.ID,
		Kind:         DayEventLogReset,
		StartedDate:  cur.TargetDate,
		EndedDate:    normalizedDate,
		DurationDays: duration,
		Note:         note,
		CreatedAt:    now,
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO days_event_logs (id, event_id, kind, started_date, ended_date, duration_days, note, created_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
		logEntry.ID, logEntry.EventID, logEntry.Kind, logEntry.StartedDate,
		logEntry.EndedDate, logEntry.DurationDays, logEntry.Note, timeStr(logEntry.CreatedAt),
	); err != nil {
		return DayEvent{}, DayEventLog{}, fmt.Errorf("store: insert countup reset log: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE days_events SET target_date = ?, updated_at = ? WHERE id = ?`,
		normalizedDate, timeStr(now), cur.ID,
	); err != nil {
		return DayEvent{}, DayEventLog{}, fmt.Errorf("store: update countup start date: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return DayEvent{}, DayEventLog{}, fmt.Errorf("store: commit reset countup: %w", err)
	}
	s.BumpRev()

	cur.TargetDate = normalizedDate
	cur.UpdatedAt = now
	cur.NextDate, cur.DaysDelta = ComputeDayProjection(cur, todayKey)
	if sums, err := s.loadDayLogSummaries(ctx, cur.ID); err == nil {
		if sum, ok := sums[cur.ID]; ok {
			applyDayLogSummaryFields(&cur, sum)
		}
	}
	return cur, logEntry, nil
}

// CompleteRecurringDayEvent archives the completed round of a recurring countdown and advances target_date by one cycle.
func (s *Store) CompleteRecurringDayEvent(ctx context.Context, eventID, completedDate, note, todayKey string) (DayEvent, DayEventLog, error) {
	eventID = strings.TrimSpace(eventID)
	if eventID == "" {
		return DayEvent{}, DayEventLog{}, ErrNotFound
	}
	if strings.TrimSpace(completedDate) == "" {
		completedDate = todayKey
	}
	compTime, normalizedDate, err := parseStrictDateOnly(completedDate)
	if err != nil {
		return DayEvent{}, DayEventLog{}, err
	}
	note = normalizeDayLogNote(note)
	now := s.Now().UTC()

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return DayEvent{}, DayEventLog{}, fmt.Errorf("store: begin complete day event: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	row := tx.QueryRowContext(ctx, `
		SELECT id, title, kind, target_date, repeat_rule, icon, color,
		       pinned, remind_days_before, reminder_sent_for, done, done_at,
		       notes, sort_order, created_at, updated_at
		FROM days_events WHERE id = ?`, eventID)
	cur, err := scanDayEvent(row)
	if errors.Is(err, sql.ErrNoRows) {
		return DayEvent{}, DayEventLog{}, ErrNotFound
	}
	if err != nil {
		return DayEvent{}, DayEventLog{}, fmt.Errorf("store: load recurring day event: %w", err)
	}
	if cur.Kind != DayKindCountdown || cur.RepeatRule == DayRepeatNone {
		return DayEvent{}, DayEventLog{}, errors.New("仅重复型倒计时支持完成本轮")
	}

	var nextTarget string
	switch cur.RepeatRule {
	case DayRepeatWeekly:
		nextTarget = compTime.AddDate(0, 0, 7).Format("2006-01-02")
	case DayRepeatMonthly:
		nextTarget = clampMonthDay(compTime.Year(), compTime.Month()+1, compTime.Day()).Format("2006-01-02")
	case DayRepeatYearly:
		nextTarget = clampMonthDay(compTime.Year()+1, compTime.Month(), compTime.Day()).Format("2006-01-02")
	default:
		return DayEvent{}, DayEventLog{}, errors.New("仅重复型倒计时支持完成本轮")
	}

	startedDate, _ := ComputeDayProjection(cur, normalizedDate)
	if startedDate == "" {
		startedDate = cur.TargetDate
	}

	duration := 0
	var lastEnded string
	err = tx.QueryRowContext(ctx, `
		SELECT ended_date FROM days_event_logs
		WHERE event_id = ? AND kind = ?
		ORDER BY ended_date DESC, created_at DESC LIMIT 1`,
		cur.ID, DayEventLogCycle,
	).Scan(&lastEnded)
	if err == nil && lastEnded != "" {
		if d := daysBetweenDates(lastEnded, normalizedDate); d > 0 {
			duration = d
		}
	} else if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return DayEvent{}, DayEventLog{}, fmt.Errorf("store: load last cycle log: %w", err)
	}

	logEntry := DayEventLog{
		ID:           uuid.NewString(),
		EventID:      cur.ID,
		Kind:         DayEventLogCycle,
		StartedDate:  startedDate,
		EndedDate:    normalizedDate,
		DurationDays: duration,
		Note:         note,
		CreatedAt:    now,
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO days_event_logs (id, event_id, kind, started_date, ended_date, duration_days, note, created_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
		logEntry.ID, logEntry.EventID, logEntry.Kind, logEntry.StartedDate,
		logEntry.EndedDate, logEntry.DurationDays, logEntry.Note, timeStr(logEntry.CreatedAt),
	); err != nil {
		return DayEvent{}, DayEventLog{}, fmt.Errorf("store: insert day cycle log: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE days_events SET target_date = ?, reminder_sent_for = '', updated_at = ? WHERE id = ?`,
		nextTarget, timeStr(now), cur.ID,
	); err != nil {
		return DayEvent{}, DayEventLog{}, fmt.Errorf("store: advance recurring day target: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return DayEvent{}, DayEventLog{}, fmt.Errorf("store: commit complete day event: %w", err)
	}
	s.BumpRev()

	cur.TargetDate = nextTarget
	cur.ReminderSentFor = ""
	cur.UpdatedAt = now
	cur.NextDate, cur.DaysDelta = ComputeDayProjection(cur, todayKey)
	if sums, err := s.loadDayLogSummaries(ctx, cur.ID); err == nil {
		if sum, ok := sums[cur.ID]; ok {
			applyDayLogSummaryFields(&cur, sum)
		}
	}
	return cur, logEntry, nil
}

// DeleteDayEventLog deletes a single archived log belonging to eventID.
// Returns sql.ErrNoRows if no matching log exists.
func (s *Store) DeleteDayEventLog(ctx context.Context, eventID, logID string) error {
	eventID = strings.TrimSpace(eventID)
	logID = strings.TrimSpace(logID)
	if eventID == "" || logID == "" {
		return sql.ErrNoRows
	}
	res, err := s.db.ExecContext(ctx, `DELETE FROM days_event_logs WHERE id = ? AND event_id = ?`, logID, eventID)
	if err != nil {
		return fmt.Errorf("store: delete day event log: %w", err)
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	s.BumpRev()
	return nil
}

// DueDayReminders returns countdown events whose next occurrence falls within
// remind_days_before of todayKey and haven't been notified for that occurrence yet.
func (s *Store) DueDayReminders(ctx context.Context, todayKey string) ([]DayEvent, error) {
	all, err := s.ListDayEvents(ctx, todayKey)
	if err != nil {
		return nil, err
	}
	var due []DayEvent
	for _, e := range all {
		if e.Kind != DayKindCountdown || e.Done || e.RemindDaysBefore < 0 || e.NextDate == "" {
			continue
		}
		if e.DaysDelta < 0 || e.DaysDelta > e.RemindDaysBefore {
			continue
		}
		sentKey := e.NextDate + ":" + todayKey
		if e.ReminderSentFor == sentKey || e.ReminderSentFor == e.NextDate {
			continue
		}
		due = append(due, e)
	}
	return due, nil
}

// MarkDayReminderSent marks a countdown occurrence as notified.
func (s *Store) MarkDayReminderSent(ctx context.Context, id, occurrenceDate string) error {
	_, err := s.db.ExecContext(ctx,
		`UPDATE days_events SET reminder_sent_for=? WHERE id=?`,
		occurrenceDate, id,
	)
	return err
}

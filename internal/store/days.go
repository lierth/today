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
	NextDate  string `json:"next_date,omitempty"`
	DaysDelta int    `json:"days_delta"`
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

// DeleteDayEvent permanently removes a DayEvent.
func (s *Store) DeleteDayEvent(ctx context.Context, id string) error {
	res, err := s.db.ExecContext(ctx, `DELETE FROM days_events WHERE id = ?`, id)
	if err != nil {
		return fmt.Errorf("store: delete day event: %w", err)
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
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

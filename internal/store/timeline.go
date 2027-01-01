package store

import (
	"context"
	"database/sql"
	"fmt"
	"sort"
	"strconv"
	"time"
)

const timelineMaxItemsPerDay = 6

// TimelineTaskItem is a compact task representation embedded inside a timeline day card.
type TimelineTaskItem struct {
	ID      string `json:"id"`
	Title   string `json:"title"`
	Done    bool   `json:"done"`
	DueTime string `json:"due_time,omitempty"`
	Pinned  bool   `json:"pinned,omitempty"`
}

// TimelineTaskDay aggregates scheduled tasks and completed items for one local calendar date.
type TimelineTaskDay struct {
	Date      string             `json:"date"`
	DoneCount int                `json:"done_count"`
	OpenCount int                `json:"open_count"`
	TopTitle  string             `json:"top_title"`
	Items     []TimelineTaskItem `json:"items"`
}

type timelineEntry struct {
	item      TimelineTaskItem
	priority  int
	createdAt time.Time
}

// ListTimelineTaskDays aggregates non-deleted, non-cancelled items belonging to [from, to]
// in loc. Completed items use date_local when present, falling back to updated_at/created_at
// converted to loc (items has no separate done_at column). Open items require a non-empty
// date_local so undated inbox entries stay off the timeline.
func (s *Store) ListTimelineTaskDays(ctx context.Context, from, to string, loc *time.Location) ([]TimelineTaskDay, error) {
	if loc == nil {
		loc = time.UTC
	}
	rows, err := s.readDB().QueryContext(ctx, `
		SELECT id, title, status, date_local, all_day, starts_at, due_at,
		       pinned, priority, created_at, updated_at
		FROM items
		WHERE deleted_at IS NULL
		  AND status != ?
		  AND ((date_local >= ? AND date_local <= ?) OR (status = ? AND date_local = ''))`,
		StatusCancelled, from, to, StatusDone)
	if err != nil {
		return nil, fmt.Errorf("store: timeline task days: %w", err)
	}
	defer rows.Close()

	grouped := make(map[string][]timelineEntry)
	for rows.Next() {
		var (
			id, title, status, dateLocal string
			allDay, pinned, priority     int
			startsRaw, dueRaw            sql.NullString
			createdRaw, updatedRaw       string
		)
		if err := rows.Scan(
			&id, &title, &status, &dateLocal, &allDay, &startsRaw, &dueRaw,
			&pinned, &priority, &createdRaw, &updatedRaw,
		); err != nil {
			return nil, fmt.Errorf("store: timeline scan: %w", err)
		}

		done := status == StatusDone
		createdAt := parseTime(createdRaw)
		updatedAt := parseTime(updatedRaw)

		var day string
		if done {
			switch {
			case dateLocal != "":
				day = dateLocal
			case updatedAt != nil:
				day = updatedAt.In(loc).Format(DateLayout)
			case createdAt != nil:
				day = createdAt.In(loc).Format(DateLayout)
			default:
				continue
			}
		} else {
			if dateLocal == "" {
				continue
			}
			day = dateLocal
		}
		if day < from || day > to {
			continue
		}

		var dueTime string
		if dueAt := scanTime(dueRaw); dueAt != nil {
			dueTime = dueAt.In(loc).Format("15:04")
		} else if allDay == 0 {
			if startsAt := scanTime(startsRaw); startsAt != nil {
				dueTime = startsAt.In(loc).Format("15:04")
			}
		}

		var ct time.Time
		if createdAt != nil {
			ct = *createdAt
		}
		grouped[day] = append(grouped[day], timelineEntry{
			item: TimelineTaskItem{
				ID:      id,
				Title:   title,
				Done:    done,
				DueTime: dueTime,
				Pinned:  pinned != 0,
			},
			priority:  priority,
			createdAt: ct,
		})
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("store: timeline rows: %w", err)
	}

	out := make([]TimelineTaskDay, 0, len(grouped))
	for day, entries := range grouped {
		sort.Slice(entries, func(i, j int) bool {
			a, b := entries[i], entries[j]
			if a.item.Done != b.item.Done {
				return !a.item.Done
			}
			if a.item.Pinned != b.item.Pinned {
				return a.item.Pinned
			}
			aHasTime := a.item.DueTime != ""
			bHasTime := b.item.DueTime != ""
			if aHasTime != bHasTime {
				return aHasTime
			}
			if aHasTime && a.item.DueTime != b.item.DueTime {
				return a.item.DueTime < b.item.DueTime
			}
			if a.priority != b.priority {
				return a.priority > b.priority
			}
			if !a.createdAt.Equal(b.createdAt) {
				return a.createdAt.Before(b.createdAt)
			}
			return a.item.ID < b.item.ID
		})

		doneCount, openCount := 0, 0
		for _, e := range entries {
			if e.item.Done {
				doneCount++
			} else {
				openCount++
			}
		}
		limit := len(entries)
		if limit > timelineMaxItemsPerDay {
			limit = timelineMaxItemsPerDay
		}
		items := make([]TimelineTaskItem, limit)
		for i := 0; i < limit; i++ {
			items[i] = entries[i].item
		}
		out = append(out, TimelineTaskDay{
			Date:      day,
			DoneCount: doneCount,
			OpenCount: openCount,
			TopTitle:  entries[0].item.Title,
			Items:     items,
		})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Date < out[j].Date })
	return out, nil
}

// EarliestTimelineYear scans items, days_events, and subscriptions for the earliest
// valid year on record, clamped to [1970, todayYear-1].
func (s *Store) EarliestTimelineYear(ctx context.Context, todayYear int, loc *time.Location) (int, error) {
	if loc == nil {
		loc = time.UTC
	}
	const floorYear = 1970
	best := todayYear - 1
	if best < floorYear {
		best = floorYear
	}

	considerYear := func(y int) {
		if y > 0 && y < best {
			best = y
		}
	}
	considerDate := func(raw string) {
		if len(raw) < 4 {
			return
		}
		if y, err := strconv.Atoi(raw[:4]); err == nil {
			considerYear(y)
		}
	}
	considerTS := func(raw string) {
		if t := parseTime(raw); t != nil {
			considerYear(t.In(loc).Year())
		}
	}

	rdb := s.readDB()

	var minDate sql.NullString
	if err := rdb.QueryRowContext(ctx, `
		SELECT MIN(date_local) FROM items
		WHERE deleted_at IS NULL AND status != ? AND date_local GLOB '[0-9][0-9][0-9][0-9]-*'`,
		StatusCancelled).Scan(&minDate); err != nil {
		return 0, fmt.Errorf("store: timeline earliest item date: %w", err)
	}
	if minDate.Valid {
		considerDate(minDate.String)
	}

	undatedRows, err := rdb.QueryContext(ctx, `
		SELECT updated_at, created_at FROM items
		WHERE deleted_at IS NULL AND status = ? AND date_local = ''`, StatusDone)
	if err != nil {
		return 0, fmt.Errorf("store: timeline earliest undated done: %w", err)
	}
	for undatedRows.Next() {
		var u, c string
		if err := undatedRows.Scan(&u, &c); err != nil {
			_ = undatedRows.Close()
			return 0, fmt.Errorf("store: timeline scan undated done: %w", err)
		}
		if u != "" {
			considerTS(u)
		} else {
			considerTS(c)
		}
	}
	if err := undatedRows.Err(); err != nil {
		_ = undatedRows.Close()
		return 0, fmt.Errorf("store: timeline undated rows: %w", err)
	}
	_ = undatedRows.Close()

	minDate = sql.NullString{}
	if err := rdb.QueryRowContext(ctx, `
		SELECT MIN(target_date) FROM days_events
		WHERE target_date GLOB '[0-9][0-9][0-9][0-9]-*'`).Scan(&minDate); err != nil {
		return 0, fmt.Errorf("store: timeline earliest day event: %w", err)
	}
	if minDate.Valid {
		considerDate(minDate.String)
	}

	evDoneRows, err := rdb.QueryContext(ctx, `
		SELECT done_at FROM days_events
		WHERE done_at IS NOT NULL AND done_at != ''`)
	if err != nil {
		return 0, fmt.Errorf("store: timeline earliest day event done_at: %w", err)
	}
	for evDoneRows.Next() {
		var raw string
		if err := evDoneRows.Scan(&raw); err != nil {
			_ = evDoneRows.Close()
			return 0, fmt.Errorf("store: timeline scan day event done_at: %w", err)
		}
		considerTS(raw)
	}
	if err := evDoneRows.Err(); err != nil {
		_ = evDoneRows.Close()
		return 0, fmt.Errorf("store: timeline day event rows: %w", err)
	}
	_ = evDoneRows.Close()

	minDate = sql.NullString{}
	if err := rdb.QueryRowContext(ctx, `
		SELECT MIN(next_date) FROM subscriptions
		WHERE next_date GLOB '[0-9][0-9][0-9][0-9]-*'`).Scan(&minDate); err != nil {
		return 0, fmt.Errorf("store: timeline earliest subscription: %w", err)
	}
	if minDate.Valid {
		considerDate(minDate.String)
	}

	if best < floorYear {
		best = floorYear
	}
	return best, nil
}

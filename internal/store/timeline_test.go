package store

import (
	"context"
	"fmt"
	"path/filepath"
	"testing"
	"time"
)

func openTimelineTestStore(t *testing.T) *Store {
	t.Helper()
	st, err := Open(filepath.Join(t.TempDir(), "today.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })
	return st
}

func TestListTimelineTaskDays(t *testing.T) {
	st := openTimelineTestStore(t)
	ctx := context.Background()
	loc := time.FixedZone("CST", 8*3600)

	// Historic completed item scheduled in 2024.
	old, err := st.CreateItem(ctx, Item{
		Title:     "Historic Task",
		DateLocal: "2024-06-15",
		AllDay:    true,
		Status:    StatusDone,
	}, loc)
	if err != nil {
		t.Fatal(err)
	}
	_ = old

	// Undated completed inbox item whose updated_at crosses midnight UTC -> CST (+1 day).
	utcLate := time.Date(2025, 3, 10, 20, 30, 0, 0, time.UTC) // 2025-03-11 04:30 in CST
	undatedDone, err := st.CreateItem(ctx, Item{
		Title:     "Undated Done",
		DateLocal: "",
		Inbox:     true,
		Status:    StatusDone,
	}, loc)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := st.db.ExecContext(ctx, `UPDATE items SET updated_at = ? WHERE id = ?`, timeStr(utcLate), undatedDone.ID); err != nil {
		t.Fatal(err)
	}

	// Undated open inbox item: must be excluded.
	if _, err := st.CreateItem(ctx, Item{
		Title:     "Inbox Open",
		DateLocal: "",
		Inbox:     true,
		Status:    StatusOpen,
	}, loc); err != nil {
		t.Fatal(err)
	}

	// Deleted and cancelled items: must be excluded.
	del, err := st.CreateItem(ctx, Item{Title: "Deleted", DateLocal: "2027-02-01", AllDay: true, Status: StatusOpen}, loc)
	if err != nil {
		t.Fatal(err)
	}
	if err := st.DeleteItem(ctx, del.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := st.CreateItem(ctx, Item{Title: "Cancelled", DateLocal: "2027-02-01", AllDay: true, Status: StatusCancelled}, loc); err != nil {
		t.Fatal(err)
	}

	// Day with >6 items (mix of open, pinned, timed, priority, done) to verify ordering and cap.
	due9 := time.Date(2027, 2, 1, 1, 0, 0, 0, time.UTC)  // 09:00 CST
	due15 := time.Date(2027, 2, 1, 7, 0, 0, 0, time.UTC) // 15:00 CST
	dayItems := []Item{
		{Title: "Done A", DateLocal: "2027-02-01", AllDay: true, Status: StatusDone},
		{Title: "Done B", DateLocal: "2027-02-01", AllDay: true, Status: StatusDone},
		{Title: "Open Low", DateLocal: "2027-02-01", AllDay: true, Priority: 1, Status: StatusOpen},
		{Title: "Open High", DateLocal: "2027-02-01", AllDay: true, Priority: 3, Status: StatusOpen},
		{Title: "Timed 15", DateLocal: "2027-02-01", DueAt: &due15, Status: StatusOpen},
		{Title: "Timed 09", DateLocal: "2027-02-01", DueAt: &due9, Status: StatusOpen},
		{Title: "Pinned Open", DateLocal: "2027-02-01", AllDay: true, Pinned: true, Status: StatusOpen},
		{Title: "Open Mid", DateLocal: "2027-02-01", AllDay: true, Priority: 2, Status: StatusOpen},
	}
	for i, it := range dayItems {
		if _, err := st.CreateItem(ctx, it, loc); err != nil {
			t.Fatalf("create day item %d: %v", i, err)
		}
	}

	// Empty range returns non-nil empty slice.
	empty, err := st.ListTimelineTaskDays(ctx, "2020-01-01", "2020-12-31", loc)
	if err != nil {
		t.Fatal(err)
	}
	if empty == nil || len(empty) != 0 {
		t.Fatalf("expected non-nil empty slice, got %#v", empty)
	}

	days, err := st.ListTimelineTaskDays(ctx, "2024-01-01", "2028-12-31", loc)
	if err != nil {
		t.Fatal(err)
	}
	if len(days) != 3 {
		t.Fatalf("days len = %d, want 3: %+v", len(days), days)
	}
	if days[0].Date != "2024-06-15" || days[0].DoneCount != 1 || days[0].OpenCount != 0 || days[0].TopTitle != "Historic Task" {
		t.Fatalf("day[0] = %+v", days[0])
	}
	if days[1].Date != "2025-03-11" || days[1].DoneCount != 1 || days[1].TopTitle != "Undated Done" {
		t.Fatalf("day[1] (timezone rollover) = %+v", days[1])
	}
	d := days[2]
	if d.Date != "2027-02-01" || d.OpenCount != 6 || d.DoneCount != 2 {
		t.Fatalf("day[2] counts = open:%d done:%d, want 6/2", d.OpenCount, d.DoneCount)
	}
	if len(d.Items) != 6 {
		t.Fatalf("day[2] items len = %d, want 6", len(d.Items))
	}
	wantOrder := []string{"Pinned Open", "Timed 09", "Timed 15", "Open High", "Open Mid", "Open Low"}
	for i, want := range wantOrder {
		if d.Items[i].Title != want {
			t.Fatalf("item[%d] = %q, want %q (all=%+v)", i, d.Items[i].Title, want, d.Items)
		}
	}
	if d.Items[1].DueTime != "09:00" || d.Items[2].DueTime != "15:00" {
		t.Fatalf("timed due_time mismatch: %+v %+v", d.Items[1], d.Items[2])
	}
}

func TestEarliestTimelineYear(t *testing.T) {
	st := openTimelineTestStore(t)
	ctx := context.Background()
	loc := time.FixedZone("CST", 8*3600)

	// Empty DB defaults to todayYear - 1.
	got, err := st.EarliestTimelineYear(ctx, 2027, loc)
	if err != nil {
		t.Fatal(err)
	}
	if got != 2026 {
		t.Fatalf("empty earliest = %d, want 2026", got)
	}

	// Item in 2025.
	if _, err := st.CreateItem(ctx, Item{Title: "Old", DateLocal: "2025-05-01", AllDay: true}, loc); err != nil {
		t.Fatal(err)
	}
	if got, err = st.EarliestTimelineYear(ctx, 2027, loc); err != nil || got != 2025 {
		t.Fatalf("after item earliest = %d err=%v, want 2025", got, err)
	}

	// Day event in 2023.
	if _, err := st.CreateDayEvent(ctx, DayEvent{Title: "Trip", Kind: DayKindCountdown, TargetDate: "2023-08-01"}, "2027-01-02"); err != nil {
		t.Fatal(err)
	}
	if got, err = st.EarliestTimelineYear(ctx, 2027, loc); err != nil || got != 2023 {
		t.Fatalf("after day_event earliest = %d err=%v, want 2023", got, err)
	}

	// Subscription in 2021.
	if _, err := st.CreateSubscription(ctx, Subscription{
		Name:        "Domain",
		AmountCents: 1000,
		Currency:    SubCurrencyCNY,
		Cycle:       SubCycleYearly,
		NextDate:    "2021-01-15",
		Status:      SubStatusActive,
	}, "2027-01-02"); err != nil {
		t.Fatal(err)
	}
	if got, err = st.EarliestTimelineYear(ctx, 2027, loc); err != nil || got != 2021 {
		t.Fatalf("after subscription earliest = %d err=%v, want 2021", got, err)
	}

	// Floor at 1970.
	if _, err := st.CreateItem(ctx, Item{Title: "Ancient", DateLocal: fmt.Sprintf("%04d-01-01", 1960), AllDay: true}, loc); err != nil {
		t.Fatal(err)
	}
	if got, err = st.EarliestTimelineYear(ctx, 2027, loc); err != nil || got != 1970 {
		t.Fatalf("floor earliest = %d err=%v, want 1970", got, err)
	}
}

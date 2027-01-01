package store

import (
	"context"
	"database/sql"
	"path/filepath"
	"strings"
	"testing"
)

func TestSubscriptionsCRUDProjectionAndReminders(t *testing.T) {
	st, err := Open(filepath.Join(t.TempDir(), "today.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	ctx := context.Background()

	// Month-end 2027-01-31 rolling to 2027-02-28 when auto_renew is true.
	subMonthEnd, err := st.CreateSubscription(ctx, Subscription{
		Name:             "iCloud+",
		AmountCents:      6800,
		Currency:         SubCurrencyCNY,
		Cycle:            SubCycleMonthly,
		NextDate:         "2027-01-31",
		AutoRenew:        true,
		RemindDaysBefore: 3,
		Category:         SubCategoryCloud,
		ManageURL:        "https://account.apple.com",
	}, "2027-02-15")
	if err != nil {
		t.Fatal(err)
	}
	if subMonthEnd.EffectiveDate != "2027-02-28" || subMonthEnd.DaysDelta != 13 {
		t.Fatalf("month-end projection = effective:%s delta:%d, want 2027-02-28 / 13",
			subMonthEnd.EffectiveDate, subMonthEnd.DaysDelta)
	}

	// Manual renewal past due keeps negative days_delta (overdue).
	subManual, err := st.CreateSubscription(ctx, Subscription{
		Name:             "Claude Pro",
		AmountCents:      2000,
		Currency:         SubCurrencyUSD,
		Cycle:            SubCycleMonthly,
		NextDate:         "2027-02-13",
		AutoRenew:        false,
		RemindDaysBefore: 3,
		Category:         SubCategoryAI,
	}, "2027-02-15")
	if err != nil {
		t.Fatal(err)
	}
	if subManual.EffectiveDate != "2027-02-13" || subManual.DaysDelta != -2 {
		t.Fatalf("manual overdue projection = effective:%s delta:%d, want 2027-02-13 / -2",
			subManual.EffectiveDate, subManual.DaysDelta)
	}
	if subManual.AmountCNYCents != 13570 || subManual.MonthlyCNYCents != 13570 {
		t.Fatalf("USD conversion = amount:%d monthly:%d, want 13570", subManual.AmountCNYCents, subManual.MonthlyCNYCents)
	}

	// Yearly JPY subscription due in 2 days.
	subJPY, err := st.CreateSubscription(ctx, Subscription{
		Name:             "Music JP",
		AmountCents:      120000,
		Currency:         SubCurrencyJPY,
		Cycle:            SubCycleYearly,
		NextDate:         "2027-02-17",
		AutoRenew:        true,
		RemindDaysBefore: 5,
		Category:         SubCategoryMedia,
	}, "2027-02-15")
	if err != nil {
		t.Fatal(err)
	}
	if subJPY.AmountCNYCents != 5124 || subJPY.MonthlyCNYCents != 427 {
		t.Fatalf("JPY conversion = amount:%d monthly:%d, want 5124 / 427", subJPY.AmountCNYCents, subJPY.MonthlyCNYCents)
	}

	// Unsafe manage_url schemes must be rejected.
	for _, badURL := range []string{"javascript:alert(1)", "data:text/html,hi", "file:///etc/passwd"} {
		if _, err := st.CreateSubscription(ctx, Subscription{
			Name:      "Evil",
			NextDate:  "2027-02-20",
			ManageURL: badURL,
		}, "2027-02-15"); err == nil {
			t.Fatalf("expected error for unsafe URL %q", badURL)
		}
	}

	// List sorting (active first, days_delta asc) and summary aggregation.
	subs, summary, err := st.ListSubscriptions(ctx, "2027-02-15")
	if err != nil {
		t.Fatal(err)
	}
	if len(subs) != 3 || subs[0].ID != subManual.ID || subs[1].ID != subJPY.ID || subs[2].ID != subMonthEnd.ID {
		t.Fatalf("unexpected sort order: %+v", subs)
	}
	if summary.ActiveCount != 3 || summary.MonthlyCNYCents != 6800+13570+427 || summary.YearlyCNYCents != (6800+13570+427)*12 {
		t.Fatalf("unexpected summary: %+v", summary)
	}
	if summary.DueSoonCount != 2 || summary.Due30dCount != 2 || summary.NextDue == nil || summary.NextDue.ID != subJPY.ID {
		t.Fatalf("unexpected due summary: %+v", summary)
	}

	// Reminder window & deduplication.
	due, err := st.DueSubscriptionReminders(ctx, "2027-02-15")
	if err != nil || len(due) != 2 {
		t.Fatalf("due reminders = %d err=%v, want 2", len(due), err)
	}
	if err := st.MarkSubscriptionReminderSent(ctx, subManual.ID, subManual.EffectiveDate+":2027-02-15"); err != nil {
		t.Fatal(err)
	}
	dueAfter, _ := st.DueSubscriptionReminders(ctx, "2027-02-15")
	if len(dueAfter) != 1 || dueAfter[0].ID != subJPY.ID {
		t.Fatalf("due reminders after mark = %+v, want only subJPY", dueAfter)
	}

	// Renew overdue manual subscription restarts period from paidDate (2027-02-15 -> 2027-03-15).
	renewed, err := st.RenewSubscription(ctx, subManual.ID, "2027-02-15")
	if err != nil {
		t.Fatal(err)
	}
	if renewed.NextDate != "2027-03-15" || renewed.ReminderSentFor != "" || renewed.Status != SubStatusActive {
		t.Fatalf("renewed = %+v", renewed)
	}

	// Renewing a month-end anchor (2027-01-31 -> eff 2027-02-28 -> next 2027-03-31).
	renewedEnd, err := st.RenewSubscription(ctx, subMonthEnd.ID, "2027-02-15")
	if err != nil {
		t.Fatal(err)
	}
	if renewedEnd.NextDate != "2027-03-31" {
		t.Fatalf("month-end anchor renew = %s, want 2027-03-31", renewedEnd.NextDate)
	}

	// Delete removes row.
	if err := st.DeleteSubscription(ctx, subJPY.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := st.GetSubscription(ctx, subJPY.ID, "2027-02-15"); err != ErrNotFound {
		t.Fatalf("expected ErrNotFound after delete, got %v", err)
	}
}

func TestSubscriptionsHistoryPriceCycleArchiveAndCascade(t *testing.T) {
	st, err := Open(filepath.Join(t.TempDir(), "today.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	ctx := context.Background()

	// Create a monthly CNY 10 subscription due on 2027-03-01.
	sub, err := st.CreateSubscription(ctx, Subscription{
		Name:        "云笔记",
		AmountCents: 1000,
		Currency:    SubCurrencyCNY,
		Cycle:       SubCycleMonthly,
		NextDate:    "2027-03-01",
		AutoRenew:   false,
		Status:      SubStatusActive,
	}, "2027-02-20")
	if err != nil {
		t.Fatal(err)
	}

	// Empty history returns empty non-nil slice; missing subscription returns ErrNotFound.
	if _, err := st.ListSubscriptionLogs(ctx, "no-such-sub"); err != ErrNotFound {
		t.Fatalf("expected ErrNotFound for missing sub, got %v", err)
	}
	emptyLogs, err := st.ListSubscriptionLogs(ctx, sub.ID)
	if err != nil || emptyLogs == nil || len(emptyLogs) != 0 {
		t.Fatalf("expected empty non-nil logs, got %#v err=%v", emptyLogs, err)
	}

	// Renewal #1: early renewal on 2027-02-20 at ¥10 (preserves remaining days -> 2027-03-01 to 2027-04-01).
	sub1, log1, err := st.RenewSubscriptionWithOptions(ctx, sub.ID, SubRenewOptions{
		PaidDate: "2027-02-20",
		Note:     "原价续费",
	}, "2027-02-20")
	if err != nil {
		t.Fatal(err)
	}
	if sub1.NextDate != "2027-04-01" || sub1.RenewalCount != 1 || sub1.TotalSpentCNYCents != 1000 || sub1.LastPaidDate != "2027-02-20" {
		t.Fatalf("unexpected sub1: %+v", sub1)
	}
	if log1.PeriodStart != "2027-03-01" || log1.PeriodEnd != "2027-04-01" || log1.AmountCents != 1000 || log1.Cycle != SubCycleMonthly {
		t.Fatalf("unexpected log1: %+v", log1)
	}

	// Renewal #2: price increase ¥10 -> ¥20 and cycle change monthly -> semiannual.
	price20 := int64(2000)
	sub2, log2, err := st.RenewSubscriptionWithOptions(ctx, sub.ID, SubRenewOptions{
		PaidDate:    "2027-03-25",
		AmountCents: &price20,
		Cycle:       string(SubCycleSemiannual),
		Note:        "涨价改半年付",
	}, "2027-03-25")
	if err != nil {
		t.Fatal(err)
	}
	if sub2.AmountCents != 2000 || sub2.Cycle != SubCycleSemiannual || sub2.NextDate != "2027-10-01" {
		t.Fatalf("unexpected sub2: %+v", sub2)
	}
	if sub2.RenewalCount != 2 || sub2.TotalSpentCNYCents != 3000 || sub2.LastPaidDate != "2027-03-25" {
		t.Fatalf("unexpected sub2 summary: %+v", sub2)
	}
	if log2.AmountCents != 2000 || log2.Cycle != SubCycleSemiannual || log2.PeriodStart != "2027-04-01" || log2.PeriodEnd != "2027-10-01" {
		t.Fatalf("unexpected log2: %+v", log2)
	}

	// ListSubscriptions & GetSubscription both populate the 3 summary fields.
	listed, summary, err := st.ListSubscriptions(ctx, "2027-03-25")
	if err != nil || len(listed) != 1 || listed[0].RenewalCount != 2 || listed[0].TotalSpentCNYCents != 3000 || listed[0].LastPaidDate != "2027-03-25" {
		t.Fatalf("unexpected list summary: %+v err=%v", listed, err)
	}
	if summary.ActiveCount != 1 {
		t.Fatalf("expected 1 active sub, got %+v", summary)
	}

	// Archiving (cancelled) removes it from spend/due/reminders while keeping history intact.
	cancelled := string(SubStatusCancelled)
	archived, err := st.UpdateSubscription(ctx, sub.ID, SubscriptionPatch{Status: &cancelled}, "2027-09-29")
	if err != nil {
		t.Fatal(err)
	}
	if archived.Status != SubStatusCancelled {
		t.Fatalf("expected cancelled, got %s", archived.Status)
	}
	_, arcSummary, err := st.ListSubscriptions(ctx, "2027-09-29")
	if err != nil || arcSummary.ActiveCount != 0 || arcSummary.MonthlyCNYCents != 0 || arcSummary.Due30dCount != 0 || arcSummary.DueSoonCount != 0 {
		t.Fatalf("archived sub leaked into summary: %+v err=%v", arcSummary, err)
	}
	due, err := st.DueSubscriptionReminders(ctx, "2027-09-29")
	if err != nil || len(due) != 0 {
		t.Fatalf("archived sub leaked into reminders: %+v err=%v", due, err)
	}
	logs, err := st.ListSubscriptionLogs(ctx, sub.ID)
	if err != nil || len(logs) != 2 {
		t.Fatalf("expected 2 intact logs on archived sub, got %+v err=%v", logs, err)
	}

	// One-off renewal auto-archives to cancelled.
	onceSub, err := st.CreateSubscription(ctx, Subscription{
		Name:        "一次性工具",
		AmountCents: 9900,
		Currency:    SubCurrencyCNY,
		Cycle:       SubCycleOnce,
		NextDate:    "2027-03-10",
		Status:      SubStatusActive,
	}, "2027-03-10")
	if err != nil {
		t.Fatal(err)
	}
	onceRenewed, onceLog, err := st.RenewSubscriptionWithOptions(ctx, onceSub.ID, SubRenewOptions{PaidDate: "2027-03-10"}, "2027-03-10")
	if err != nil {
		t.Fatal(err)
	}
	if onceRenewed.Status != SubStatusCancelled || onceLog.PeriodEnd != "2027-03-10" {
		t.Fatalf("expected once renewal archived, got sub=%+v log=%+v", onceRenewed, onceLog)
	}

	// Delete single log and verify missing log returns ErrNotFound.
	if err := st.DeleteSubscriptionLog(ctx, sub.ID, "missing-log"); err != ErrNotFound {
		t.Fatalf("expected ErrNotFound for missing log, got %v", err)
	}
	if err := st.DeleteSubscriptionLog(ctx, sub.ID, log1.ID); err != nil {
		t.Fatal(err)
	}
	gotSub, err := st.GetSubscription(ctx, sub.ID, "2027-03-25")
	if err != nil || gotSub.RenewalCount != 1 || gotSub.TotalSpentCNYCents != 2000 {
		t.Fatalf("unexpected sub after log delete: %+v err=%v", gotSub, err)
	}

	// Deleting parent subscription cascades log cleanup.
	if err := st.DeleteSubscription(ctx, sub.ID); err != nil {
		t.Fatal(err)
	}
	var remaining int
	if err := st.readDB().QueryRowContext(ctx, `SELECT COUNT(*) FROM subscription_logs WHERE subscription_id = ?`, sub.ID).Scan(&remaining); err != nil {
		t.Fatal(err)
	}
	if remaining != 0 {
		t.Fatalf("expected 0 orphan subscription logs, got %d", remaining)
	}
}

func TestSubscriptionIconValidationAndMigration(t *testing.T) {
	// Test v14 -> v15 upgrade preserves existing rows with empty icon and is idempotent.
	path := filepath.Join(t.TempDir(), "legacy-v14.db")
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	legacyDDL := []string{
		`CREATE TABLE subscriptions (
			id TEXT PRIMARY KEY,
			name TEXT NOT NULL,
			amount_cents INTEGER NOT NULL DEFAULT 0,
			currency TEXT NOT NULL DEFAULT 'CNY',
			cycle TEXT NOT NULL DEFAULT 'monthly',
			next_date TEXT NOT NULL,
			auto_renew INTEGER NOT NULL DEFAULT 1,
			remind_days_before INTEGER NOT NULL DEFAULT 3,
			reminder_sent_for TEXT NOT NULL DEFAULT '',
			status TEXT NOT NULL DEFAULT 'active',
			category TEXT NOT NULL DEFAULT 'other',
			manage_url TEXT NOT NULL DEFAULT '',
			notes TEXT NOT NULL DEFAULT '',
			created_at DATETIME NOT NULL,
			updated_at DATETIME NOT NULL
		)`,
		`CREATE TABLE subscription_logs (
			id TEXT PRIMARY KEY,
			subscription_id TEXT NOT NULL,
			paid_date TEXT NOT NULL,
			amount_cents INTEGER NOT NULL,
			currency TEXT NOT NULL,
			amount_cny_cents INTEGER NOT NULL,
			cycle TEXT NOT NULL,
			period_start TEXT NOT NULL DEFAULT '',
			period_end TEXT NOT NULL DEFAULT '',
			note TEXT NOT NULL DEFAULT '',
			created_at TEXT NOT NULL
		)`,
		`INSERT INTO subscriptions(id, name, next_date, created_at, updated_at) VALUES('sub-old', 'Old Service', '2027-03-01', '2027-01-01T00:00:00Z', '2027-01-01T00:00:00Z')`,
		`PRAGMA user_version = 14`,
	}
	for _, stmt := range legacyDDL {
		if _, err := db.Exec(stmt); err != nil {
			_ = db.Close()
			t.Fatal(err)
		}
	}
	_ = db.Close()

	st, err := Open(path)
	if err != nil {
		t.Fatalf("open legacy v14 db: %v", err)
	}
	ctx := context.Background()
	migrated, err := st.GetSubscription(ctx, "sub-old", "2027-02-15")
	if err != nil || migrated.Icon != "" {
		t.Fatalf("migrated sub = %+v err=%v, want empty icon", migrated, err)
	}
	_ = st.Close()

	// Reopening when icon column already exists while user_version is rolled back to 14 must be idempotent.
	db2, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db2.Exec(`PRAGMA user_version = 14`); err != nil {
		_ = db2.Close()
		t.Fatal(err)
	}
	_ = db2.Close()

	st, err = Open(path)
	if err != nil {
		t.Fatalf("reopen db with existing icon column at v14: %v", err)
	}
	defer st.Close()

	// Create defaults to empty icon.
	defSub, err := st.CreateSubscription(ctx, Subscription{
		Name:     "Default Icon",
		NextDate: "2027-03-10",
	}, "2027-02-15")
	if err != nil || defSub.Icon != "" {
		t.Fatalf("default icon create = %+v err=%v", defSub, err)
	}

	// Create normalizes trim + lowercase.
	normSub, err := st.CreateSubscription(ctx, Subscription{
		Name:     "Normalized Icon",
		NextDate: "2027-03-10",
		Icon:     "  GitHub-Copilot  ",
	}, "2027-02-15")
	if err != nil || normSub.Icon != "github-copilot" {
		t.Fatalf("normalized icon = %q err=%v, want github-copilot", normSub.Icon, err)
	}

	// Reject invalid icon formats and over-length values.
	badIcons := []string{
		"-leading",
		"trailing-",
		"double--dash",
		"under_score",
		"has space",
		"emoji🔥",
		"中文图标",
		"a/" + "b",
		strings.Repeat("a", 33),
	}
	for _, bad := range badIcons {
		if _, err := st.CreateSubscription(ctx, Subscription{
			Name:     "Bad Icon",
			NextDate: "2027-03-10",
			Icon:     bad,
		}, "2027-02-15"); err == nil {
			t.Fatalf("expected error for invalid icon %q", bad)
		} else if strings.Contains(err.Error(), "store:") || strings.Contains(err.Error(), "sql:") {
			t.Fatalf("error leaked internal prefix: %q", err.Error())
		}
	}

	// Exact 32-char icon passes.
	exact32 := strings.Repeat("a", 32)
	maxSub, err := st.CreateSubscription(ctx, Subscription{
		Name:     "Max Len Icon",
		NextDate: "2027-03-10",
		Icon:     exact32,
	}, "2027-02-15")
	if err != nil || maxSub.Icon != exact32 {
		t.Fatalf("32-char icon = %q err=%v", maxSub.Icon, err)
	}

	// Updating only icon keeps reminder_sent_for intact and increments Rev.
	sentKey := "2027-03-10:2027-02-15"
	if err := st.MarkSubscriptionReminderSent(ctx, normSub.ID, sentKey); err != nil {
		t.Fatal(err)
	}
	revBefore := st.Rev()
	newIcon := "  ChatGPT-5  "
	updated, err := st.UpdateSubscription(ctx, normSub.ID, SubscriptionPatch{Icon: &newIcon}, "2027-02-15")
	if err != nil {
		t.Fatal(err)
	}
	if updated.Icon != "chatgpt-5" || updated.ReminderSentFor != sentKey || st.Rev() <= revBefore {
		t.Fatalf("icon-only update = %+v rev=%d (before=%d)", updated, st.Rev(), revBefore)
	}

	// Omitting Icon preserves existing value.
	newName := "Normalized Renamed"
	omitted, err := st.UpdateSubscription(ctx, normSub.ID, SubscriptionPatch{Name: &newName}, "2027-02-15")
	if err != nil || omitted.Icon != "chatgpt-5" || omitted.ReminderSentFor != sentKey {
		t.Fatalf("omitted icon update = %+v err=%v", omitted, err)
	}

	// Explicit empty string clears icon back to auto mode.
	empty := ""
	cleared, err := st.UpdateSubscription(ctx, normSub.ID, SubscriptionPatch{Icon: &empty}, "2027-02-15")
	if err != nil || cleared.Icon != "" || cleared.ReminderSentFor != sentKey {
		t.Fatalf("cleared icon update = %+v err=%v", cleared, err)
	}

	// RenewSubscription preserves the existing icon value.
	renewed, err := st.RenewSubscription(ctx, maxSub.ID, "2027-02-15")
	if err != nil || renewed.Icon != exact32 {
		t.Fatalf("renewed icon = %q err=%v, want %q", renewed.Icon, err, exact32)
	}
	reloaded, err := st.GetSubscription(ctx, maxSub.ID, "2027-02-15")
	if err != nil || reloaded.Icon != exact32 {
		t.Fatalf("reloaded icon after renew = %q err=%v, want %q", reloaded.Icon, err, exact32)
	}
}

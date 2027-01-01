package host

import (
	"testing"

	"today/internal/store"
)

func TestCheckSubscriptionNotifications(t *testing.T) {
	var sent []pendingNotification
	h := &Host{
		dataDir: t.TempDir(),
		notifyShowFn: func(id, title, body, targetPath string) error {
			sent = append(sent, pendingNotification{id: id, title: title, body: body, targetPath: targetPath})
			return nil
		},
	}

	subs := []store.Subscription{
		{
			ID:               "s1",
			Name:             "iCloud+",
			AmountCents:      6800,
			Currency:         store.SubCurrencyCNY,
			Status:           store.SubStatusActive,
			RemindDaysBefore: 3,
			DaysDelta:        2,
		},
		{
			ID:               "s2",
			Name:             "Paused App",
			AmountCents:      1000,
			Currency:         store.SubCurrencyUSD,
			Status:           store.SubStatusPaused,
			RemindDaysBefore: 3,
			DaysDelta:        0,
		},
		{
			ID:               "s3",
			Name:             "Far Away",
			AmountCents:      2000,
			Currency:         store.SubCurrencyUSD,
			Status:           store.SubStatusActive,
			RemindDaysBefore: 3,
			DaysDelta:        10,
		},
	}

	h.checkSubscriptionNotifications("2027-02-15", subs)
	h.checkSubscriptionNotifications("2027-02-15", subs) // duplicate on same day suppressed
	if len(sent) != 1 {
		t.Fatalf("sent = %d, want 1", len(sent))
	}
	if sent[0].id != "today-sub-s1-2027-02-15" || sent[0].targetPath != "/subscriptions" {
		t.Fatalf("unexpected notification = %+v", sent[0])
	}

	// Next day fires again.
	h.checkSubscriptionNotifications("2027-02-16", subs)
	if len(sent) != 2 || sent[1].id != "today-sub-s1-2027-02-16" {
		t.Fatalf("expected next-day notification, got %+v", sent)
	}
}

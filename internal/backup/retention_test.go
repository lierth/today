package backup

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"
	"today/internal/store"
)

func TestBackupRestoresCategoriesAndAssignments(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "today.db")
	st, err := store.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	ctx := context.Background()
	category, err := st.SaveCategory(ctx, "", "工作")
	if err != nil {
		t.Fatal(err)
	}
	item, err := st.CreateItem(ctx, store.Item{Title: "阅读", CategoryID: category.ID}, time.UTC)
	if err != nil {
		t.Fatal(err)
	}
	snapshot, err := Create(path, filepath.Join(dir, "backups"), "today", time.Now())
	if err != nil {
		t.Fatal(err)
	}
	if err := st.DeleteCategory(ctx, category.ID); err != nil {
		t.Fatal(err)
	}
	if err := Restore(snapshot, path, filepath.Join(dir, "backups"), time.Now()); err != nil {
		t.Fatal(err)
	}
	item, err = st.Item(ctx, item.ID)
	if err != nil || item.CategoryID != category.ID {
		t.Fatal("backup lost category assignment", err)
	}
	categories, err := st.Categories(ctx)
	if err != nil || len(categories) != 1 || categories[0].ID != category.ID {
		t.Fatal("backup lost categories", err)
	}
}

func TestSevenDayExpiryPreservesUnrelatedFiles(t *testing.T) {
	dir := t.TempDir()
	now := time.Date(2026, 11, 25, 12, 0, 0, 0, time.UTC)
	for _, name := range []string{"today-20261118.db", "today-20261119.db.gz", "today-20261125.db", "notes.db"} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte("snapshot"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	if err := PruneExpired(dir, now); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(dir, "today-20261118.db")); !os.IsNotExist(err) {
		t.Fatal("expired backup retained", err)
	}
	for _, name := range []string{"today-20261119.db.gz", "today-20261125.db", "notes.db"} {
		if _, err := os.Stat(filepath.Join(dir, name)); err != nil {
			t.Fatal("kept file missing", name, err)
		}
	}
}

func TestPruneRollingWindowCountAndSafetyCopies(t *testing.T) {
	dir := t.TempDir()
	now := time.Date(2026, 12, 30, 12, 0, 0, 0, time.UTC)

	// Daily snapshots spanning 5 days (26..30) plus an unrelated file and tmp file.
	daily := []string{
		"today-20261226.db",
		"today-20261227.db",
		"today-20261228.db",
		"today-20261229.db",
		"today-20261230.db",
	}
	for _, name := range append(append([]string(nil), daily...), "notes.db", "today-20261220.db.tmp") {
		if err := os.WriteFile(filepath.Join(dir, name), []byte("x"), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	// 6 before-restore safety copies -> only newest BeforeRestoreKeep (5) remain.
	safety := []string{
		"today-before-restore-20261201-000001.db",
		"today-before-restore-20261202-000001.db",
		"today-before-restore-20261203-000001.db",
		"today-before-restore-20261204-000001.db",
		"today-before-restore-20261205-000001.db",
		"today-before-restore-20261206-000001.db",
	}
	for _, name := range safety {
		if err := os.WriteFile(filepath.Join(dir, name), []byte("x"), 0o600); err != nil {
			t.Fatal(err)
		}
	}

	// Keep 3 days inclusive (28, 29, 30).
	if err := PruneRolling(dir, 3, now); err != nil {
		t.Fatal(err)
	}
	for _, gone := range []string{"today-20261226.db", "today-20261227.db", "today-before-restore-20261201-000001.db"} {
		if _, err := os.Stat(filepath.Join(dir, gone)); !os.IsNotExist(err) {
			t.Fatalf("expected %s to be pruned, stat err=%v", gone, err)
		}
	}
	for _, keep := range []string{"today-20261228.db", "today-20261229.db", "today-20261230.db", "notes.db", "today-20261220.db.tmp", "today-before-restore-20261206-000001.db"} {
		if _, err := os.Stat(filepath.Join(dir, keep)); err != nil {
			t.Fatalf("expected %s to be kept, stat err=%v", keep, err)
		}
	}

	// keepDays <= 0 falls back to Keep (7).
	if err := os.WriteFile(filepath.Join(dir, "today-20261223.db"), []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := PruneRolling(dir, 0, now); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(dir, "today-20261223.db")); !os.IsNotExist(err) {
		t.Fatalf("expected 8th-day-old file pruned with default keep=7, err=%v", err)
	}
}

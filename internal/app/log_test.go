package app

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestLogKeepDaysFromEnv(t *testing.T) {
	t.Setenv("TODAY_LOG_KEEP_DAYS", "")
	if got := LogKeepDaysFromEnv(); got != DefaultLogKeepDays {
		t.Fatalf("empty = %d, want %d", got, DefaultLogKeepDays)
	}
	t.Setenv("TODAY_LOG_KEEP_DAYS", "14")
	if got := LogKeepDaysFromEnv(); got != 14 {
		t.Fatalf("14 = %d, want 14", got)
	}
	for _, bad := range []string{"0", "-2", "91", "abc"} {
		t.Setenv("TODAY_LOG_KEEP_DAYS", bad)
		if got := LogKeepDaysFromEnv(); got != DefaultLogKeepDays {
			t.Fatalf("%q = %d, want fallback %d", bad, got, DefaultLogKeepDays)
		}
	}
}

func TestRotatingLogWriterDailyAgeRotationAndCap(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "logs")
	now := time.Date(2026, 12, 31, 10, 0, 0, 0, time.UTC)

	w, err := newRotatingLogWriter(dir, 7)
	if err != nil {
		t.Fatalf("newRotatingLogWriter: %v", err)
	}
	defer w.Close()
	w.now = func() time.Time { return now }
	w.maxFileBytes = 1024
	w.maxTotalBytes = 2500

	// Write initial entry today.
	if _, err := w.Write([]byte("hello today\n")); err != nil {
		t.Fatal(err)
	}
	// Seed an expired 10-day-old dated log, a recent 2-day-old log, and an expired legacy today.log.
	oldDated := filepath.Join(dir, "today-2026-12-21.log")
	recentDated := filepath.Join(dir, "today-2026-12-29.log")
	legacyOld := filepath.Join(dir, "today.log")
	for _, p := range []string{oldDated, recentDated, legacyOld} {
		if err := os.WriteFile(p, []byte("seed\n"), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	oldTime := now.AddDate(0, 0, -10)
	_ = os.Chtimes(oldDated, oldTime, oldTime)
	_ = os.Chtimes(legacyOld, oldTime, oldTime)
	recentTime := now.AddDate(0, 0, -2)
	_ = os.Chtimes(recentDated, recentTime, recentTime)

	// Force rollover check via Prune.
	w.Prune()
	if _, err := os.Stat(oldDated); !os.IsNotExist(err) {
		t.Fatalf("expected expired dated log %s to be deleted", oldDated)
	}
	if _, err := os.Stat(legacyOld); !os.IsNotExist(err) {
		t.Fatalf("expected expired legacy today.log to be deleted")
	}
	if _, err := os.Stat(recentDated); err != nil {
		t.Fatalf("expected recent log %s to be kept: %v", recentDated, err)
	}

	// Verify active file is dated today with 0600 mode (and dir 0700).
	if dInfo, err := os.Stat(dir); err == nil && dInfo.Mode().Perm() != 0o700 {
		t.Fatalf("logs dir perm = %o, want 0700", dInfo.Mode().Perm())
	}
	activeName := "today-2026-12-31.log"
	if fInfo, err := os.Stat(filepath.Join(dir, activeName)); err != nil {
		t.Fatalf("missing active log %s: %v", activeName, err)
	} else if fInfo.Mode().Perm() != 0o600 {
		t.Fatalf("active log perm = %o, want 0600", fInfo.Mode().Perm())
	}

	// Trigger multiple same-day size rotations + total-size pruning.
	chunk := bytes.Repeat([]byte("a"), 900)
	for i := 0; i < 6; i++ {
		now = now.Add(time.Second)
		if _, err := w.Write(chunk); err != nil {
			t.Fatal(err)
		}
	}
	w.Prune()

	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	var total int64
	var hasRotated bool
	var hasActive bool
	for _, ent := range entries {
		info, _ := ent.Info()
		total += info.Size()
		if strings.HasPrefix(ent.Name(), "today-2026-12-31.") && strings.HasSuffix(ent.Name(), ".log") && ent.Name() != activeName {
			hasRotated = true
		}
		if ent.Name() == w.curName {
			hasActive = true
		}
	}
	if !hasRotated {
		t.Fatalf("expected same-day rotated segment file, got entries: %v", entries)
	}
	if !hasActive {
		t.Fatalf("active log file %s must never be deleted during cap prune", w.curName)
	}
	if total > w.maxTotalBytes {
		t.Fatalf("total log bytes %d exceeded cap %d", total, w.maxTotalBytes)
	}
}

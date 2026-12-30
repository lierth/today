package app

import (
	"fmt"
	"io"
	"log"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	// DefaultLogKeepDays is how many days of rotating diagnostic logs are kept.
	DefaultLogKeepDays = 7
	// MinLogKeepDays and MaxLogKeepDays bound TODAY_LOG_KEEP_DAYS.
	MinLogKeepDays = 1
	MaxLogKeepDays = 90
	// LogMaxFileBytes caps a single log file before same-day rotation (10 MiB).
	LogMaxFileBytes int64 = 10 << 20
	// LogMaxTotalBytes caps total .log bytes under the logs directory (50 MiB).
	LogMaxTotalBytes int64 = 50 << 20
)

var datedLogRe = regexp.MustCompile(`^today-(\d{4}-\d{2}-\d{2})(?:\.(\d+))?\.log$`)

// LogKeepDaysFromEnv parses TODAY_LOG_KEEP_DAYS, falling back to DefaultLogKeepDays
// when unset, non-numeric, or outside [MinLogKeepDays, MaxLogKeepDays].
func LogKeepDaysFromEnv() int {
	raw := strings.TrimSpace(os.Getenv("TODAY_LOG_KEEP_DAYS"))
	if raw == "" {
		return DefaultLogKeepDays
	}
	n, err := strconv.Atoi(raw)
	if err != nil || n < MinLogKeepDays || n > MaxLogKeepDays {
		return DefaultLogKeepDays
	}
	return n
}

// rotatingLogWriter writes logs into today-YYYY-MM-DD(.N)?.log with daily
// rollover, per-file size rotation, age-based expiry, and total-size capping.
type rotatingLogWriter struct {
	mu            sync.Mutex
	dir           string
	keepDays      int
	maxFileBytes  int64
	maxTotalBytes int64
	now           func() time.Time

	file    *os.File
	curName string
	curDay  string
	curSize int64
}

func newRotatingLogWriter(dir string, keepDays int) (*rotatingLogWriter, error) {
	if keepDays < MinLogKeepDays || keepDays > MaxLogKeepDays {
		keepDays = DefaultLogKeepDays
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	w := &rotatingLogWriter{
		dir:           dir,
		keepDays:      keepDays,
		maxFileBytes:  LogMaxFileBytes,
		maxTotalBytes: LogMaxTotalBytes,
		now:           time.Now,
	}
	if err := w.rotateLocked(w.currentDay(), false); err != nil {
		return nil, err
	}
	w.pruneLocked(w.now())
	return w, nil
}

func (w *rotatingLogWriter) currentDay() string {
	return w.now().Format("2006-01-02")
}

func (w *rotatingLogWriter) pickFileNameLocked(day string, forceNext bool) string {
	base := "today-" + day + ".log"
	if !forceNext {
		info, err := os.Stat(filepath.Join(w.dir, base))
		if err != nil || info.Size() < w.maxFileBytes {
			return base
		}
	}
	// Check existing numbered segments for this day.
	highest := 0
	highestName := base
	entries, err := os.ReadDir(w.dir)
	if err == nil {
		for _, ent := range entries {
			if ent.IsDir() {
				continue
			}
			m := datedLogRe.FindStringSubmatch(ent.Name())
			if len(m) != 3 || m[1] != day {
				continue
			}
			idx := 0
			if m[2] != "" {
				n, perr := strconv.Atoi(m[2])
				if perr != nil {
					continue
				}
				idx = n
			}
			if idx > highest {
				highest = idx
				highestName = ent.Name()
			}
		}
	}
	if !forceNext {
		if info, err := os.Stat(filepath.Join(w.dir, highestName)); err == nil && info.Size() < w.maxFileBytes {
			return highestName
		}
	}
	return fmt.Sprintf("today-%s.%d.log", day, highest+1)
}

func (w *rotatingLogWriter) rotateLocked(day string, forceNext bool) error {
	if w.file != nil {
		_ = w.file.Close()
		w.file = nil
	}
	name := w.pickFileNameLocked(day, forceNext)
	fullPath := filepath.Join(w.dir, name)
	f, err := os.OpenFile(fullPath, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	var size int64
	if info, err := f.Stat(); err == nil {
		size = info.Size()
	}
	w.file = f
	w.curName = name
	w.curDay = day
	w.curSize = size
	return nil
}

func (w *rotatingLogWriter) Write(p []byte) (int, error) {
	w.mu.Lock()
	defer w.mu.Unlock()

	now := w.now()
	day := now.Format("2006-01-02")
	needPrune := false
	switch {
	case w.file == nil || day != w.curDay:
		if err := w.rotateLocked(day, false); err != nil {
			return 0, err
		}
		needPrune = true
	case w.curSize > 0 && w.curSize+int64(len(p)) > w.maxFileBytes:
		if err := w.rotateLocked(day, true); err != nil {
			return 0, err
		}
		needPrune = true
	}
	n, err := w.file.Write(p)
	w.curSize += int64(n)
	if needPrune {
		w.pruneLocked(now)
	}
	return n, err
}

// Prune enforces both age-based retention and the total directory byte cap.
func (w *rotatingLogWriter) Prune() {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.pruneLocked(w.now())
}

func (w *rotatingLogWriter) pruneLocked(now time.Time) {
	entries, err := os.ReadDir(w.dir)
	if err != nil {
		return
	}
	todayStart := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location())
	cutoffDate := todayStart.AddDate(0, 0, -w.keepDays)
	cutoffMod := now.Add(-time.Duration(w.keepDays) * 24 * time.Hour)

	type logFile struct {
		name    string
		size    int64
		modTime time.Time
	}
	var kept []logFile
	var totalBytes int64

	for _, ent := range entries {
		if ent.IsDir() {
			continue
		}
		name := ent.Name()
		if !strings.HasSuffix(name, ".log") {
			continue
		}
		info, err := ent.Info()
		if err != nil {
			continue
		}
		fullPath := filepath.Join(w.dir, name)
		if name != w.curName {
			expired := false
			if m := datedLogRe.FindStringSubmatch(name); len(m) == 3 {
				if fd, perr := time.ParseInLocation("2006-01-02", m[1], now.Location()); perr == nil && fd.Before(cutoffDate) {
					expired = true
				}
			} else if name == "today.log" && info.ModTime().Before(cutoffMod) {
				expired = true
			}
			if expired {
				_ = os.Remove(fullPath)
				continue
			}
		}
		kept = append(kept, logFile{
			name:    name,
			size:    info.Size(),
			modTime: info.ModTime(),
		})
		totalBytes += info.Size()
	}

	if totalBytes <= w.maxTotalBytes {
		return
	}
	sort.Slice(kept, func(i, j int) bool {
		if !kept[i].modTime.Equal(kept[j].modTime) {
			return kept[i].modTime.Before(kept[j].modTime)
		}
		return kept[i].name < kept[j].name
	})
	for _, lf := range kept {
		if totalBytes <= w.maxTotalBytes {
			break
		}
		if lf.name == w.curName {
			continue
		}
		if err := os.Remove(filepath.Join(w.dir, lf.name)); err == nil {
			totalBytes -= lf.size
		}
	}
}

func (w *rotatingLogWriter) Close() error {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.file == nil {
		return nil
	}
	err := w.file.Close()
	w.file = nil
	return err
}

// teeLog sends logs to both stderr (for docker logs / dev terminals) and a
// daily-rotating, bounded log file under logsDir. A failure to open the file
// is non-fatal; callers keep stderr alone.
func teeLog(logsDir string, keepDays int) (*log.Logger, *rotatingLogWriter, func(), error) {
	rw, err := newRotatingLogWriter(logsDir, keepDays)
	if err != nil {
		return nil, nil, nil, err
	}
	w := io.MultiWriter(os.Stderr, rw)
	return log.New(w, "", log.LstdFlags), rw, func() { _ = rw.Close() }, nil
}

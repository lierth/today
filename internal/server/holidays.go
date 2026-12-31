package server

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"today/internal/frame"
	"today/internal/store"
)

var defaultHolidayURLs = []string{
	"https://fastly.jsdelivr.net/gh/NateScarlet/holiday-cn@master/%d.json",
	"https://cdn.jsdelivr.net/gh/NateScarlet/holiday-cn@master/%d.json",
}

const (
	holidayCacheFileName   = "holidays-cache.json"
	holidayInitialDelay    = 3 * time.Second
	holidayRefreshInterval = 24 * time.Hour
	holidayFetchTimeout    = 8 * time.Second
	holidayMaxBodyBytes    = 256 << 10
)

type holidayCacheDisk struct {
	UpdatedAt time.Time                        `json:"updated_at"`
	Overrides map[string]frame.HolidayOverride `json:"overrides"`
}

type holidayCNPayload struct {
	Year int `json:"year"`
	Days []struct {
		Name     string `json:"name"`
		Date     string `json:"date"`
		IsOffDay bool   `json:"isOffDay"`
	} `json:"days"`
}

func (s *Server) holidayCachePath() string {
	dir := strings.TrimSpace(s.cfg.DataDir)
	if dir == "" {
		return ""
	}
	return filepath.Join(dir, holidayCacheFileName)
}

func (s *Server) holidayURLTemplates() []string {
	if len(s.holidayURLs) > 0 {
		return s.holidayURLs
	}
	return defaultHolidayURLs
}

func (s *Server) holidayClient() *http.Client {
	if s.outbound != nil && s.outbound.Transport != nil {
		return &http.Client{
			Transport: s.outbound.Transport,
			Timeout:   holidayFetchTimeout,
		}
	}
	return &http.Client{Timeout: holidayFetchTimeout}
}

// loadHolidayCache loads persisted statutory holiday overrides synchronously on
// startup so offline restarts immediately serve the latest synced schedule.
func (s *Server) loadHolidayCache() {
	path := s.holidayCachePath()
	if path == "" {
		return
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		return
	}
	var disk holidayCacheDisk
	if err := json.Unmarshal(raw, &disk); err != nil || len(disk.Overrides) == 0 {
		return
	}
	valid := make(map[string]frame.HolidayOverride, len(disk.Overrides))
	for dateStr, ov := range disk.Overrides {
		if _, err := time.Parse(store.DateLayout, dateStr); err != nil {
			continue
		}
		if ov.Name == "" || (ov.Kind != "off" && ov.Kind != "work") {
			continue
		}
		valid[dateStr] = ov
	}
	if len(valid) == 0 {
		return
	}
	s.holidayMu.Lock()
	s.holidayOverrides = valid
	s.holidayMu.Unlock()
	frame.SetHolidayOverrides(valid)
}

func (s *Server) saveHolidayCache(overrides map[string]frame.HolidayOverride) error {
	path := s.holidayCachePath()
	if path == "" {
		return nil
	}
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	body, err := json.Marshal(holidayCacheDisk{
		UpdatedAt: s.now().UTC(),
		Overrides: overrides,
	})
	if err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, "holidays-cache-*.tmp")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	cleanup := true
	defer func() {
		if cleanup {
			_ = os.Remove(tmpName)
		}
	}()
	if _, err := tmp.Write(body); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Chmod(0o600); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	if err := os.Rename(tmpName, path); err != nil {
		return err
	}
	cleanup = false
	return nil
}

func (s *Server) holidayLoop(ctx context.Context) {
	delay := time.NewTimer(holidayInitialDelay)
	select {
	case <-ctx.Done():
		delay.Stop()
		return
	case <-delay.C:
	}
	s.refreshHolidays(ctx)

	ticker := time.NewTicker(holidayRefreshInterval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			s.refreshHolidays(ctx)
		}
	}
}

// refreshHolidays fetches official statutory holiday schedules for last year,
// this year, and next year, keeping existing cached entries for any year that
// fails or has not been published yet.
func (s *Server) refreshHolidays(ctx context.Context) {
	_, loc := s.localTodayKeyFor(ctx, s.st)
	centerYear := s.now().In(loc).Year()
	years := []int{centerYear - 1, centerYear, centerYear + 1}

	s.holidayMu.Lock()
	next := make(map[string]frame.HolidayOverride, len(s.holidayOverrides)+64)
	for k, v := range s.holidayOverrides {
		next[k] = v
	}
	s.holidayMu.Unlock()

	updatedAny := false
	for _, y := range years {
		if ctx.Err() != nil {
			return
		}
		entries, ok := s.fetchHolidayYear(ctx, y)
		if !ok || len(entries) == 0 {
			continue
		}
		prefix := fmt.Sprintf("%04d-", y)
		for k := range next {
			if strings.HasPrefix(k, prefix) {
				delete(next, k)
			}
		}
		for k, v := range entries {
			next[k] = v
		}
		updatedAny = true
	}
	if !updatedAny {
		return
	}

	s.holidayMu.Lock()
	changed := !holidayOverridesEqual(s.holidayOverrides, next)
	if changed {
		s.holidayOverrides = next
	}
	s.holidayMu.Unlock()

	if !changed {
		return
	}
	if err := s.saveHolidayCache(next); err != nil && s.log != nil {
		s.log.Printf("holidays: cache save failed: %v", err)
	}
	frame.SetHolidayOverrides(next)
	s.sharedRev.Add(1)
	if s.log != nil {
		s.log.Printf("holidays: synced %d entries for %d-%d", len(next), centerYear-1, centerYear+1)
	}
}

func (s *Server) fetchHolidayYear(ctx context.Context, year int) (map[string]frame.HolidayOverride, bool) {
	client := s.holidayClient()
	for _, tmpl := range s.holidayURLTemplates() {
		if ctx.Err() != nil {
			return nil, false
		}
		reqCtx, cancel := context.WithTimeout(ctx, holidayFetchTimeout)
		req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, fmt.Sprintf(tmpl, year), nil)
		if err != nil {
			cancel()
			continue
		}
		req.Header.Set("Accept", "application/json")
		req.Header.Set("User-Agent", "Today")
		resp, err := client.Do(req)
		if err != nil {
			cancel()
			continue
		}
		body, readErr := io.ReadAll(io.LimitReader(resp.Body, holidayMaxBodyBytes+1))
		_ = resp.Body.Close()
		cancel()
		if readErr != nil || resp.StatusCode != http.StatusOK || len(body) > holidayMaxBodyBytes {
			continue
		}
		var payload holidayCNPayload
		if err := json.Unmarshal(body, &payload); err != nil {
			continue
		}
		if len(payload.Days) == 0 {
			// Source answered cleanly but this year has not been published yet.
			return nil, true
		}
		prefix := fmt.Sprintf("%04d-", year)
		out := make(map[string]frame.HolidayOverride, len(payload.Days))
		for _, d := range payload.Days {
			dateStr := strings.TrimSpace(d.Date)
			name := strings.TrimSpace(d.Name)
			if name == "" || !strings.HasPrefix(dateStr, prefix) {
				continue
			}
			if _, err := time.Parse(store.DateLayout, dateStr); err != nil {
				continue
			}
			kind := "work"
			if d.IsOffDay {
				kind = "off"
			}
			out[dateStr] = frame.HolidayOverride{Name: name, Kind: kind}
		}
		if len(out) > 0 {
			return out, true
		}
	}
	return nil, false
}

func holidayOverridesEqual(a, b map[string]frame.HolidayOverride) bool {
	if len(a) != len(b) {
		return false
	}
	for k, va := range a {
		if vb, ok := b[k]; !ok || va != vb {
			return false
		}
	}
	return true
}

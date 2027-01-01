package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"today/internal/store"
)

type fxSourceSpec struct {
	name store.FXSource
	url  string
}

var defaultFXSources = []fxSourceSpec{
	{name: store.FXSourceERAPI, url: "https://open.er-api.com/v6/latest/CNY"},
	{name: store.FXSourceFrankfurter, url: "https://api.frankfurter.dev/v1/latest?base=EUR&symbols=CNY,USD,HKD,JPY"},
}

var fxBackoffSchedule = []time.Duration{
	5 * time.Minute,
	15 * time.Minute,
	1 * time.Hour,
	6 * time.Hour,
}

const (
	fxCacheFileName   = "fx-rates-cache.json"
	fxInitialDelay    = 3 * time.Second
	fxRefreshInterval = 12 * time.Hour
	fxFetchTimeout    = 8 * time.Second
	fxMaxBodyBytes    = 256 << 10
)

type fxCacheDisk struct {
	UpdatedAt string                        `json:"updated_at"`
	Source    store.FXSource                `json:"source"`
	Rates     map[store.SubCurrency]float64 `json:"rates"`
}

func (s *Server) fxCachePath() string {
	dir := strings.TrimSpace(s.cfg.DataDir)
	if dir == "" {
		return ""
	}
	return filepath.Join(dir, fxCacheFileName)
}

func (s *Server) effectiveFXSources() []fxSourceSpec {
	if len(s.fxSources) > 0 {
		return s.fxSources
	}
	return defaultFXSources
}

func (s *Server) fxClient() *http.Client {
	if s.outbound != nil && s.outbound.Transport != nil {
		return &http.Client{
			Transport: s.outbound.Transport,
			Timeout:   fxFetchTimeout,
		}
	}
	return &http.Client{Timeout: fxFetchTimeout}
}

// loadFXCache loads persisted exchange rates synchronously on startup so offline
// restarts immediately serve the last validated snapshot instead of fallback.
func (s *Server) loadFXCache() {
	path := s.fxCachePath()
	if path == "" {
		return
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		return
	}
	var disk fxCacheDisk
	if err := json.Unmarshal(raw, &disk); err != nil {
		return
	}
	if disk.Source != store.FXSourceERAPI && disk.Source != store.FXSourceFrankfurter {
		return
	}
	if disk.UpdatedAt != "" {
		if _, err := time.Parse(time.RFC3339, disk.UpdatedAt); err != nil {
			return
		}
	}
	if err := store.ValidateCurrencyRates(disk.Rates); err != nil {
		return
	}
	store.SetCurrencyRates(store.FXSnapshot{
		Rates:     disk.Rates,
		UpdatedAt: disk.UpdatedAt,
		Source:    disk.Source,
	})
}

func (s *Server) saveFXCache(snap store.FXSnapshot) error {
	path := s.fxCachePath()
	if path == "" {
		return nil
	}
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	body, err := json.Marshal(fxCacheDisk{
		UpdatedAt: snap.UpdatedAt,
		Source:    snap.Source,
		Rates:     snap.Rates,
	})
	if err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, "fx-rates-cache-*.tmp")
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

func sleepContext(ctx context.Context, d time.Duration) bool {
	if d <= 0 {
		return ctx.Err() == nil
	}
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-t.C:
		return true
	}
}

func (s *Server) fxLoop(ctx context.Context) {
	// Never hit live internet FX APIs from unit tests unless test sources are injected.
	if testing.Testing() && len(s.fxSources) == 0 {
		return
	}
	if !sleepContext(ctx, fxInitialDelay) {
		return
	}
	if snap := store.CurrencyRates(); snap.Source != store.FXSourceFallback && snap.UpdatedAt != "" {
		if ts, err := time.Parse(time.RFC3339, snap.UpdatedAt); err == nil {
			if age := s.clock().UTC().Sub(ts); age >= 0 && age < fxRefreshInterval {
				if !sleepContext(ctx, fxRefreshInterval-age) {
					return
				}
			}
		}
	}

	failCount := 0
	for {
		ok := s.refreshFXRates(ctx)
		if ctx.Err() != nil {
			return
		}
		var wait time.Duration
		if ok {
			failCount = 0
			wait = fxRefreshInterval
		} else {
			idx := failCount
			if idx >= len(fxBackoffSchedule) {
				idx = len(fxBackoffSchedule) - 1
			}
			wait = fxBackoffSchedule[idx]
			failCount++
		}
		if !sleepContext(ctx, wait) {
			return
		}
	}
}

// refreshFXRates tries each configured free FX source in order, persists the
// first valid snapshot atomically, and bumps sharedRev when rates materially change.
func (s *Server) refreshFXRates(ctx context.Context) bool {
	var lastErr error
	for _, src := range s.effectiveFXSources() {
		if ctx.Err() != nil {
			return false
		}
		rates, err := s.fetchFXSource(ctx, src)
		if err != nil {
			lastErr = fmt.Errorf("%s: %w", src.name, err)
			continue
		}
		snap := store.FXSnapshot{
			Rates:     rates,
			UpdatedAt: s.clock().UTC().Format(time.RFC3339),
			Source:    src.name,
		}
		changed := store.SetCurrencyRates(snap)
		if err := s.saveFXCache(store.CurrencyRates()); err != nil && s.log != nil {
			s.log.Printf("fx: cache save failed: %v", err)
		}
		if changed {
			s.sharedRev.Add(1)
			if s.log != nil {
				s.log.Printf("fx: synced from %s", src.name)
			}
		}
		return true
	}
	if lastErr != nil && s.log != nil {
		s.log.Printf("fx: refresh failed: %v", lastErr)
	}
	return false
}

func (s *Server) fetchFXSource(ctx context.Context, src fxSourceSpec) (map[store.SubCurrency]float64, error) {
	reqCtx, cancel := context.WithTimeout(ctx, fxFetchTimeout)
	defer cancel()

	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, src.url, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", "Today")

	resp, err := s.fxClient().Do(req)
	if err != nil {
		return nil, err
	}
	if resp.StatusCode != http.StatusOK {
		_ = resp.Body.Close()
		return nil, fmt.Errorf("http %d", resp.StatusCode)
	}
	body, readErr := io.ReadAll(io.LimitReader(resp.Body, fxMaxBodyBytes+1))
	_ = resp.Body.Close()
	if readErr != nil {
		return nil, readErr
	}
	if len(body) > fxMaxBodyBytes {
		return nil, errors.New("response too large")
	}

	var out map[store.SubCurrency]float64
	switch src.name {
	case store.FXSourceERAPI:
		out, err = parseERAPI(body)
	case store.FXSourceFrankfurter:
		out, err = parseFrankfurter(body)
	default:
		return nil, fmt.Errorf("unknown source %q", src.name)
	}
	if err != nil {
		return nil, err
	}
	if err := store.ValidateCurrencyRates(out); err != nil {
		return nil, err
	}
	return out, nil
}

func isFinitePositive(v float64) bool {
	return !math.IsNaN(v) && !math.IsInf(v, 0) && v > 0
}

func parseERAPI(body []byte) (map[store.SubCurrency]float64, error) {
	var payload struct {
		Result string             `json:"result"`
		Rates  map[string]float64 `json:"rates"`
	}
	if err := json.Unmarshal(body, &payload); err != nil {
		return nil, err
	}
	if payload.Result != "success" {
		return nil, fmt.Errorf("result=%q", payload.Result)
	}
	out := make(map[store.SubCurrency]float64, 5)
	out[store.SubCurrencyCNY] = 1.0
	for _, c := range []store.SubCurrency{store.SubCurrencyUSD, store.SubCurrencyHKD, store.SubCurrencyEUR, store.SubCurrencyJPY} {
		raw, ok := payload.Rates[string(c)]
		if !ok || !isFinitePositive(raw) {
			return nil, fmt.Errorf("missing or invalid %s", c)
		}
		out[c] = 1.0 / raw
	}
	return out, nil
}

func parseFrankfurter(body []byte) (map[store.SubCurrency]float64, error) {
	var payload struct {
		Base  string             `json:"base"`
		Rates map[string]float64 `json:"rates"`
	}
	if err := json.Unmarshal(body, &payload); err != nil {
		return nil, err
	}
	if payload.Base != "EUR" {
		return nil, fmt.Errorf("base=%q", payload.Base)
	}
	cny, ok := payload.Rates[string(store.SubCurrencyCNY)]
	if !ok || !isFinitePositive(cny) {
		return nil, errors.New("missing or invalid CNY")
	}
	out := make(map[store.SubCurrency]float64, 5)
	out[store.SubCurrencyCNY] = 1.0
	out[store.SubCurrencyEUR] = cny
	for _, c := range []store.SubCurrency{store.SubCurrencyUSD, store.SubCurrencyHKD, store.SubCurrencyJPY} {
		raw, ok := payload.Rates[string(c)]
		if !ok || !isFinitePositive(raw) {
			return nil, fmt.Errorf("missing or invalid %s", c)
		}
		out[c] = cny / raw
	}
	return out, nil
}

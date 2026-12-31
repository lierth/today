package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"today/internal/frame"
)

func TestHolidaysSyncPersistAndOfflineLoad(t *testing.T) {
	t.Cleanup(func() { frame.SetHolidayOverrides(nil) })

	var mu sync.Mutex
	requested := make([]string, 0, 3)
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		requested = append(requested, r.URL.Path)
		mu.Unlock()
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/2026.json":
			_, _ = w.Write([]byte(`{"year":2026,"days":[{"name":"元旦","date":"2026-01-01","isOffDay":true}]}`))
		case "/2027.json":
			_, _ = w.Write([]byte(`{"year":2027,"days":[{"name":"元旦","date":"2027-01-01","isOffDay":true},{"name":"春节","date":"2027-02-14","isOffDay":false}]}`))
		case "/2028.json":
			// Not yet published: empty days list must be skipped cleanly.
			_, _ = w.Write([]byte(`{"year":2028,"days":[]}`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer ts.Close()

	e := newTestEnv(t)
	e.srv.cfg.DataDir = t.TempDir()
	e.srv.holidayURLs = []string{ts.URL + "/%d.json"}
	e.srv.outbound = ts.Client()
	e.srv.now = func() time.Time { return time.Date(2027, 1, 1, 9, 0, 0, 0, time.UTC) }

	// Seed an existing 2028 entry to verify empty days keeps prior cached data.
	e.srv.holidayOverrides = map[string]frame.HolidayOverride{
		"2028-01-01": {Name: "元旦", Kind: "off"},
	}

	revBefore := e.srv.sharedRev.Load()
	e.srv.refreshHolidays(t.Context())

	mu.Lock()
	gotPaths := strings.Join(requested, ",")
	mu.Unlock()
	if gotPaths != "/2026.json,/2027.json,/2028.json" {
		t.Fatalf("requested paths = %q, want /2026.json,/2027.json,/2028.json", gotPaths)
	}
	if e.srv.sharedRev.Load() <= revBefore {
		t.Fatal("expected sharedRev to advance after holiday sync")
	}

	// Verify overrides are live in frame package.
	m2027 := frame.CalendarMetaFor(time.Date(2027, 2, 14, 9, 0, 0, 0, time.UTC))
	if m2027.HolidayName != "春节" || m2027.HolidayKind != "work" {
		t.Fatalf("2027-02-14 meta = %+v, want 春节/work", m2027)
	}
	m2028 := frame.CalendarMetaFor(time.Date(2028, 1, 1, 9, 0, 0, 0, time.UTC))
	if m2028.HolidayName != "元旦" || m2028.HolidayKind != "off" {
		t.Fatalf("2028-01-01 cached entry should be retained when days=[], got %+v", m2028)
	}

	// Verify holidays-cache.json was persisted with 0600 permissions.
	cachePath := filepath.Join(e.srv.cfg.DataDir, holidayCacheFileName)
	info, err := os.Stat(cachePath)
	if err != nil {
		t.Fatalf("expected holidays-cache.json: %v", err)
	}
	if perm := info.Mode().Perm(); perm != 0o600 {
		t.Fatalf("cache perm = %o, want 600", perm)
	}

	// Simulate offline restart on a fresh server pointing at the same DataDir.
	frame.SetHolidayOverrides(nil)
	e2 := newTestEnv(t)
	e2.srv.cfg.DataDir = e.srv.cfg.DataDir
	e2.srv.loadHolidayCache()
	offlineMeta := frame.CalendarMetaFor(time.Date(2027, 2, 14, 9, 0, 0, 0, time.UTC))
	if offlineMeta.HolidayName != "春节" || offlineMeta.HolidayKind != "work" {
		t.Fatalf("offline load failed: %+v", offlineMeta)
	}
}

func TestAPIAlmanacSpan3Y(t *testing.T) {
	t.Cleanup(func() { frame.SetHolidayOverrides(nil) })

	e := newTestEnv(t)
	e.login(e.password())

	resp := e.apiCall("GET", "/api/v2/calendar/almanac?year=2027&span=3y", nil)
	if resp.StatusCode != http.StatusOK {
		resp.Body.Close()
		t.Fatalf("span=3y status = %d, want 200", resp.StatusCode)
	}
	if cc := resp.Header.Get("Cache-Control"); cc != "private, max-age=3600" {
		resp.Body.Close()
		t.Fatalf("Cache-Control = %q", cc)
	}
	var body struct {
		Year   int                  `json:"year"`
		Span   string               `json:"span"`
		From   string               `json:"from"`
		To     string               `json:"to"`
		Events []frame.AlmanacEvent `json:"events"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&body); err != nil {
		resp.Body.Close()
		t.Fatal(err)
	}
	resp.Body.Close()
	if body.Year != 2027 || body.Span != "3y" || body.From != "2026-01-01" || body.To != "2028-12-31" {
		t.Fatalf("unexpected 3y envelope: %+v", body)
	}
	if len(body.Events) < 90 {
		t.Fatalf("expected >= 90 events across 3 years, got %d", len(body.Events))
	}

	// Boundary year validation for span=3y (1902..2099).
	for _, yr := range []string{"1901", "2100"} {
		bad := e.apiCall("GET", "/api/v2/calendar/almanac?year="+yr+"&span=3y", nil)
		bad.Body.Close()
		if bad.StatusCode != http.StatusBadRequest {
			t.Fatalf("span=3y year=%s status=%d, want 400", yr, bad.StatusCode)
		}
	}
}

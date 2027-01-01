package server

import (
	"context"
	"encoding/json"
	"net/http"
	"net/url"
	"strings"
	"testing"
	"time"

	"today/internal/store"
)

func TestTimelineAPI(t *testing.T) {
	e := newTestEnv(t)
	e.login(e.password())
	ctx := context.Background()

	// Pin local clock to 2026-11-18 10:00 Asia/Shanghai for deterministic defaults.
	shLoc, _ := time.LoadLocation("Asia/Shanghai")
	pinned := time.Date(2026, 11, 18, 10, 0, 0, 0, shLoc)
	e.srv.now = func() time.Time { return pinned }
	_ = e.st.PutSettings(ctx, map[string]string{"timezone": "Asia/Shanghai"})

	// Seed historic 2023 done item and 2027 open item for admin.
	if _, err := e.st.CreateItem(ctx, store.Item{
		Title:     "Admin Historic 2023",
		DateLocal: "2023-05-20",
		AllDay:    true,
		Status:    store.StatusDone,
	}, shLoc); err != nil {
		t.Fatal(err)
	}
	if _, err := e.st.CreateItem(ctx, store.Item{
		Title:     "Admin Future 2027",
		DateLocal: "2027-03-15",
		AllDay:    true,
		Status:    store.StatusOpen,
	}, shLoc); err != nil {
		t.Fatal(err)
	}

	// Default 3-year window (today is 2026-11-18).
	var defResp struct {
		Today        string                  `json:"today"`
		From         string                  `json:"from"`
		To           string                  `json:"to"`
		EarliestYear int                     `json:"earliest_year"`
		Almanac      []map[string]any        `json:"almanac"`
		NextHoliday  map[string]any          `json:"next_holiday"`
		TaskDays     []store.TimelineTaskDay `json:"task_days"`
	}
	e.apiJSON("GET", "/api/v2/timeline", nil, &defResp)
	if defResp.From != "2025-01-01" || defResp.To != "2027-12-31" {
		t.Fatalf("default range = %s..%s, want 2025-01-01..2027-12-31", defResp.From, defResp.To)
	}
	if defResp.EarliestYear != 2023 {
		t.Fatalf("earliest_year = %d, want 2023", defResp.EarliestYear)
	}
	if len(defResp.Almanac) == 0 {
		t.Fatal("expected almanac events in default range")
	}
	if len(defResp.TaskDays) != 1 || defResp.TaskDays[0].Date != "2027-03-15" {
		t.Fatalf("default task_days = %+v, want only 2027-03-15", defResp.TaskDays)
	}

	// Custom historic window 2023-01-01..2025-12-31.
	var histResp struct {
		From     string                  `json:"from"`
		To       string                  `json:"to"`
		TaskDays []store.TimelineTaskDay `json:"task_days"`
		Almanac  []struct {
			Date string `json:"date"`
		} `json:"almanac"`
	}
	e.apiJSON("GET", "/api/v2/timeline?from=2023-01-01&to=2025-12-31", nil, &histResp)
	if len(histResp.TaskDays) != 1 || histResp.TaskDays[0].TopTitle != "Admin Historic 2023" {
		t.Fatalf("historic task_days = %+v", histResp.TaskDays)
	}
	for _, ev := range histResp.Almanac {
		if ev.Date < "2023-01-01" || ev.Date > "2025-12-31" {
			t.Fatalf("almanac event out of bounds: %s", ev.Date)
		}
	}

	// Validation errors -> 400.
	badQueries := []string{
		"/api/v2/timeline?from=2020-01-01&to=2027-01-01", // >5 years
		"/api/v2/timeline?from=2027-01-01&to=2026-01-01", // reversed
		"/api/v2/timeline?from=bad-date&to=2026-01-01",   // malformed
		"/api/v2/timeline?from=1899-01-01&to=1900-12-31", // year out of range
	}
	for _, q := range badQueries {
		resp := e.apiCall("GET", q, nil)
		_ = resp.Body.Close()
		if resp.StatusCode != http.StatusBadRequest {
			t.Fatalf("GET %s = %d, want 400", q, resp.StatusCode)
		}
	}

	// ETag 304 support.
	r1 := e.apiCall("GET", "/api/v2/timeline", nil)
	etag := r1.Header.Get("ETag")
	_ = r1.Body.Close()
	if etag == "" {
		t.Fatal("expected ETag header on /api/v2/timeline")
	}
	req2, _ := http.NewRequest(http.MethodGet, e.ts.URL+"/api/v2/timeline", nil)
	req2.Header.Set("If-None-Match", etag)
	resp2, err := e.client.Do(req2)
	if err != nil {
		t.Fatal(err)
	}
	_ = resp2.Body.Close()
	if resp2.StatusCode != http.StatusNotModified {
		t.Fatalf("If-None-Match status = %d, want 304", resp2.StatusCode)
	}

	// Multi-user isolation: invited member must not see admin's tasks or earliest year.
	var invResp struct {
		Invite struct {
			Code string `json:"code"`
		} `json:"invite"`
	}
	e.apiJSON("POST", "/api/v2/admin/invites", map[string]any{"max_uses": 1, "expires_in_days": 7}, &invResp)
	form := url.Values{
		"code":             {invResp.Invite.Code},
		"username":         {"bobtl"},
		"display_name":     {"Bob"},
		"password":         {"bobpass123"},
		"password_confirm": {"bobpass123"},
	}
	regReq, _ := http.NewRequest(http.MethodPost, e.ts.URL+"/register", strings.NewReader(form.Encode()))
	regReq.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	regReq.Header.Set("Origin", e.ts.URL)
	noRedir := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	regResp, err := noRedir.Do(regReq)
	if err != nil {
		t.Fatal(err)
	}
	_ = regResp.Body.Close()
	if regResp.StatusCode != http.StatusFound && regResp.StatusCode != http.StatusSeeOther {
		t.Fatalf("register bob = %d, want 302/303", regResp.StatusCode)
	}
	tokReq, _ := http.NewRequest(http.MethodPost, e.ts.URL+"/api/v2/auth/token", strings.NewReader(`{"username":"bobtl","password":"bobpass123"}`))
	tokReq.Header.Set("Content-Type", "application/json")
	tokReq.Header.Set("X-Today-Client", "1")
	tokResp, err := http.DefaultClient.Do(tokReq)
	if err != nil {
		t.Fatal(err)
	}
	var tokBody struct {
		Token string `json:"token"`
	}
	_ = json.NewDecoder(tokResp.Body).Decode(&tokBody)
	_ = tokResp.Body.Close()
	if tokBody.Token == "" {
		t.Fatal("missing bob token")
	}

	bobReq, _ := http.NewRequest(http.MethodGet, e.ts.URL+"/api/v2/timeline?from=2023-01-01&to=2027-12-31", nil)
	bobReq.Header.Set("Authorization", "Bearer "+tokBody.Token)
	bobResp, err := http.DefaultClient.Do(bobReq)
	if err != nil {
		t.Fatal(err)
	}
	defer bobResp.Body.Close()
	if bobResp.StatusCode != http.StatusOK {
		t.Fatalf("bob timeline = %d, want 200", bobResp.StatusCode)
	}
	var bobData struct {
		EarliestYear int                     `json:"earliest_year"`
		TaskDays     []store.TimelineTaskDay `json:"task_days"`
	}
	if err := json.NewDecoder(bobResp.Body).Decode(&bobData); err != nil {
		t.Fatal(err)
	}
	if len(bobData.TaskDays) != 0 {
		t.Fatalf("bob saw admin tasks: %+v", bobData.TaskDays)
	}
	if bobData.EarliestYear != 2025 {
		t.Fatalf("bob earliest_year = %d, want 2025 (todayYear-1)", bobData.EarliestYear)
	}
}

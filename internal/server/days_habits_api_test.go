package server

import (
	"bytes"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/cookiejar"
	"net/url"
	"strings"
	"testing"
)

func TestDaysAndHabitsAPIFlow(t *testing.T) {
	e := newTestEnv(t)
	e.login(e.password())

	// 1. Create and list a countdown event.
	var createdDay struct {
		Event struct {
			ID string `json:"id"`
		} `json:"event"`
	}
	e.apiJSON("POST", "/api/v2/days", map[string]any{
		"title":              "春节假期",
		"kind":               "countdown",
		"target_date":        "2026-10-01",
		"repeat_rule":        "yearly",
		"pinned":             true,
		"remind_days_before": 3,
	}, &createdDay)
	if createdDay.Event.ID == "" {
		t.Fatal("missing created day event id")
	}

	var daysList struct {
		Today  string `json:"today"`
		Events []struct {
			ID string `json:"id"`
		} `json:"events"`
	}
	e.apiJSON("GET", "/api/v2/days", nil, &daysList)
	if len(daysList.Events) != 1 {
		t.Fatalf("expected 1 day event, got %d", len(daysList.Events))
	}

	// 2. Upload a minimal valid PNG via /api/v2/media and fetch it back.
	pngBytes := []byte{
		0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A,
		0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52,
		0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
		0x08, 0x06, 0x00, 0x00, 0x00, 0x1F, 0x15, 0xC4,
		0x89, 0x00, 0x00, 0x00, 0x0A, 0x49, 0x44, 0x41,
		0x54, 0x78, 0x9C, 0x63, 0x00, 0x01, 0x00, 0x00,
		0x05, 0x00, 0x01, 0x0D, 0x0A, 0x2D, 0xB4, 0x00,
		0x00, 0x00, 0x00, 0x49, 0x45, 0x4E, 0x44, 0xAE,
		0x42, 0x60, 0x82,
	}
	var mp bytes.Buffer
	mw := multipart.NewWriter(&mp)
	part, _ := mw.CreateFormFile("file", "shot.png")
	_, _ = part.Write(pngBytes)
	_ = mw.Close()

	req, err := http.NewRequest("POST", e.ts.URL+"/api/v2/media", &mp)
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Content-Type", mw.FormDataContentType())
	req.Header.Set("X-Today", "1")
	upResp, err := e.client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	upBody, _ := io.ReadAll(upResp.Body)
	_ = upResp.Body.Close()
	if upResp.StatusCode != http.StatusCreated {
		t.Fatalf("POST /api/v2/media = %d: %s", upResp.StatusCode, string(upBody))
	}
	var mediaResp struct {
		Path string `json:"path"`
		URL  string `json:"url"`
	}
	_ = json.Unmarshal(upBody, &mediaResp)
	if mediaResp.Path == "" || mediaResp.URL == "" {
		t.Fatalf("unexpected media response: %s", string(upBody))
	}

	// Reject path traversal on /api/v2/media/{name}.
	resp := e.get("/api/v2/media/..%2Ftoday.db")
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("expected 404 for traversal media path, got %d", resp.StatusCode)
	}
	_ = e.readBody(resp)

	// Valid image serves cleanly.
	resp = e.get(mediaResp.URL)
	if resp.StatusCode != http.StatusOK || resp.Header.Get("Content-Type") != "image/png" {
		t.Fatalf("GET %s = %d ct=%q", mediaResp.URL, resp.StatusCode, resp.Header.Get("Content-Type"))
	}
	_ = e.readBody(resp)

	// 3. Create habit with timed + count subprojects, check-in with photo, query stats & timeline.
	var hResp struct {
		Habit struct {
			ID          string `json:"id"`
			Subprojects []struct {
				ID string `json:"id"`
			} `json:"subprojects"`
		} `json:"habit"`
	}
	e.apiJSON("POST", "/api/v2/habits", map[string]any{
		"name": "运动",
		"subprojects": []map[string]any{
			{"name": "俯卧撑", "kind": "count", "unit": "个", "step": 20, "color": "#e67700"},
			{"name": "慢跑", "kind": "timed", "unit": "分钟", "step": 15, "color": "#2f9e44"},
		},
	}, &hResp)
	if len(hResp.Habit.Subprojects) != 2 {
		t.Fatalf("expected 2 subprojects")
	}

	var checkinResp struct {
		Logs []struct {
			ID string `json:"id"`
		} `json:"logs"`
	}
	e.apiJSON("POST", "/api/v2/habits/"+hResp.Habit.ID+"/checkin", map[string]any{
		"note":       "完成一组",
		"photo_path": mediaResp.Path,
		"entries": []map[string]any{
			{"subproject_id": hResp.Habit.Subprojects[0].ID, "value": 40},
		},
	}, &checkinResp)
	if len(checkinResp.Logs) != 1 {
		t.Fatalf("expected 1 checkin log")
	}

	// Start and stop timed subproject.
	var startResp map[string]any
	e.apiJSON("POST", "/api/v2/habits/"+hResp.Habit.ID+"/timer/start", map[string]any{
		"subproject_id": hResp.Habit.Subprojects[1].ID,
	}, &startResp)

	var stopResp struct {
		DurationSec int `json:"duration_sec"`
	}
	e.apiJSON("POST", "/api/v2/habits/"+hResp.Habit.ID+"/timer/stop", map[string]any{
		"subproject_id": hResp.Habit.Subprojects[1].ID,
		"note":          "计时完成",
	}, &stopResp)
	if stopResp.DurationSec < 1 {
		t.Fatalf("expected duration_sec >= 1, got %d", stopResp.DurationSec)
	}

	var statsResp struct {
		Days int `json:"days"`
		Logs int `json:"logs"`
	}
	e.apiJSON("GET", "/api/v2/habits/"+hResp.Habit.ID+"/stats?range=month", nil, &statsResp)
	if statsResp.Days != 1 || statsResp.Logs != 2 {
		t.Fatalf("expected 1 day / 2 logs, got %+v", statsResp)
	}

	var timelineResp struct {
		Logs []struct {
			ID       string `json:"id"`
			PhotoURL string `json:"photo_url"`
		} `json:"logs"`
	}
	e.apiJSON("GET", "/api/v2/habits/timeline", nil, &timelineResp)
	if len(timelineResp.Logs) != 2 {
		t.Fatalf("expected 2 timeline logs, got %d", len(timelineResp.Logs))
	}
}

func TestDaysHistoryAPIExportAndTenantIsolation(t *testing.T) {
	e := newTestEnv(t)
	e.login(e.password())

	// Create a countup and a recurring countdown plus a one-off countdown.
	var cuResp, recResp, onceResp struct {
		Event struct {
			ID string `json:"id"`
		} `json:"event"`
	}
	e.apiJSON("POST", "/api/v2/days", map[string]any{
		"title":       "早起打卡",
		"kind":        "countup",
		"target_date": "2026-01-01",
	}, &cuResp)
	e.apiJSON("POST", "/api/v2/days", map[string]any{
		"title":       "月度复盘",
		"kind":        "countdown",
		"target_date": "2026-01-31",
		"repeat_rule": "monthly",
	}, &recResp)
	e.apiJSON("POST", "/api/v2/days", map[string]any{
		"title":       "单次截止",
		"kind":        "countdown",
		"target_date": "2026-05-01",
		"repeat_rule": "none",
	}, &onceResp)

	// Initial history is an empty JSON array.
	var histResp struct {
		Logs []struct {
			ID           string `json:"id"`
			Kind         string `json:"kind"`
			DurationDays int    `json:"duration_days"`
		} `json:"logs"`
	}
	e.apiJSON("GET", "/api/v2/days/"+cuResp.Event.ID+"/history", nil, &histResp)
	if histResp.Logs == nil || len(histResp.Logs) != 0 {
		t.Fatalf("expected empty logs array, got %+v", histResp.Logs)
	}

	// Reset countup.
	var resetResp struct {
		Event struct {
			TargetDate       string `json:"target_date"`
			HistoryCount     int    `json:"history_count"`
			LastDurationDays int    `json:"last_duration_days"`
			LastLoggedDate   string `json:"last_logged_date"`
		} `json:"event"`
		Log struct {
			ID           string `json:"id"`
			Kind         string `json:"kind"`
			DurationDays int    `json:"duration_days"`
		} `json:"log"`
	}
	e.apiJSON("POST", "/api/v2/days/"+cuResp.Event.ID+"/reset", map[string]any{
		"date": "2026-01-11",
		"note": "睡懒觉了",
	}, &resetResp)
	if resetResp.Event.TargetDate != "2026-01-11" || resetResp.Event.HistoryCount != 1 || resetResp.Log.DurationDays != 10 {
		t.Fatalf("unexpected reset response: %+v", resetResp)
	}

	// Reject completing one-off countdown and resetting countdown (without leaking internal prefixes).
	badResp := e.apiCall("POST", "/api/v2/days/"+onceResp.Event.ID+"/complete", map[string]any{"date": "2026-05-01"})
	badBody := e.readBody(badResp)
	if badResp.StatusCode != http.StatusBadRequest || strings.Contains(badBody, "store:") || strings.Contains(badBody, "sql:") {
		t.Fatalf("unexpected bad complete response: %d %s", badResp.StatusCode, badBody)
	}
	badReset := e.apiCall("POST", "/api/v2/days/"+recResp.Event.ID+"/reset", map[string]any{"date": "2026-01-31"})
	badResetBody := e.readBody(badReset)
	if badReset.StatusCode != http.StatusBadRequest || strings.Contains(badResetBody, "store:") || strings.Contains(badResetBody, "sql:") {
		t.Fatalf("unexpected bad reset response: %d %s", badReset.StatusCode, badResetBody)
	}

	// Complete recurring monthly countdown (Jan 31 -> Feb 28).
	var compResp struct {
		Event struct {
			TargetDate   string `json:"target_date"`
			HistoryCount int    `json:"history_count"`
		} `json:"event"`
		Log struct {
			ID   string `json:"id"`
			Kind string `json:"kind"`
		} `json:"log"`
	}
	e.apiJSON("POST", "/api/v2/days/"+recResp.Event.ID+"/complete", map[string]any{
		"date": "2026-01-31",
		"note": "完成一月复盘",
	}, &compResp)
	if compResp.Event.TargetDate != "2026-02-28" || compResp.Event.HistoryCount != 1 || compResp.Log.Kind != "cycle" {
		t.Fatalf("unexpected complete response: %+v", compResp)
	}

	// Export includes days_logs.
	var exp struct {
		DaysLogs []map[string]any `json:"days_logs"`
	}
	e.apiJSON("GET", "/api/v2/account/export", nil, &exp)
	if len(exp.DaysLogs) != 2 {
		t.Fatalf("expected 2 exported days_logs, got %d", len(exp.DaysLogs))
	}

	// Tenant isolation: another user cannot read, reset, complete, or delete admin's logs.
	var invResp struct {
		Invite struct {
			Code string `json:"code"`
		} `json:"invite"`
	}
	e.apiJSON("POST", "/api/v2/admin/invites", map[string]any{
		"note":            "days isolation",
		"max_uses":        1,
		"expires_in_days": 7,
	}, &invResp)
	jar, _ := cookiejar.New(nil)
	other := &http.Client{
		Jar: jar,
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
	form := url.Values{
		"code":             {invResp.Invite.Code},
		"username":         {"bobdays"},
		"display_name":     {"Bob"},
		"password":         {"bobpass12345"},
		"password_confirm": {"bobpass12345"},
	}
	regReq, _ := http.NewRequest("POST", e.ts.URL+"/register", strings.NewReader(form.Encode()))
	regReq.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	regReq.Header.Set("Origin", e.ts.URL)
	regResp, err := other.Do(regReq)
	if err != nil {
		t.Fatal(err)
	}
	_ = regResp.Body.Close()
	if regResp.StatusCode != http.StatusFound {
		t.Fatalf("register other user = %d", regResp.StatusCode)
	}
	otherCall := func(method, path string, body string) int {
		var rdr io.Reader
		if body != "" {
			rdr = strings.NewReader(body)
		}
		req, _ := http.NewRequest(method, e.ts.URL+path, rdr)
		req.Header.Set("Origin", e.ts.URL)
		req.Header.Set("X-Today", "1")
		if body != "" {
			req.Header.Set("Content-Type", "application/json")
		}
		resp, err := other.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		_ = resp.Body.Close()
		return resp.StatusCode
	}
	if code := otherCall("GET", "/api/v2/days/"+cuResp.Event.ID+"/history", ""); code != http.StatusNotFound {
		t.Fatalf("expected 404 reading admin history, got %d", code)
	}
	if code := otherCall("POST", "/api/v2/days/"+cuResp.Event.ID+"/reset", `{"date":"2026-01-20"}`); code != http.StatusNotFound {
		t.Fatalf("expected 404 resetting admin countup, got %d", code)
	}
	if code := otherCall("POST", "/api/v2/days/"+recResp.Event.ID+"/complete", `{"date":"2026-02-28"}`); code != http.StatusNotFound {
		t.Fatalf("expected 404 completing admin countdown, got %d", code)
	}
	if code := otherCall("DELETE", "/api/v2/days/"+cuResp.Event.ID+"/history/"+resetResp.Log.ID, ""); code != http.StatusNotFound {
		t.Fatalf("expected 404 deleting admin log, got %d", code)
	}

	// Admin deletes single log, then missing log returns 404.
	var delResp struct {
		OK bool `json:"ok"`
	}
	e.apiJSON("DELETE", "/api/v2/days/"+cuResp.Event.ID+"/history/"+resetResp.Log.ID, nil, &delResp)
	if !delResp.OK {
		t.Fatal("expected ok=true deleting log")
	}
	missResp := e.apiCall("DELETE", "/api/v2/days/"+cuResp.Event.ID+"/history/"+resetResp.Log.ID, nil)
	_ = e.readBody(missResp)
	if missResp.StatusCode != http.StatusNotFound {
		t.Fatalf("expected 404 deleting missing log, got %d", missResp.StatusCode)
	}
}

package server

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestLoginAndRegisterBilingual(t *testing.T) {
	e := newTestEnv(t)

	// Default stays Chinese.
	resp, err := http.Get(e.ts.URL + "/login")
	if err != nil {
		t.Fatalf("GET /login: %v", err)
	}
	bodyZH, _ := io.ReadAll(resp.Body)
	resp.Body.Close()
	if !strings.Contains(string(bodyZH), `<html lang="zh-CN">`) || !strings.Contains(string(bodyZH), "登录密码") {
		t.Fatalf("expected default Chinese login page, got: %s", bodyZH)
	}
	if !strings.Contains(string(bodyZH), `lang-switch`) {
		t.Fatalf("expected language toggle on login page")
	}

	// ?lang=en renders English and persists today_lang cookie.
	resp, err = http.Get(e.ts.URL + "/login?lang=en")
	if err != nil {
		t.Fatalf("GET /login?lang=en: %v", err)
	}
	bodyEN, _ := io.ReadAll(resp.Body)
	resp.Body.Close()
	sEN := string(bodyEN)
	if !strings.Contains(sEN, `<html lang="en">`) || !strings.Contains(sEN, "Username") || !strings.Contains(sEN, "Sign in") {
		t.Fatalf("expected English login page, got: %s", sEN)
	}
	var foundCookie bool
	for _, c := range resp.Cookies() {
		if c.Name == "today_lang" && c.Value == "en" {
			foundCookie = true
		}
	}
	if !foundCookie {
		t.Fatalf("expected today_lang=en cookie on /login?lang=en")
	}

	// Register page in English.
	resp, err = http.Get(e.ts.URL + "/register?lang=en")
	if err != nil {
		t.Fatalf("GET /register?lang=en: %v", err)
	}
	regEN, _ := io.ReadAll(resp.Body)
	resp.Body.Close()
	if !strings.Contains(string(regEN), `<html lang="en">`) || !strings.Contains(string(regEN), "Invite code") || !strings.Contains(string(regEN), "Create account") {
		t.Fatalf("expected English register page, got: %s", regEN)
	}
}

func TestManifestBilingualShortcuts(t *testing.T) {
	e := newTestEnv(t)

	req, _ := http.NewRequest(http.MethodGet, e.ts.URL+"/manifest.webmanifest", nil)
	req.Header.Set("Accept-Language", "en-US,en;q=0.9")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("GET /manifest.webmanifest: %v", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("status = %d, want 200", resp.StatusCode)
	}
	if cc := resp.Header.Get("Cache-Control"); !strings.Contains(cc, "no-store") {
		t.Fatalf("expected no-store Cache-Control, got %q", cc)
	}
	var m map[string]any
	if err := json.NewDecoder(resp.Body).Decode(&m); err != nil {
		t.Fatalf("decode manifest: %v", err)
	}
	if _, has := m["theme_color"]; has {
		t.Fatalf("manifest must not include theme_color")
	}
	if _, has := m["orientation"]; has {
		t.Fatalf("manifest must not include orientation")
	}
	if desc, _ := m["description"].(string); !strings.Contains(desc, "Daily tasks") {
		t.Fatalf("expected English description, got %q", desc)
	}
	shortcuts, _ := m["shortcuts"].([]any)
	if len(shortcuts) != 4 {
		t.Fatalf("expected 4 shortcuts, got %d", len(shortcuts))
	}
	want := []string{"New Task", "Inbox", "Habits", "Calendar"}
	for i, w := range want {
		sc, _ := shortcuts[i].(map[string]any)
		if sc["name"] != w {
			t.Fatalf("shortcut[%d].name = %v, want %q", i, sc["name"], w)
		}
	}
}

func TestQuickAddEnglish(t *testing.T) {
	loc := time.FixedZone("CST", 8*3600)
	now := time.Date(2026, 4, 15, 9, 0, 0, 0, loc) // Wednesday

	cases := []struct {
		in    string
		title string
		date  string
		clock string
		rrule string
	}{
		{"Standup today 10am", "Standup", "2026-04-15", "10:00", ""},
		{"Call Alex tomorrow 3pm", "Call Alex", "2026-04-16", "15:00", ""},
		{"Dentist next week", "Dentist", "2026-04-22", "", ""},
		{"Review daily", "Review", "", "", "FREQ=DAILY"},
		{"Water plants every day", "Water plants", "", "", "FREQ=DAILY"},
		{"Check mail weekdays", "Check mail", "", "", "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR"},
		{"Laundry weekends", "Laundry", "", "", "FREQ=WEEKLY;BYDAY=SA,SU"},
		{"Sync every monday 10am", "Sync", "", "10:00", "FREQ=WEEKLY;BYDAY=MO"},
		{"Demo every fri 3:30pm", "Demo", "", "15:30", "FREQ=WEEKLY;BYDAY=FR"},
		{"Team meeting in Amsterdam", "Team meeting in Amsterdam", "", "", ""},
		{"Check camera sample", "Check camera sample", "", "", ""},
	}
	for _, tc := range cases {
		got := ParseQuickAdd(tc.in, now, loc)
		if got.Title != tc.title || got.Date != tc.date || got.Time != tc.clock || got.RRule != tc.rrule {
			t.Errorf("ParseQuickAdd(%q) = {title:%q date:%q time:%q rrule:%q}, want {title:%q date:%q time:%q rrule:%q}",
				tc.in, got.Title, got.Date, got.Time, got.RRule, tc.title, tc.date, tc.clock, tc.rrule)
		}
	}
}

func TestLanguageSettingAndETagIsolation(t *testing.T) {
	e := newTestEnv(t)
	e.login(e.password())

	// Invalid language returns 400.
	req, _ := http.NewRequest(http.MethodPatch, e.ts.URL+"/api/v2/settings", bytes.NewBufferString(`{"language":"xx"}`))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Origin", e.ts.URL)
	resp := e.do(req)
	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("invalid language status = %d, want 400", resp.StatusCode)
	}

	// ETag differs across Accept-Language headers when user setting is "system".
	rZH, _ := http.NewRequest(http.MethodGet, e.ts.URL+"/api/v2/account", nil)
	rZH.Header.Set("Accept-Language", "zh-CN")
	respZH := e.do(rZH)
	etagZH := respZH.Header.Get("ETag")

	rEN, _ := http.NewRequest(http.MethodGet, e.ts.URL+"/api/v2/account", nil)
	rEN.Header.Set("Accept-Language", "en-US")
	respEN := e.do(rEN)
	etagEN := respEN.Header.Get("ETag")

	if etagZH == "" || etagEN == "" || etagZH == etagEN {
		t.Fatalf("expected distinct ETags for zh vs en, got zh=%q en=%q", etagZH, etagEN)
	}

	// Explicit language="en" persists and surfaces in /api/v2/account.
	req, _ = http.NewRequest(http.MethodPatch, e.ts.URL+"/api/v2/settings", bytes.NewBufferString(`{"language":"en"}`))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Origin", e.ts.URL)
	resp = e.do(req)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("PATCH language=en status = %d, want 200", resp.StatusCode)
	}

	accResp := e.get("/api/v2/account")
	var acc map[string]any
	if err := json.NewDecoder(accResp.Body).Decode(&acc); err != nil {
		t.Fatalf("decode account: %v", err)
	}
	if acc["language"] != "en" {
		t.Fatalf("account.language = %v, want %q", acc["language"], "en")
	}

	// Verify backupWhereLabel EN directly.
	if got := backupWhereLabel(true, "en"); got != "iCloud" {
		t.Fatalf("backupWhereLabel(true, en) = %q, want iCloud", got)
	}
	if got := backupWhereLabel(false, "en"); got != "Server" && got != "Local" {
		t.Fatalf("backupWhereLabel(false, en) = %q, want Server or Local", got)
	}
	// Sanity check reqLang with today_lang cookie.
	reqCookie := httptest.NewRequest(http.MethodGet, "/login", nil)
	reqCookie.AddCookie(&http.Cookie{Name: "today_lang", Value: "en"})
	if got := e.srv.reqLang(reqCookie, nil); got != "en" {
		t.Fatalf("reqLang(cookie=en) = %q, want en", got)
	}
}

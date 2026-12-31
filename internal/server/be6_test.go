package server

import (
	"bytes"
	"context"
	"crypto/ecdh"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"today/internal/push"
	"today/internal/store"
)

func TestVersionReadsBuildIDFileAndManifestOmitsOrientation(t *testing.T) {
	dir := t.TempDir()
	_ = os.WriteFile(filepath.Join(dir, "index.html"), []byte("<!doctype html>"), 0o644)
	_ = os.WriteFile(filepath.Join(dir, "build-id.txt"), []byte("vite-build-abc123\n"), 0o644)
	t.Setenv("TODAY_WEB_DIST", dir)

	e := newTestEnv(t)
	resp := e.get("/api/version")
	raw := e.readBody(resp)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("/api/version = %d", resp.StatusCode)
	}
	var ver map[string]string
	if err := json.Unmarshal([]byte(raw), &ver); err != nil {
		t.Fatal(err)
	}
	if ver["build_id"] != "vite-build-abc123" {
		t.Fatalf("build_id = %q, want vite-build-abc123", ver["build_id"])
	}

	mresp := e.get("/manifest.webmanifest")
	mraw := e.readBody(mresp)
	if strings.Contains(mraw, "orientation") {
		t.Fatalf("manifest must not lock orientation: %s", mraw)
	}
}

func TestPushScopesOverdueAndDeviceAlerts(t *testing.T) {
	e := newTestEnv(t)
	e.login(e.password())
	ctx := context.Background()

	var mu sync.Mutex
	var hits []string
	fakePush := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		hits = append(hits, r.URL.Path)
		mu.Unlock()
		w.WriteHeader(http.StatusCreated)
	}))
	defer fakePush.Close()

	kp, err := e.srv.ensureVAPIDKeys(ctx)
	if err != nil {
		t.Fatal(err)
	}
	e.srv.pushSender = &push.Sender{
		Keys:      kp,
		Subject:   "https://today.example.com",
		HTTP:      fakePush.Client(),
		AllowHTTP: true,
	}

	mkSub := func(path string, scopes []string) {
		uaPriv, _ := ecdh.P256().GenerateKey(rand.Reader)
		p256dh := base64.RawURLEncoding.EncodeToString(uaPriv.PublicKey().Bytes())
		auth := base64.RawURLEncoding.EncodeToString(bytes.Repeat([]byte{0x42}, 16))
		if _, err := e.st.UpsertPushSubscription(ctx, store.PushSubscription{
			Endpoint: fakePush.URL + path,
			P256DH:   p256dh,
			Auth:     auth,
			Scopes:   scopes,
		}); err != nil {
			t.Fatal(err)
		}
	}
	mkSub("/legacy-rem", []string{"reminders"})
	mkSub("/overdue", []string{"overdue"})
	mkSub("/device", []string{"device"})

	// Create one overdue open item (yesterday).
	yesterday := e.st.Now().AddDate(0, 0, -1).Format(store.DateLayout)
	if _, err := e.st.CreateItem(ctx, store.Item{
		Title: "逾期事项", DateLocal: yesterday, AllDay: true,
	}, time.UTC); err != nil {
		t.Fatal(err)
	}

	// Create one offline + low battery device.
	if _, err := e.st.CreateDevice(ctx, "board1", "客厅屏", "hash-placeholder"); err != nil {
		t.Fatal(err)
	}
	baseNow := e.st.Now()
	e.st.SetNow(func() time.Time { return baseNow.Add(-10 * time.Minute) })
	if err := e.st.TouchDevice(ctx, "board1", 2700); err != nil {
		t.Fatal(err)
	}
	e.st.SetNow(func() time.Time { return baseNow })

	// Reminder due item.
	due := baseNow.Add(-1 * time.Minute)
	if _, err := e.st.CreateItem(ctx, store.Item{
		Title: "提醒事项", DateLocal: baseNow.Format(store.DateLayout), AllDay: true, ReminderAt: &due,
	}, time.UTC); err != nil {
		t.Fatal(err)
	}

	e.srv.dispatchAllPushAlerts(ctx)
	mu.Lock()
	firstHits := append([]string(nil), hits...)
	hits = nil
	mu.Unlock()

	joined := strings.Join(firstHits, ",")
	for _, want := range []string{"/legacy-rem", "/overdue", "/device"} {
		if !strings.Contains(joined, want) {
			t.Fatalf("missing push to %s in %v", want, firstHits)
		}
	}
	// Second pass must deduplicate overdue (same day) and device (same offline/low_battery).
	e.srv.dispatchAllPushAlerts(ctx)
	mu.Lock()
	secondHits := append([]string(nil), hits...)
	mu.Unlock()
	if len(secondHits) != 0 {
		t.Fatalf("expected deduplicated second dispatch, got %v", secondHits)
	}

	// Recover device online and battery >= 25%: clears state cleanly.
	if err := e.st.TouchDevice(ctx, "board1", 3900); err != nil {
		t.Fatal(err)
	}
	e.srv.dispatchDeviceAlerts(ctx)
	rawState, _ := e.st.Setting(ctx, "push_device_alert_state")
	if strings.Contains(rawState, "board1:") {
		t.Fatalf("expected recovered device alert state cleared, got %s", rawState)
	}
}

func TestQuickAddCategoryPriorityAndCalendarLunar(t *testing.T) {
	loc, _ := time.LoadLocation("Asia/Shanghai")
	now := time.Date(2026, 12, 22, 9, 0, 0, 0, loc)
	got := ParseQuickAdd("明天 10:00 写方案 #工作 !重要 !紧急", now, loc)
	if got.Category != "工作" {
		t.Fatalf("category = %q, want 工作", got.Category)
	}
	if !got.Important || !got.Urgent || got.Priority != 2 {
		t.Fatalf("priority/flags = %d/%v/%v, want 2/true/true", got.Priority, got.Important, got.Urgent)
	}
	if got.Title != "写方案" {
		t.Fatalf("title = %q, want 写方案", got.Title)
	}

	e := newTestEnv(t)
	e.login(e.password())
	cat, err := e.st.SaveCategory(context.Background(), "", "工作")
	if err != nil {
		t.Fatal(err)
	}
	created, err := e.srv.Service().CreateItem(context.Background(), ItemInput{Raw: "交周报 #工作 !高"})
	if err != nil {
		t.Fatal(err)
	}
	if created.CategoryID != cat.ID || created.Priority != 3 || !created.Important || !created.Urgent {
		t.Fatalf("created = %+v", created)
	}

	// Winter solstice 2026-12-22 should carry short lunar label.
	var cal struct {
		Days []struct {
			Date  string `json:"date"`
			Lunar string `json:"lunar"`
		} `json:"days"`
	}
	e.apiJSON("GET", "/api/v2/calendar?start=2026-12-21&end=2026-12-22", nil, &cal)
	if len(cal.Days) != 2 || cal.Days[0].Lunar == "" || cal.Days[1].Lunar != "冬至" {
		t.Fatalf("calendar lunar = %+v", cal.Days)
	}
}

func TestManageV2Endpoints(t *testing.T) {
	e := newTestEnv(t)
	e.login(e.password())

	// Add device via POST /api/v2/devices/pair (no code -> create + mint token).
	var paired struct {
		Device store.Device `json:"device"`
		Token  string       `json:"token"`
		Lines  []string     `json:"lines"`
	}
	e.apiJSON("POST", "/api/v2/devices/pair", map[string]string{"id": "desk1", "name": "桌面屏"}, &paired)
	if paired.Device.ID != "desk1" || paired.Token == "" || len(paired.Lines) == 0 {
		t.Fatalf("pair = %+v", paired)
	}

	// PATCH rename & theme.
	var patched struct {
		Device         store.Device `json:"device"`
		EffectiveTheme string       `json:"effective_theme"`
	}
	e.apiJSON("PATCH", "/api/v2/devices/desk1", map[string]string{"name": "书房屏", "theme": "swiss-clock"}, &patched)
	if patched.Device.Name != "书房屏" || patched.EffectiveTheme != "swiss-clock" {
		t.Fatalf("patch = %+v", patched)
	}

	// Preview PNG.
	resp := e.get("/api/v2/devices/preview.png?theme=swiss-clock&scale=1")
	pngBytes := e.readBody(resp)
	if resp.StatusCode != http.StatusOK || !strings.HasPrefix(resp.Header.Get("Content-Type"), "image/png") || len(pngBytes) < 100 {
		t.Fatalf("preview.png = %d ct=%q len=%d", resp.StatusCode, resp.Header.Get("Content-Type"), len(pngBytes))
	}

	// Reset & sound & setup.
	e.apiJSON("POST", "/api/v2/devices/desk1/sound", map[string]any{}, nil)
	e.apiJSON("POST", "/api/v2/devices/desk1/reset", map[string]any{}, nil)
	var setup map[string]any
	e.apiJSON("GET", "/api/v2/devices/setup", nil, &setup)
	if setup["devices_count"].(float64) < 1 {
		t.Fatalf("setup = %+v", setup)
	}

	// Delete (revoke).
	e.apiJSON("DELETE", "/api/v2/devices/desk1", nil, nil)

	// Export full backup tar.gz archive (root + member DBs + media).
	expResp := e.get("/api/v2/backup/export")
	expBody := e.readBody(expResp)
	if expResp.StatusCode != http.StatusOK || !strings.HasPrefix(expResp.Header.Get("Content-Type"), "application/gzip") ||
		len(expBody) < 2 || expBody[0] != 0x1f || expBody[1] != 0x8b {
		t.Fatalf("backup/export = %d ct=%q len=%d", expResp.StatusCode, expResp.Header.Get("Content-Type"), len(expBody))
	}
}

func TestUIStyleSettingsAndManifest(t *testing.T) {
	e := newTestEnv(t)
	e.login(e.password())

	// Default value is slate.
	var got struct {
		Settings map[string]string `json:"settings"`
	}
	e.apiJSON("GET", "/api/v2/settings", nil, &got)
	if got.Settings["ui_style"] != "slate" {
		t.Fatalf("default ui_style = %q, want slate", got.Settings["ui_style"])
	}

	// Accept active styles and normalize legacy styles without 400.
	for _, tc := range []struct{ in, want string }{
		{"graphite", "graphite"},
		{"slate", "slate"},
		{"obsidian", "graphite"},
		{"paper", "slate"},
		{"air", "slate"},
		{"plonk", "slate"},
	} {
		resp := e.apiCall("PATCH", "/api/v2/settings", map[string]string{"ui_style": tc.in})
		body := e.readBody(resp)
		if resp.StatusCode != http.StatusOK {
			t.Fatalf("PATCH ui_style=%q = %d body=%s", tc.in, resp.StatusCode, body)
		}
		e.apiJSON("GET", "/api/v2/settings", nil, &got)
		if got.Settings["ui_style"] != tc.want {
			t.Fatalf("GET ui_style after %q = %q, want %q", tc.in, got.Settings["ui_style"], tc.want)
		}
	}

	// Reject invalid style with 400 and Chinese error.
	bad := e.apiCall("PATCH", "/api/v2/settings", map[string]string{"ui_style": "neon"})
	badBody := e.readBody(bad)
	if bad.StatusCode != http.StatusBadRequest || !strings.Contains(badBody, "界面主题只能是") {
		t.Fatalf("invalid ui_style = %d body=%s", bad.StatusCode, badBody)
	}

	// Dynamic manifest background_color tracks today_ui_style cookie.
	cases := []struct {
		cookie string
		wantBG string
	}{
		{"", "#e7e9ee"},
		{"slate", "#e7e9ee"},
		{"graphite", "#101217"},
		{"plonk", "#e7e9ee"},
		{"obsidian", "#101217"},
		{"paper", "#e7e9ee"},
		{"air", "#e7e9ee"},
		{"unknown", "#e7e9ee"},
	}
	for _, tc := range cases {
		req, _ := http.NewRequest(http.MethodGet, e.ts.URL+"/manifest.webmanifest", nil)
		if tc.cookie != "" {
			req.AddCookie(&http.Cookie{Name: "today_ui_style", Value: tc.cookie})
		}
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		raw := e.readBody(resp)
		if resp.StatusCode != http.StatusOK {
			t.Fatalf("manifest(%q) = %d", tc.cookie, resp.StatusCode)
		}
		if strings.Contains(raw, "theme_color") || strings.Contains(raw, "orientation") {
			t.Fatalf("manifest(%q) leaked forbidden field: %s", tc.cookie, raw)
		}
		var mDoc struct {
			Shortcuts []struct {
				Name      string `json:"name"`
				ShortName string `json:"short_name"`
				URL       string `json:"url"`
				Icons     []struct {
					Src   string `json:"src"`
					Sizes string `json:"sizes"`
					Type  string `json:"type"`
				} `json:"icons"`
			} `json:"shortcuts"`
			ShareTarget struct {
				Action string            `json:"action"`
				Method string            `json:"method"`
				Params map[string]string `json:"params"`
			} `json:"share_target"`
		}
		if err := json.Unmarshal([]byte(raw), &mDoc); err != nil {
			t.Fatalf("manifest(%q) unmarshal: %v", tc.cookie, err)
		}
		if len(mDoc.Shortcuts) != 4 ||
			mDoc.Shortcuts[0].URL != "/?new=1" ||
			mDoc.Shortcuts[1].URL != "/inbox" ||
			mDoc.Shortcuts[2].URL != "/habits" ||
			mDoc.Shortcuts[3].URL != "/calendar" {
			t.Fatalf("manifest(%q) unexpected shortcuts: %+v", tc.cookie, mDoc.Shortcuts)
		}
		if mDoc.ShareTarget.Action != "/" || mDoc.ShareTarget.Method != "GET" ||
			mDoc.ShareTarget.Params["title"] != "share_title" ||
			mDoc.ShareTarget.Params["text"] != "share_text" ||
			mDoc.ShareTarget.Params["url"] != "share_url" {
			t.Fatalf("manifest(%q) unexpected share_target: %+v", tc.cookie, mDoc.ShareTarget)
		}
		if cc := resp.Header.Get("Cache-Control"); cc != "no-cache, no-store, must-revalidate" {
			t.Fatalf("manifest Cache-Control = %q", cc)
		}
		if vary := resp.Header.Get("Vary"); !strings.Contains(vary, "Cookie") || !strings.Contains(vary, "Accept-Language") {
			t.Fatalf("manifest Vary = %q", vary)
		}
		var m map[string]any
		if err := json.Unmarshal([]byte(raw), &m); err != nil {
			t.Fatal(err)
		}
		if m["background_color"] != tc.wantBG {
			t.Fatalf("manifest(%q) background_color = %v, want %s", tc.cookie, m["background_color"], tc.wantBG)
		}
	}
}

func TestFormatWeatherLineNoOrphanDot(t *testing.T) {
	cases := []struct {
		city, summary, want string
	}{
		{"", "", ""},
		{"北京", "", ""},
		{"", "晴·2级·1~8°C", "晴·2级·1~8°C"},
		{"北京", "晴·2级·1~8°C", "北京·晴·2级·1~8°C"},
		{"北京·", "·晴·2级·1~8°C·", "北京·晴·2级·1~8°C"},
	}
	for _, c := range cases {
		if got := formatWeatherLine(c.city, c.summary); got != c.want {
			t.Errorf("formatWeatherLine(%q, %q) = %q, want %q", c.city, c.summary, got, c.want)
		}
	}
}

func TestUIStyleLightDarkPairingAndDarkManifest(t *testing.T) {
	e := newTestEnv(t)
	e.login(e.password())

	var got struct {
		Settings map[string]string `json:"settings"`
	}
	e.apiJSON("GET", "/api/v2/settings", nil, &got)
	if got.Settings["ui_style_light"] != "slate" || got.Settings["ui_style_dark"] != "graphite" {
		t.Fatalf("default paired styles = %q / %q", got.Settings["ui_style_light"], got.Settings["ui_style_dark"])
	}

	// Valid pairing updates (active + legacy) and theme modes.
	for _, body := range []map[string]string{
		{"ui_style_light": "slate"},
		{"ui_style_light": "paper"},
		{"ui_style_light": "air"},
		{"ui_style_dark": "graphite"},
		{"ui_style_dark": "obsidian"},
		{"ui_style_dark": "plonk"},
		{"theme": "fixed"},
		{"theme": "system"},
		{"theme": "light"},
		{"theme": "dark"},
	} {
		resp := e.apiCall("PATCH", "/api/v2/settings", body)
		raw := e.readBody(resp)
		if resp.StatusCode != http.StatusOK {
			t.Fatalf("PATCH %v = %d body=%s", body, resp.StatusCode, raw)
		}
	}
	// apiTheme accepts legacy "fixed".
	tresp := e.apiCall("PUT", "/api/v2/account/theme", map[string]string{"theme": "fixed"})
	traw := e.readBody(tresp)
	if tresp.StatusCode != http.StatusOK {
		t.Fatalf("PUT /api/v2/account/theme fixed = %d body=%s", tresp.StatusCode, traw)
	}

	// ui_style_light rejects dark-only styles; ui_style_dark rejects invalid value.
	for _, darkOnly := range []string{"graphite", "obsidian"} {
		badLight := e.apiCall("PATCH", "/api/v2/settings", map[string]string{"ui_style_light": darkOnly})
		if _ = e.readBody(badLight); badLight.StatusCode != http.StatusBadRequest {
			t.Fatalf("PATCH ui_style_light=%s = %d, want 400", darkOnly, badLight.StatusCode)
		}
	}
	badDark := e.apiCall("PATCH", "/api/v2/settings", map[string]string{"ui_style_dark": "neon"})
	if _ = e.readBody(badDark); badDark.StatusCode != http.StatusBadRequest {
		t.Fatalf("PATCH ui_style_dark=neon = %d, want 400", badDark.StatusCode)
	}

	// Dark manifest backgrounds when today_ui_dark=1 align to Graphite (#101217).
	for _, tc := range []struct{ style, want string }{
		{"slate", "#101217"},
		{"graphite", "#101217"},
		{"plonk", "#101217"},
		{"paper", "#101217"},
		{"air", "#101217"},
		{"obsidian", "#101217"},
	} {
		req, _ := http.NewRequest(http.MethodGet, e.ts.URL+"/manifest.webmanifest", nil)
		req.AddCookie(&http.Cookie{Name: "today_ui_style", Value: tc.style})
		req.AddCookie(&http.Cookie{Name: "today_ui_dark", Value: "1"})
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		raw := e.readBody(resp)
		var m map[string]any
		if err := json.Unmarshal([]byte(raw), &m); err != nil {
			t.Fatal(err)
		}
		if m["background_color"] != tc.want {
			t.Fatalf("dark manifest(%q) = %v, want %s", tc.style, m["background_color"], tc.want)
		}
	}
}

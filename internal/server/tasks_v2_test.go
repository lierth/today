package server

import (
	"bytes"
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/ecdh"
	"crypto/hkdf"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"today/internal/frame"
	"today/internal/push"
	"today/internal/store"
)

func TestAPIV2InboxMatrixCalendarTagsSubtasks(t *testing.T) {
	e := newTestEnv(t)
	e.login(e.password())

	// Tags CRUD.
	var tag struct {
		ID    string `json:"id"`
		Name  string `json:"name"`
		Color string `json:"color"`
	}
	e.apiJSON("POST", "/api/v2/tags", map[string]string{"name": "工作", "color": "#c84b2c"}, &tag)
	if tag.ID == "" || tag.Name != "工作" {
		t.Fatalf("created tag = %+v", tag)
	}
	e.apiJSON("PATCH", "/api/v2/tags/"+tag.ID, map[string]string{"name": "重要工作", "color": "#255d8f"}, &tag)
	if tag.Name != "重要工作" {
		t.Fatalf("updated tag = %+v", tag)
	}

	// Create inbox item with priority, quadrant flags, reminder, and tag.
	rem := time.Date(2026, 11, 19, 10, 30, 0, 0, time.UTC).Format(time.RFC3339)
	var inboxItem store.Item
	e.apiJSON("POST", "/api/v2/items", map[string]any{
		"title":       "整理方案",
		"inbox":       true,
		"priority":    3,
		"important":   true,
		"urgent":      true,
		"reminder_at": rem,
		"tags":        []string{tag.ID},
	}, &inboxItem)
	if !inboxItem.Inbox || inboxItem.DateLocal != "" || inboxItem.Priority != 3 || len(inboxItem.Tags) != 1 {
		t.Fatalf("inboxItem = %+v", inboxItem)
	}

	var inboxResp struct {
		Items []store.Item `json:"items"`
	}
	e.apiJSON("GET", "/api/v2/inbox", nil, &inboxResp)
	if len(inboxResp.Items) != 1 || inboxResp.Items[0].ID != inboxItem.ID {
		t.Fatalf("inbox = %+v", inboxResp.Items)
	}

	// Subtasks CRUD and returned on item GET.
	var sub store.Subtask
	e.apiJSON("POST", "/api/v2/items/"+inboxItem.ID+"/subtasks", map[string]any{"title": "写提纲"}, &sub)
	if sub.ID == "" || sub.Done {
		t.Fatalf("subtask = %+v", sub)
	}
	e.apiJSON("PATCH", "/api/v2/items/"+inboxItem.ID+"/subtasks/"+sub.ID, map[string]any{"done": true}, &sub)
	if !sub.Done {
		t.Fatalf("subtask not marked done: %+v", sub)
	}
	var fetched store.Item
	e.apiJSON("GET", "/api/v2/items/"+inboxItem.ID, nil, &fetched)
	if len(fetched.Subtasks) != 1 || !fetched.Subtasks[0].Done || len(fetched.Tags) != 1 {
		t.Fatalf("fetched item missing subtasks/tags: %+v", fetched)
	}

	// Matrix quadrants.
	e.apiJSON("POST", "/api/v2/items", map[string]any{"title": "Q2计划", "date": "2026-11-19", "important": true, "urgent": false}, nil)
	e.apiJSON("POST", "/api/v2/items", map[string]any{"title": "Q3琐事", "date": "2026-11-20", "important": false, "urgent": true}, nil)
	var q4 store.Item
	e.apiJSON("POST", "/api/v2/items", map[string]any{"title": "Q4闲事", "date": "2026-11-20"}, &q4)
	e.apiJSON("POST", "/api/v2/items/"+q4.ID+"/status", map[string]any{"status": "done"}, nil)

	var mat store.Matrix
	e.apiJSON("GET", "/api/v2/matrix?include_done=0", nil, &mat)
	if len(mat.Q1) != 1 || len(mat.Q2) != 1 || len(mat.Q3) != 1 || len(mat.Q4) != 0 {
		t.Fatalf("matrix open = q1:%d q2:%d q3:%d q4:%d", len(mat.Q1), len(mat.Q2), len(mat.Q3), len(mat.Q4))
	}
	e.apiJSON("GET", "/api/v2/matrix?include_done=1", nil, &mat)
	if len(mat.Q4) != 1 {
		t.Fatalf("matrix include_done q4 = %d, want 1", len(mat.Q4))
	}

	// Calendar query.
	var cal struct {
		Days []struct {
			Date  string       `json:"date"`
			Items []store.Item `json:"items"`
		} `json:"days"`
	}
	e.apiJSON("GET", "/api/v2/calendar?start=2026-11-19&end=2026-11-20", nil, &cal)
	if len(cal.Days) != 2 || len(cal.Days[0].Items) != 1 || len(cal.Days[1].Items) != 2 {
		t.Fatalf("calendar = %+v", cal.Days)
	}
	resp := e.apiCall("GET", "/api/v2/calendar?start=2026-11-20&end=2026-11-19", nil)
	resp.Body.Close()
	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("reversed calendar = %d, want 400", resp.StatusCode)
	}

	// Calendar metadata: solar term, festival, and statutory holiday.
	var metaCal struct {
		Days []struct {
			Date        string `json:"date"`
			Lunar       string `json:"lunar"`
			LunarLabel  string `json:"lunar_label"`
			LunarDay    string `json:"lunar_day"`
			SolarTerm   string `json:"solar_term"`
			Festival    string `json:"festival"`
			HolidayName string `json:"holiday_name"`
			HolidayKind string `json:"holiday_kind"`
		} `json:"days"`
	}
	e.apiJSON("GET", "/api/v2/calendar?start=2027-01-01&end=2027-01-05", nil, &metaCal)
	if len(metaCal.Days) != 5 {
		t.Fatalf("metaCal days = %d, want 5", len(metaCal.Days))
	}
	if metaCal.Days[0].Festival != "元旦" || metaCal.Days[0].HolidayKind != "off" || metaCal.Days[0].HolidayName != "元旦节" || metaCal.Days[0].Lunar != "元旦" {
		t.Fatalf("2027-01-01 meta = %+v", metaCal.Days[0])
	}
	if metaCal.Days[4].SolarTerm != "小寒" || metaCal.Days[4].Lunar != "小寒" {
		t.Fatalf("2027-01-05 meta = %+v", metaCal.Days[4])
	}

	// Annual almanac endpoint and cache header.
	almResp := e.apiCall("GET", "/api/v2/calendar/almanac?year=2027", nil)
	if almResp.StatusCode != http.StatusOK {
		t.Fatalf("almanac status = %d, want 200", almResp.StatusCode)
	}
	if cc := almResp.Header.Get("Cache-Control"); cc != "private, max-age=3600" {
		t.Fatalf("almanac Cache-Control = %q", cc)
	}
	var alm struct {
		Year   int                  `json:"year"`
		From   string               `json:"from"`
		To     string               `json:"to"`
		Events []frame.AlmanacEvent `json:"events"`
	}
	if err := json.NewDecoder(almResp.Body).Decode(&alm); err != nil {
		almResp.Body.Close()
		t.Fatal(err)
	}
	almResp.Body.Close()
	if alm.Year != 2027 || alm.From != "2026-12-15" || alm.To != "2027-12-31" || len(alm.Events) < 30 {
		t.Fatalf("unexpected almanac = year:%d from:%s to:%s events:%d", alm.Year, alm.From, alm.To, len(alm.Events))
	}
	badAlm := e.apiCall("GET", "/api/v2/calendar/almanac?year=1800", nil)
	badAlm.Body.Close()
	if badAlm.StatusCode != http.StatusBadRequest {
		t.Fatalf("invalid almanac year = %d, want 400", badAlm.StatusCode)
	}

	// Changing reminder_at clears reminder_sent_at.
	sentAt := time.Date(2026, 11, 19, 10, 31, 0, 0, time.UTC)
	if err := e.st.MarkReminderSent(t.Context(), inboxItem.ID, *inboxItem.ReminderAt, sentAt); err != nil {
		t.Fatal(err)
	}
	newRem := time.Date(2026, 11, 19, 11, 0, 0, 0, time.UTC).Format(time.RFC3339)
	var patched struct{ Item store.Item }
	e.apiJSON("PATCH", "/api/v2/items/"+inboxItem.ID, map[string]any{"reminder_at": newRem}, &patched)
	if patched.Item.ReminderSentAt != nil {
		t.Fatalf("reminder_sent_at should be cleared when reminder_at changes: %v", patched.Item.ReminderSentAt)
	}

	// Delete subtask and tag.
	e.apiJSON("DELETE", "/api/v2/items/"+inboxItem.ID+"/subtasks/"+sub.ID, nil, nil)
	e.apiJSON("DELETE", "/api/v2/tags/"+tag.ID, nil, nil)
	var afterDelete store.Item
	e.apiJSON("GET", "/api/v2/items/"+inboxItem.ID, nil, &afterDelete)
	if len(afterDelete.Subtasks) != 0 || len(afterDelete.Tags) != 0 {
		t.Fatalf("expected empty subtasks and tags after delete: %+v", afterDelete)
	}
}

func TestDeviceThemeV1AndV2(t *testing.T) {
	e := newTestEnv(t)
	ctx := context.Background()
	if _, err := e.st.EnsureDevice(ctx, "dev1", "桌上"); err != nil {
		t.Fatal(err)
	}
	tok, err := e.srv.GenerateDeviceToken(ctx, "dev1")
	if err != nil {
		t.Fatal(err)
	}
	e.login(e.password())

	// Invalid theme rejected.
	resp := e.apiCall("POST", "/api/v2/devices/dev1/theme", map[string]string{"theme": "neon"})
	resp.Body.Close()
	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("invalid theme = %d, want 400", resp.StatusCode)
	}

	// Session v2 update.
	var res map[string]string
	e.apiJSON("POST", "/api/v2/devices/dev1/theme", map[string]string{"theme": "swiss-clock"}, &res)
	if res["theme"] != "swiss-clock" {
		t.Fatalf("v2 theme = %+v", res)
	}

	// Device v1 update with X-Device-Token (no session cookie, no Origin).
	badReq, _ := http.NewRequest("POST", e.ts.URL+"/api/v1/devices/dev1/theme", strings.NewReader(`{"theme":"timeline"}`))
	badReq.Header.Set("Content-Type", "application/json")
	badReq.Header.Set("X-Device-Token", "wrong")
	badResp, err := http.DefaultClient.Do(badReq)
	if err != nil {
		t.Fatal(err)
	}
	badResp.Body.Close()
	if badResp.StatusCode != http.StatusNotFound {
		t.Fatalf("v1 bad token = %d, want 404", badResp.StatusCode)
	}

	okReq, _ := http.NewRequest("POST", e.ts.URL+"/api/v1/devices/dev1/theme", strings.NewReader(`{"theme":"timeline"}`))
	okReq.Header.Set("Content-Type", "application/json")
	okReq.Header.Set("X-Device-Token", tok.Token)
	okResp, err := http.DefaultClient.Do(okReq)
	if err != nil {
		t.Fatal(err)
	}
	okResp.Body.Close()
	if okResp.StatusCode != http.StatusOK {
		t.Fatalf("v1 valid token = %d, want 200", okResp.StatusCode)
	}
	d, err := e.st.Device(ctx, "dev1")
	if err != nil || d.Theme != "timeline" {
		t.Fatalf("stored device theme = %q err = %v", d.Theme, err)
	}
}

func TestPushConfigSubscriptionsAndReminderDispatch(t *testing.T) {
	e := newTestEnv(t)
	e.login(e.password())

	// Concurrent lazy key generation returns one stable public key.
	var wg sync.WaitGroup
	keys := make([]string, 5)
	for i := range keys {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			var cfg struct {
				Supported bool   `json:"supported"`
				PublicKey string `json:"public_key"`
			}
			e.apiJSON("GET", "/api/v2/push/config", nil, &cfg)
			if !cfg.Supported || cfg.PublicKey == "" {
				t.Errorf("bad push config: %+v", cfg)
			}
			keys[idx] = cfg.PublicKey
		}(i)
	}
	wg.Wait()
	for i := 1; i < len(keys); i++ {
		if keys[i] != keys[0] {
			t.Fatalf("concurrent vapid key mismatch: %q != %q", keys[i], keys[0])
		}
	}

	// Private VAPID key must never appear in /api/v2/settings.
	var settingsResp struct {
		Settings map[string]string `json:"settings"`
	}
	e.apiJSON("GET", "/api/v2/settings", nil, &settingsResp)
	if _, leaked := settingsResp.Settings["vapid_private_key"]; leaked {
		t.Fatal("vapid_private_key leaked in /api/v2/settings")
	}

	// Fake push service returning 201 for live sub and 410 for gone sub.
	var mu sync.Mutex
	var hits []string
	fakePush := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		hits = append(hits, r.URL.Path)
		mu.Unlock()
		if strings.Contains(r.URL.Path, "gone") {
			w.WriteHeader(http.StatusGone)
			return
		}
		w.WriteHeader(http.StatusCreated)
	}))
	defer fakePush.Close()

	kp, err := e.srv.ensureVAPIDKeys(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	e.srv.pushSender = &push.Sender{
		Keys:      kp,
		Subject:   "https://today.example.com",
		HTTP:      fakePush.Client(),
		AllowHTTP: true,
	}

	uaPriv, _ := ecdh.P256().GenerateKey(rand.Reader)
	p256dh := base64.RawURLEncoding.EncodeToString(uaPriv.PublicKey().Bytes())
	auth := base64.RawURLEncoding.EncodeToString(bytes.Repeat([]byte{0x55}, 16))
	liveEndpoint := fakePush.URL + "/live"
	goneEndpoint := fakePush.URL + "/gone"

	// Flat payload.
	var liveSub store.PushSubscriptionSummary
	e.apiJSON("POST", "/api/v2/push/subscriptions", map[string]any{
		"endpoint":    liveEndpoint,
		"keys":        map[string]string{"p256dh": p256dh, "auth": auth},
		"device_name": "iPhone",
		"scopes":      []string{"reminders"},
	}, &liveSub)
	// Nested {subscription:{...}} payload.
	var goneSub store.PushSubscriptionSummary
	e.apiJSON("POST", "/api/v2/push/subscriptions", map[string]any{
		"subscription": map[string]any{
			"endpoint": goneEndpoint,
			"keys":     map[string]string{"p256dh": p256dh, "auth": auth},
		},
		"device_name": "Old Mac",
	}, &goneSub)

	wantHash := sha256.Sum256([]byte(liveEndpoint))
	if liveSub.EndpointHash != hex.EncodeToString(wantHash[:])[:16] {
		t.Fatalf("endpoint_hash = %q", liveSub.EndpointHash)
	}

	// GET list must NEVER expose plaintext endpoint, p256dh, or auth.
	resp := e.apiCall("GET", "/api/v2/push/subscriptions", nil)
	raw := e.readBody(resp)
	for _, secret := range []string{liveEndpoint, goneEndpoint, p256dh, auth} {
		if strings.Contains(raw, secret) {
			t.Fatalf("push secret leaked in subscription list: %q", secret)
		}
	}

	// Due reminder dispatches to both; 410 auto-disables goneSub and marks item sent.
	dueAt := e.st.Now().Add(-1 * time.Minute)
	remItem, err := e.st.CreateItem(context.Background(), store.Item{
		Title:      "吃药",
		AllDay:     true,
		ReminderAt: &dueAt,
	}, e.loc)
	if err != nil {
		t.Fatal(err)
	}
	e.srv.dispatchDueReminders(context.Background())

	subs, err := e.st.PushSubscriptions(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	for _, s := range subs {
		if s.ID == goneSub.ID && s.Enabled {
			t.Fatal("410 subscription should be auto-disabled")
		}
		if s.ID == liveSub.ID && !s.Enabled {
			t.Fatal("live subscription should stay enabled")
		}
	}
	after, err := e.st.Item(context.Background(), remItem.ID)
	if err != nil || after.ReminderSentAt == nil {
		t.Fatalf("reminder_sent_at not marked: %+v err=%v", after, err)
	}

	// Push test endpoint.
	var testRes map[string]int
	e.apiJSON("POST", "/api/v2/push/test", map[string]string{"endpoint_hash": liveSub.EndpointHash}, &testRes)
	if testRes["sent"] != 1 {
		t.Fatalf("push test = %+v", testRes)
	}

	// Delete subscription.
	e.apiJSON("DELETE", "/api/v2/push/subscriptions/"+liveSub.ID, nil, nil)
}

func TestPWAVersionManifestAndCacheHeaders(t *testing.T) {
	dir := t.TempDir()
	_ = os.MkdirAll(filepath.Join(dir, "assets"), 0o755)
	_ = os.WriteFile(filepath.Join(dir, "index.html"), []byte("<!doctype html><div id='root'></div>"), 0o644)
	_ = os.WriteFile(filepath.Join(dir, "sw.js"), []byte("self.skipWaiting();"), 0o644)
	_ = os.WriteFile(filepath.Join(dir, "assets", "app-123.js"), []byte("console.log(1)"), 0o644)
	t.Setenv("TODAY_WEB_DIST", dir)

	e := newTestEnv(t)

	// /api/version
	resp := e.get("/api/version")
	raw := e.readBody(resp)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("/api/version = %d", resp.StatusCode)
	}
	if cc := resp.Header.Get("Cache-Control"); !strings.Contains(cc, "no-store") {
		t.Fatalf("/api/version cache-control = %q", cc)
	}
	var ver map[string]string
	if err := json.Unmarshal([]byte(raw), &ver); err != nil || ver["version"] == "" || ver["build_id"] == "" {
		t.Fatalf("bad /api/version body: %s", raw)
	}
	if got := resp.Header.Get("X-Today-Build"); got != ver["build_id"] {
		t.Fatalf("/api/version X-Today-Build = %q, want %q", got, ver["build_id"])
	}

	// Non-version unauthenticated /api/ response must carry the same X-Today-Build header.
	resp = e.get("/api/v2/today")
	_ = e.readBody(resp)
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("unauth /api/v2/today = %d, want 401", resp.StatusCode)
	}
	if got := resp.Header.Get("X-Today-Build"); got != ver["build_id"] {
		t.Fatalf("unauth /api/v2/today X-Today-Build = %q, want %q", got, ver["build_id"])
	}

	// /manifest.webmanifest: no theme_color, no-store, Vary: Cookie, Accept-Language.
	resp = e.get("/manifest.webmanifest")
	raw = e.readBody(resp)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("/manifest.webmanifest = %d", resp.StatusCode)
	}
	if strings.Contains(raw, "theme_color") {
		t.Fatalf("manifest must not include theme_color: %s", raw)
	}
	if cc := resp.Header.Get("Cache-Control"); cc != "no-cache, no-store, must-revalidate" {
		t.Fatalf("manifest cache-control = %q", cc)
	}
	if vary := resp.Header.Get("Vary"); !strings.Contains(vary, "Cookie") || !strings.Contains(vary, "Accept-Language") {
		t.Fatalf("manifest Vary = %q", vary)
	}

	// /sw.js and /registerSW.js served without session and no-store.
	_ = os.WriteFile(filepath.Join(dir, "registerSW.js"), []byte("/* noop */"), 0o644)
	for _, script := range []string{"/sw.js", "/registerSW.js"} {
		resp = e.get(script)
		_ = e.readBody(resp)
		if resp.StatusCode != http.StatusOK || resp.Header.Get("Cache-Control") != "no-cache, no-store, must-revalidate" {
			t.Fatalf("%s = %d cc=%q", script, resp.StatusCode, resp.Header.Get("Cache-Control"))
		}
	}

	// Missing /push-sw.js returns 404 text/plain + no-store.
	resp = e.get("/push-sw.js")
	_ = e.readBody(resp)
	if resp.StatusCode != http.StatusNotFound || !strings.HasPrefix(resp.Header.Get("Content-Type"), "text/plain") || resp.Header.Get("Cache-Control") != "no-store" {
		t.Fatalf("missing /push-sw.js = %d ct=%q cc=%q", resp.StatusCode, resp.Header.Get("Content-Type"), resp.Header.Get("Cache-Control"))
	}

	// Unauthenticated requests for missing /assets/*, /assets/, icons and static suffixes must
	// still return 404 text/plain + no-store rather than redirecting to /login.
	for _, missing := range []string{"/assets/", "/assets/missing.js", "/assets/missing.css", "/nope.png", "/pwa-192.png", "/favicon.ico"} {
		resp = e.get(missing)
		_ = e.readBody(resp)
		if resp.StatusCode != http.StatusNotFound || !strings.HasPrefix(resp.Header.Get("Content-Type"), "text/plain") || resp.Header.Get("Cache-Control") != "no-store" {
			t.Fatalf("unauth missing %s = %d ct=%q cc=%q", missing, resp.StatusCode, resp.Header.Get("Content-Type"), resp.Header.Get("Cache-Control"))
		}
	}

	// Bearer-only request for missing /assets/* must also return 404 text/plain + no-store.
	bearerReq, _ := http.NewRequest(http.MethodGet, e.ts.URL+"/assets/missing-bearer.js", nil)
	bearerReq.Header.Set("Authorization", "Bearer dummy-invalid-or-valid")
	bearerResp, err := http.DefaultClient.Do(bearerReq)
	if err != nil {
		t.Fatal(err)
	}
	_ = e.readBody(bearerResp)
	if bearerResp.StatusCode != http.StatusNotFound || !strings.HasPrefix(bearerResp.Header.Get("Content-Type"), "text/plain") || bearerResp.Header.Get("Cache-Control") != "no-store" {
		t.Fatalf("bearer missing asset = %d ct=%q cc=%q", bearerResp.StatusCode, bearerResp.Header.Get("Content-Type"), bearerResp.Header.Get("Cache-Control"))
	}

	// Logged in: / and /index.html no-store; missing asset 404 text/plain + no-store; real asset immutable.
	// Also verify /splash/{name} is served anonymously with strict allowlist.
	_ = os.MkdirAll(filepath.Join(dir, "splash"), 0o755)
	splashPNG := []byte{0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a}
	_ = os.WriteFile(filepath.Join(dir, "splash", "light-1206x2622.png"), splashPNG, 0o644)
	resp = e.get("/splash/light-1206x2622.png")
	raw = e.readBody(resp)
	if resp.StatusCode != http.StatusOK || resp.Header.Get("Content-Type") != "image/png" ||
		resp.Header.Get("Cache-Control") != "public, max-age=86400" || !bytes.Equal([]byte(raw), splashPNG) {
		t.Fatalf("GET /splash/light-1206x2622.png = %d ct=%q cc=%q len=%d", resp.StatusCode, resp.Header.Get("Content-Type"), resp.Header.Get("Cache-Control"), len(raw))
	}
	for _, badSplash := range []string{"/splash/dark-1206x2622.png", "/splash/evil.png", "/splash/light-12x34.png", "/splash/..%2findex.html"} {
		resp = e.get(badSplash)
		_ = e.readBody(resp)
		if resp.StatusCode != http.StatusNotFound || !strings.HasPrefix(resp.Header.Get("Content-Type"), "text/plain") || resp.Header.Get("Cache-Control") != "no-store" {
			t.Fatalf("bad splash %s = %d ct=%q cc=%q", badSplash, resp.StatusCode, resp.Header.Get("Content-Type"), resp.Header.Get("Cache-Control"))
		}
	}

	// GET /login declares iOS startup images with dark rules before light fallbacks.
	loginResp := e.get("/login")
	loginHTML := e.readBody(loginResp)
	if loginResp.StatusCode != http.StatusOK {
		t.Fatalf("GET /login = %d, want 200", loginResp.StatusCode)
	}
	darkIdx := strings.Index(loginHTML, `href="/splash/dark-1320x2868.png"`)
	lightIdx := strings.Index(loginHTML, `href="/splash/light-1320x2868.png"`)
	if darkIdx < 0 || lightIdx < 0 || darkIdx >= lightIdx {
		t.Fatalf("login startup images order invalid: darkIdx=%d lightIdx=%d", darkIdx, lightIdx)
	}
	for _, line := range strings.Split(loginHTML, "\n") {
		if !strings.Contains(line, `rel="apple-touch-startup-image"`) {
			continue
		}
		if strings.Contains(line, "prefers-color-scheme: light") || strings.Contains(line, "screen and") {
			t.Fatalf("invalid startup image media query on /login: %s", line)
		}
	}

	e.login(e.password())
	resp = e.get("/api/v2/today")
	_ = e.readBody(resp)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("/api/v2/today = %d, want 200", resp.StatusCode)
	}
	if got := resp.Header.Get("X-Today-Build"); got != ver["build_id"] {
		t.Fatalf("/api/v2/today X-Today-Build = %q, want %q", got, ver["build_id"])
	}
	for _, page := range []string{"/", "/index.html"} {
		resp = e.get(page)
		_ = e.readBody(resp)
		if resp.StatusCode != http.StatusOK || resp.Header.Get("Cache-Control") != "no-cache, no-store, must-revalidate" {
			t.Fatalf("%s = %d cc=%q", page, resp.StatusCode, resp.Header.Get("Cache-Control"))
		}
	}
	resp = e.get("/assets/missing.js")
	_ = e.readBody(resp)
	if resp.StatusCode != http.StatusNotFound || !strings.HasPrefix(resp.Header.Get("Content-Type"), "text/plain") || resp.Header.Get("Cache-Control") != "no-store" {
		t.Fatalf("missing asset = %d ct=%q cc=%q", resp.StatusCode, resp.Header.Get("Content-Type"), resp.Header.Get("Cache-Control"))
	}
	resp = e.get("/assets/app-123.js")
	_ = e.readBody(resp)
	if resp.StatusCode != http.StatusOK || !strings.Contains(resp.Header.Get("Cache-Control"), "immutable") {
		t.Fatalf("real asset = %d cc=%q", resp.StatusCode, resp.Header.Get("Cache-Control"))
	}
}

func decryptPushPayload(t *testing.T, uaPriv *ecdh.PrivateKey, authSecret, body []byte) push.Notification {
	t.Helper()
	const hdrLen = 16 + 4 + 1 + 65
	if len(body) < hdrLen+17 {
		t.Fatalf("push body too short: %d", len(body))
	}
	salt := body[0:16]
	asPubBytes := body[21:hdrLen]
	asPub, err := ecdh.P256().NewPublicKey(asPubBytes)
	if err != nil {
		t.Fatal(err)
	}
	shared, err := uaPriv.ECDH(asPub)
	if err != nil {
		t.Fatal(err)
	}
	keyInfo := append([]byte("WebPush: info\x00"), uaPriv.PublicKey().Bytes()...)
	keyInfo = append(keyInfo, asPubBytes...)
	ikm, err := hkdf.Key(sha256.New, shared, authSecret, string(keyInfo), 32)
	if err != nil {
		t.Fatal(err)
	}
	cek, err := hkdf.Key(sha256.New, ikm, salt, "Content-Encoding: aes128gcm\x00", 16)
	if err != nil {
		t.Fatal(err)
	}
	nonce, err := hkdf.Key(sha256.New, ikm, salt, "Content-Encoding: nonce\x00", 12)
	if err != nil {
		t.Fatal(err)
	}
	if binary.BigEndian.Uint32(body[16:20]) != push.RecordSize {
		t.Fatalf("unexpected record size")
	}
	block, err := aes.NewCipher(cek)
	if err != nil {
		t.Fatal(err)
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		t.Fatal(err)
	}
	plain, err := gcm.Open(nil, nonce, body[hdrLen:], nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(plain) == 0 || plain[len(plain)-1] != 0x02 {
		t.Fatalf("missing final record delimiter")
	}
	var note push.Notification
	if err := json.Unmarshal(plain[:len(plain)-1], &note); err != nil {
		t.Fatal(err)
	}
	return note
}

func TestPushNotificationTagsAndSameOriginURLs(t *testing.T) {
	e := newTestEnv(t)
	e.login(e.password())
	ctx := context.Background()

	// Distinct reminder items get distinct reminder-<hash8> tags; retrying the
	// same item produces the identical tag.
	t1 := push.NotificationTag("reminder", "item-a")
	t1Retry := push.NotificationTag("reminder", "item-a")
	t2 := push.NotificationTag("reminder", "item-b")
	if t1 != t1Retry || t1 == t2 {
		t.Fatalf("reminder tags unexpected: t1=%q retry=%q t2=%q", t1, t1Retry, t2)
	}

	uaPriv, _ := ecdh.P256().GenerateKey(rand.Reader)
	authBytes := bytes.Repeat([]byte{0x44}, 16)
	p256dh := base64.RawURLEncoding.EncodeToString(uaPriv.PublicKey().Bytes())
	auth := base64.RawURLEncoding.EncodeToString(authBytes)

	var mu sync.Mutex
	var got []push.Notification
	fakePush := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		note := decryptPushPayload(t, uaPriv, authBytes, raw)
		mu.Lock()
		got = append(got, note)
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

	var sub store.PushSubscriptionSummary
	e.apiJSON("POST", "/api/v2/push/subscriptions", map[string]any{
		"endpoint":    fakePush.URL + "/sub",
		"keys":        map[string]string{"p256dh": p256dh, "auth": auth},
		"device_name": "Test Phone",
		"scopes":      []string{"reminder", "overdue", "device"},
	}, &sub)

	dueAt := e.st.Now().Add(-1 * time.Minute)
	itemA, err := e.st.CreateItem(ctx, store.Item{Title: "事项 A", AllDay: true, ReminderAt: &dueAt}, e.loc)
	if err != nil {
		t.Fatal(err)
	}
	itemB, err := e.st.CreateItem(ctx, store.Item{Title: "事项 B", AllDay: true, ReminderAt: &dueAt}, e.loc)
	if err != nil {
		t.Fatal(err)
	}
	// Overdue item from yesterday.
	yday := e.st.Now().In(e.loc).AddDate(0, 0, -1).Format(store.DateLayout)
	if _, err := e.st.CreateItem(ctx, store.Item{Title: "昨天逾期", DateLocal: yday, AllDay: true}, e.loc); err != nil {
		t.Fatal(err)
	}
	// Offline + low-battery device: record a heartbeat now, then advance the
	// server clock past OnlineWindow so the device reads as offline.
	if _, err := e.st.CreateDevice(ctx, "board-1", "客厅板", "tok-hash"); err != nil {
		t.Fatal(err)
	}
	if err := e.st.TouchDevice(ctx, "board-1", 2700); err != nil {
		t.Fatal(err)
	}
	alertNow := e.st.Now().Add(10 * time.Minute)
	e.srv.now = func() time.Time { return alertNow }

	e.srv.dispatchAllPushAlerts(ctx)
	var testRes map[string]int
	e.apiJSON("POST", "/api/v2/push/test", map[string]string{"endpoint_hash": sub.EndpointHash}, &testRes)
	if testRes["sent"] != 1 {
		t.Fatalf("push test = %+v", testRes)
	}

	mu.Lock()
	notes := append([]push.Notification(nil), got...)
	mu.Unlock()

	// 2 reminders + 1 overdue + 1 device offline + 1 device low battery + 1 test = 6.
	if len(notes) != 6 {
		t.Fatalf("expected 6 push deliveries, got %d: %+v", len(notes), notes)
	}

	wantTags := map[string]string{
		push.NotificationTag("reminder", itemA.ID):                  "/?item=" + itemA.ID,
		push.NotificationTag("reminder", itemB.ID):                  "/?item=" + itemB.ID,
		push.NotificationTag("overdue", alertNow.In(e.loc).Format(store.DateLayout)): "/",
		push.NotificationTag("device", "board-1:offline"):           "/settings?tab=devices",
		push.NotificationTag("device", "board-1:low-battery"):       "/settings?tab=devices",
		push.NotificationTag("test", sub.EndpointHash):              "/",
	}
	if len(wantTags) != 6 {
		t.Fatalf("expected 6 unique tags, got %d", len(wantTags))
	}
	for _, n := range notes {
		if !strings.HasPrefix(n.URL, "/") || strings.HasPrefix(n.URL, "//") {
			t.Fatalf("non-same-origin push url: %q", n.URL)
		}
		wantURL, ok := wantTags[n.Tag]
		if !ok {
			t.Fatalf("unexpected push tag %q (note=%+v)", n.Tag, n)
		}
		if n.URL != wantURL {
			t.Fatalf("tag %q url = %q, want %q", n.Tag, n.URL, wantURL)
		}
		delete(wantTags, n.Tag)
	}
	if len(wantTags) != 0 {
		t.Fatalf("missing expected push tags: %+v", wantTags)
	}
}

func TestBearerTokenAuthAndInitialPassword(t *testing.T) {
	e := newTestEnv(t)
	e.srv.sleep = func(time.Duration) {}

	// Short initial password rejected without echoing it.
	if _, err := e.srv.EnsureAuthWithPassword(context.Background(), "short"); err == nil || strings.Contains(err.Error(), "short") {
		t.Fatalf("unexpected error for short initial password: %v", err)
	}
	// Valid initial password sets hash silently.
	gen, err := e.srv.EnsureAuthWithPassword(context.Background(), "super-secret-pw")
	if err != nil || gen != "" {
		t.Fatalf("EnsureAuthWithPassword = %q, %v", gen, err)
	}
	// Subsequent call ignores new password when already set.
	if _, err := e.srv.EnsureAuthWithPassword(context.Background(), "different-pw-123"); err != nil {
		t.Fatal(err)
	}
	ok, err := e.srv.CheckPassword(context.Background(), "super-secret-pw")
	if err != nil || !ok {
		t.Fatal("initial password was overwritten or not saved")
	}

	// Issue Bearer token via POST /api/v2/auth/token (without session cookie).
	var tokResp struct {
		Token     string `json:"token"`
		ExpiresAt string `json:"expires_at"`
	}
	e.apiJSON("POST", "/api/v2/auth/token", map[string]string{"password": "super-secret-pw"}, &tokResp)
	if tokResp.Token == "" || tokResp.ExpiresAt == "" {
		t.Fatalf("bad token resp: %+v", tokResp)
	}

	// Use Bearer token with a cookie-less client.
	req, _ := http.NewRequest(http.MethodGet, e.ts.URL+"/api/v2/today", nil)
	req.Header.Set("Authorization", "Bearer "+tokResp.Token)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	body, _ := io.ReadAll(resp.Body)
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK || !strings.Contains(string(body), `"day"`) {
		t.Fatalf("bearer GET /api/v2/today = %d %s", resp.StatusCode, body)
	}

	// Rotating password invalidates previously issued Bearer token.
	if err := e.srv.SetPassword(context.Background(), "new-secret-pw"); err != nil {
		t.Fatal(err)
	}
	req2, _ := http.NewRequest(http.MethodGet, e.ts.URL+"/api/v2/today", nil)
	req2.Header.Set("Authorization", "Bearer "+tokResp.Token)
	resp2, err := http.DefaultClient.Do(req2)
	if err != nil {
		t.Fatal(err)
	}
	resp2.Body.Close()
	if resp2.StatusCode != http.StatusUnauthorized {
		t.Fatalf("stale bearer token = %d, want 401", resp2.StatusCode)
	}
}

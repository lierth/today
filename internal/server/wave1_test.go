package server

import (
	"bytes"
	"context"
	"crypto/ecdh"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"testing"
	"time"

	"today/internal/frame"
	"today/internal/push"
	"today/internal/store"
)

func TestPushBadgeModeAndPayload(t *testing.T) {
	e := newTestEnv(t)
	e.login(e.password())
	ctx := context.Background()

	// Default badge_mode is "today"; invalid value is rejected.
	var settingsResp struct {
		Settings map[string]string `json:"settings"`
	}
	e.apiJSON("GET", "/api/v2/settings", nil, &settingsResp)
	if settingsResp.Settings["badge_mode"] != "today" {
		t.Fatalf("default badge_mode = %q, want today", settingsResp.Settings["badge_mode"])
	}
	bad := e.apiCall("PATCH", "/api/v2/settings", map[string]string{"badge_mode": "all"})
	bad.Body.Close()
	if bad.StatusCode != http.StatusBadRequest {
		t.Fatalf("invalid badge_mode status = %d, want 400", bad.StatusCode)
	}

	// Create 1 today item and 1 inbox item.
	todayKey, _ := e.srv.localTodayKeyFor(ctx, e.st)
	if _, err := e.st.CreateItem(ctx, store.Item{Title: "今日事项", DateLocal: todayKey, AllDay: true}, e.loc); err != nil {
		t.Fatal(err)
	}
	if _, err := e.st.CreateItem(ctx, store.Item{Title: "收集箱事项", Inbox: true}, e.loc); err != nil {
		t.Fatal(err)
	}

	uaPriv, _ := ecdh.P256().GenerateKey(rand.Reader)
	authBytes := bytes.Repeat([]byte{0x55}, 16)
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
	var subResp store.PushSubscriptionSummary
	e.apiJSON("POST", "/api/v2/push/subscriptions", map[string]any{
		"endpoint":    fakePush.URL + "/sub",
		"keys":        map[string]string{"p256dh": p256dh, "auth": auth},
		"device_name": "Test Phone",
		"scopes":      []string{"reminder"},
	}, &subResp)

	// With badge_mode=today, badge is 1.
	var testRes map[string]int
	e.apiJSON("POST", "/api/v2/push/test", map[string]string{}, &testRes)
	if testRes["sent"] != 1 {
		t.Fatalf("push test sent = %d", testRes["sent"])
	}
	// With badge_mode=today_inbox, badge is 2.
	e.apiJSON("PATCH", "/api/v2/settings", map[string]string{"badge_mode": "today_inbox"}, nil)
	e.apiJSON("POST", "/api/v2/push/test", map[string]string{}, &testRes)

	mu.Lock()
	defer mu.Unlock()
	if len(got) != 2 {
		t.Fatalf("captured push notes = %d, want 2", len(got))
	}
	if got[0].Badge == nil || *got[0].Badge != 1 {
		t.Fatalf("today badge = %v, want 1", got[0].Badge)
	}
	if got[1].Badge == nil || *got[1].Badge != 2 {
		t.Fatalf("today_inbox badge = %v, want 2", got[1].Badge)
	}
}

func TestCaptureTokenLifecycleAndMultiTenant(t *testing.T) {
	e := newTestEnv(t)
	e.login(e.password())
	ctx := context.Background()

	// Create a second user (alice) via invite + registration to verify strict tenant isolation.
	var invResp struct {
		Invite struct {
			Code string `json:"code"`
		} `json:"invite"`
	}
	e.apiJSON("POST", "/api/v2/admin/invites", map[string]any{"max_uses": 1, "expires_in_days": 7}, &invResp)
	form := url.Values{
		"code":             {invResp.Invite.Code},
		"username":         {"alice"},
		"display_name":     {"Alice"},
		"password":         {"alicepass123"},
		"password_confirm": {"alicepass123"},
	}
	regReq, _ := http.NewRequest(http.MethodPost, e.ts.URL+"/register", strings.NewReader(form.Encode()))
	regReq.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	regReq.Header.Set("Origin", e.ts.URL)
	noRedir := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	regResp, err := noRedir.Do(regReq)
	if err != nil {
		t.Fatal(err)
	}
	regResp.Body.Close()
	if regResp.StatusCode != http.StatusFound {
		t.Fatalf("alice register status = %d, want 302", regResp.StatusCode)
	}
	alice, err := e.st.GetUserByUsername(ctx, "alice")
	if err != nil {
		t.Fatal(err)
	}
	aliceHandle, err := e.srv.tenantByUser(ctx, alice)
	if err != nil {
		t.Fatal(err)
	}

	// Initially unconfigured; capture_token_hash never leaks in /api/v2/settings.
	var status struct {
		Configured bool   `json:"configured"`
		Prefix     string `json:"prefix"`
		CreatedAt  string `json:"created_at"`
		Endpoint   string `json:"endpoint"`
	}
	e.apiJSON("GET", "/api/v2/capture/token", nil, &status)
	if status.Configured {
		t.Fatal("expected capture token unconfigured initially")
	}

	// Mint token for admin.
	var minted struct {
		Token     string `json:"token"`
		Prefix    string `json:"prefix"`
		CreatedAt string `json:"created_at"`
		Endpoint  string `json:"endpoint"`
	}
	mintResp := e.apiCall("POST", "/api/v2/capture/token", nil)
	if mintResp.StatusCode != http.StatusOK || !strings.Contains(mintResp.Header.Get("Cache-Control"), "no-store") {
		mintResp.Body.Close()
		t.Fatalf("mint status=%d cc=%q", mintResp.StatusCode, mintResp.Header.Get("Cache-Control"))
	}
	_ = json.NewDecoder(mintResp.Body).Decode(&minted)
	mintResp.Body.Close()
	if !strings.HasPrefix(minted.Token, "tdc_") || minted.Prefix == "" || minted.Endpoint == "" {
		t.Fatalf("unexpected minted token payload: %+v", minted)
	}

	var settingsResp struct {
		Settings map[string]string `json:"settings"`
	}
	e.apiJSON("GET", "/api/v2/settings", nil, &settingsResp)
	if _, leaked := settingsResp.Settings["capture_token_hash"]; leaked {
		t.Fatal("capture_token_hash leaked in /api/v2/settings")
	}

	// External Shortcut POST without any CSRF headers or cookies succeeds via Bearer.
	req, _ := http.NewRequest(http.MethodPost, e.ts.URL+"/api/v2/capture", strings.NewReader(`{"text":"明天9点交房租 !高 #生活"}`))
	req.Header.Set("Authorization", "Bearer "+minted.Token)
	req.Header.Set("Content-Type", "application/json")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	var capRes struct {
		OK      bool   `json:"ok"`
		ID      string `json:"id"`
		Title   string `json:"title"`
		Date    string `json:"date"`
		Inbox   bool   `json:"inbox"`
		Message string `json:"message"`
	}
	_ = json.NewDecoder(resp.Body).Decode(&capRes)
	resp.Body.Close()
	if resp.StatusCode != http.StatusCreated || !capRes.OK || capRes.ID == "" || !strings.Contains(capRes.Title, "交房租") || capRes.Message == "" {
		t.Fatalf("capture json status=%d body=%+v", resp.StatusCode, capRes)
	}

	// text/plain with X-Today-Token also works and stays isolated from alice.
	req2, _ := http.NewRequest(http.MethodPost, e.ts.URL+"/api/v2/capture", strings.NewReader("买牛奶"))
	req2.Header.Set("X-Today-Token", minted.Token)
	req2.Header.Set("Content-Type", "text/plain")
	resp2, err := http.DefaultClient.Do(req2)
	if err != nil {
		t.Fatal(err)
	}
	resp2.Body.Close()
	if resp2.StatusCode != http.StatusCreated {
		t.Fatalf("capture text/plain status=%d, want 201", resp2.StatusCode)
	}
	aliceItems, _ := aliceHandle.st.ItemsOn(ctx, capRes.Date)
	if len(aliceItems) != 0 {
		t.Fatalf("admin capture leaked into alice store: %+v", aliceItems)
	}

	// Revoke token -> immediate 401.
	e.apiJSON("DELETE", "/api/v2/capture/token", nil, nil)
	req3, _ := http.NewRequest(http.MethodPost, e.ts.URL+"/api/v2/capture", strings.NewReader("已吊销测试"))
	req3.Header.Set("Authorization", "Bearer "+minted.Token)
	resp3, err := http.DefaultClient.Do(req3)
	if err != nil {
		t.Fatal(err)
	}
	resp3.Body.Close()
	if resp3.StatusCode != http.StatusUnauthorized {
		t.Fatalf("revoked token status=%d, want 401", resp3.StatusCode)
	}
}

func TestFocusSyncBootstrapAndFrame(t *testing.T) {
	e := newTestEnv(t)
	e.login(e.password())
	ctx := context.Background()

	var fGet struct {
		Focus *FocusSession `json:"focus"`
	}
	e.apiJSON("GET", "/api/v2/focus", nil, &fGet)
	if fGet.Focus != nil {
		t.Fatalf("expected nil focus initially, got %+v", fGet.Focus)
	}

	// Start countdown focus session.
	var fStart struct {
		Focus *FocusSession `json:"focus"`
	}
	e.apiJSON("POST", "/api/v2/focus/start", map[string]any{
		"item_id":      "item-1",
		"title":        "深度写作",
		"mode":         "countdown",
		"duration_sec": 1500,
	}, &fStart)
	if fStart.Focus == nil || fStart.Focus.Title != "深度写作" || fStart.Focus.Mode != "countdown" || fStart.Focus.EndsAt == "" {
		t.Fatalf("unexpected focus start: %+v", fStart.Focus)
	}

	// /api/v2/bootstrap exposes active focus.
	var boot struct {
		Focus *FocusSession `json:"focus"`
	}
	e.apiJSON("GET", "/api/v2/bootstrap", nil, &boot)
	if boot.Focus == nil || boot.Focus.Title != "深度写作" {
		t.Fatalf("bootstrap missing focus: %+v", boot.Focus)
	}

	// Frames render cleanly across desk-split, swiss-clock, and bento-ink with FocusTitle set.
	owner, err := e.srv.tenantByUser(ctx, e.srv.ownerUser(ctx))
	if err != nil {
		t.Fatal(err)
	}
	now := e.srv.clock()
	for _, theme := range []string{frame.ThemeDeskSplit, frame.ThemeSwissClock, frame.ThemeBentoInk} {
		req := httptest.NewRequest(http.MethodGet, "/v1/frame?theme="+theme, nil)
		fr, err := e.srv.buildFrameFor(ctx, owner, req, now, -1, false)
		if err != nil {
			t.Fatalf("buildFrameFor(%s) failed: %v", theme, err)
		}
		if fr == nil || len(fr.Bitmap) == 0 {
			t.Fatalf("empty frame for %s", theme)
		}
	}

	// Expired countdown is filtered out.
	expired := e.srv.loadFocusSession(ctx, e.st, now.Add(2*time.Hour))
	if expired != nil {
		t.Fatalf("expected expired countdown to return nil, got %+v", expired)
	}

	// Stop clears focus state.
	e.apiJSON("POST", "/api/v2/focus/stop", nil, nil)
	e.apiJSON("GET", "/api/v2/focus", nil, &fGet)
	if fGet.Focus != nil {
		t.Fatalf("expected focus cleared after stop, got %+v", fGet.Focus)
	}
}

func TestCalendarNextHolidayField(t *testing.T) {
	e := newTestEnv(t)
	e.login(e.password())
	e.srv.now = func() time.Time { return time.Date(2026, 12, 29, 9, 0, 0, 0, time.UTC) }

	var cal struct {
		NextHoliday *frame.HolidayBreak `json:"next_holiday"`
	}
	e.apiJSON("GET", "/api/v2/calendar?start=2026-12-29&end=2027-01-03", nil, &cal)
	if cal.NextHoliday == nil || cal.NextHoliday.Name != "元旦" || cal.NextHoliday.DaysUntil != 3 {
		t.Fatalf("calendar next_holiday = %+v", cal.NextHoliday)
	}

	var alm struct {
		NextHoliday *frame.HolidayBreak `json:"next_holiday"`
	}
	e.apiJSON("GET", "/api/v2/calendar/almanac?year=2027", nil, &alm)
	if alm.NextHoliday == nil || alm.NextHoliday.StartDate != "2027-01-01" {
		t.Fatalf("almanac next_holiday = %+v", alm.NextHoliday)
	}
}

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

	"today/internal/push"
	"today/internal/store"
)

func TestSubscriptionsAPICRUDETagExportPushAndFrame(t *testing.T) {
	e := newTestEnv(t)
	e.login(e.password())
	ctx := context.Background()

	// Pin local clock to 2027-02-15 10:00 Asia/Shanghai so reminder loop >= 09:00 runs.
	shLoc, _ := time.LoadLocation("Asia/Shanghai")
	pinned := time.Date(2027, 2, 15, 10, 0, 0, 0, shLoc)
	e.srv.now = func() time.Time { return pinned }
	if err := e.st.PutSettings(ctx, map[string]string{"timezone": "Asia/Shanghai"}); err != nil {
		t.Fatal(err)
	}

	// Reject dangerous manage_url.
	bad := e.apiCall("POST", "/api/v2/subscriptions", map[string]any{
		"name":       "Bad Link",
		"next_date":  "2027-02-18",
		"manage_url": "javascript:alert(1)",
	})
	bad.Body.Close()
	if bad.StatusCode != http.StatusBadRequest {
		t.Fatalf("unsafe manage_url status = %d, want 400", bad.StatusCode)
	}

	// Create active subscription due in 3 days.
	var created struct {
		Subscription store.Subscription `json:"subscription"`
	}
	e.apiJSON("POST", "/api/v2/subscriptions", map[string]any{
		"name":               "iCloud+",
		"amount_cents":       6800,
		"currency":           "CNY",
		"cycle":              "monthly",
		"next_date":          "2027-02-18",
		"auto_renew":         true,
		"remind_days_before": 3,
		"category":           "cloud",
		"manage_url":         "https://account.apple.com",
	}, &created)
	if created.Subscription.ID == "" || created.Subscription.DaysDelta != 3 {
		t.Fatalf("created subscription = %+v", created.Subscription)
	}

	// ETag 304 on GET /api/v2/subscriptions.
	r1 := e.apiCall("GET", "/api/v2/subscriptions", nil)
	etag := r1.Header.Get("ETag")
	r1.Body.Close()
	if r1.StatusCode != http.StatusOK || etag == "" {
		t.Fatalf("subscriptions GET status=%d etag=%q", r1.StatusCode, etag)
	}
	req304, _ := http.NewRequest(http.MethodGet, e.ts.URL+"/api/v2/subscriptions", nil)
	req304.Header.Set("If-None-Match", etag)
	r2, err := e.client.Do(req304)
	if err != nil {
		t.Fatal(err)
	}
	r2.Body.Close()
	if r2.StatusCode != http.StatusNotModified {
		t.Fatalf("expected 304, got %d", r2.StatusCode)
	}

	// Bootstrap & counts include subscriptions and subscriptions_due.
	var boot struct {
		Counts struct {
			SubscriptionsDue int `json:"subscriptions_due"`
		} `json:"counts"`
		Subscriptions struct {
			Subscriptions []store.Subscription       `json:"subscriptions"`
			Summary       store.SubscriptionsSummary `json:"summary"`
		} `json:"subscriptions"`
	}
	e.apiJSON("GET", "/api/v2/bootstrap", nil, &boot)
	if boot.Counts.SubscriptionsDue != 1 || len(boot.Subscriptions.Subscriptions) != 1 {
		t.Fatalf("bootstrap subscriptions mismatch: counts=%+v subs=%d", boot.Counts, len(boot.Subscriptions.Subscriptions))
	}

	// Account export includes subscriptions.
	expResp := e.apiCall("GET", "/api/v2/account/export", nil)
	var exported struct {
		Subscriptions []store.Subscription `json:"subscriptions"`
	}
	_ = json.NewDecoder(expResp.Body).Decode(&exported)
	expResp.Body.Close()
	if len(exported.Subscriptions) != 1 {
		t.Fatalf("export missing subscriptions: %+v", exported.Subscriptions)
	}

	// E-ink frame picks up 0..3d subscription renewal when no today pinned countdown.
	bestSub := pickFrameSubscriptionRenewal(boot.Subscriptions.Subscriptions)
	if bestSub == nil || formatFrameSubscriptionLang(bestSub, "zh") != "3天后·iCloud+续费" ||
		formatFrameSubscriptionLang(bestSub, "en") != "iCloud+ in 3d" {
		t.Fatalf("frame renewal pick = %+v", bestSub)
	}

	// Dispatch Web Push reminder once and verify deduplication.
	uaPriv, _ := ecdh.P256().GenerateKey(rand.Reader)
	authBytes := bytes.Repeat([]byte{0x66}, 16)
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
	e.srv.pushSender = &push.Sender{Keys: kp, Subject: "https://today.example.com", HTTP: fakePush.Client(), AllowHTTP: true}
	e.apiJSON("POST", "/api/v2/push/subscriptions", map[string]any{
		"endpoint":    fakePush.URL + "/sub",
		"keys":        map[string]string{"p256dh": p256dh, "auth": auth},
		"device_name": "Phone",
		"scopes":      []string{"reminder"},
	}, nil)

	e.srv.dispatchDueSubscriptionReminders(ctx)
	e.srv.dispatchDueSubscriptionReminders(ctx) // duplicate call must not send again

	mu.Lock()
	if len(got) != 1 || got[0].URL != "/subscriptions" || !strings.Contains(got[0].Body, "¥68/月") {
		mu.Unlock()
		t.Fatalf("subscription push notes = %+v", got)
	}
	mu.Unlock()

	// Multi-user isolation: alice cannot see admin's subscription.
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
	alice, err := e.st.GetUserByUsername(ctx, "alice")
	if err != nil {
		t.Fatal(err)
	}
	aliceHandle, err := e.srv.tenantByUser(ctx, alice)
	if err != nil {
		t.Fatal(err)
	}
	aliceSubs, _, err := aliceHandle.st.ListSubscriptions(ctx, "2027-02-15")
	if err != nil || len(aliceSubs) != 0 {
		t.Fatalf("admin subscription leaked to alice: %+v err=%v", aliceSubs, err)
	}

	// Renew advances next_date to 2027-03-18.
	var renewed struct {
		Subscription store.Subscription `json:"subscription"`
	}
	e.apiJSON("POST", "/api/v2/subscriptions/"+created.Subscription.ID+"/renew", nil, &renewed)
	if renewed.Subscription.NextDate != "2027-03-18" {
		t.Fatalf("renewed next_date = %s, want 2027-03-18", renewed.Subscription.NextDate)
	}

	// Patch & delete.
	var patched struct {
		Subscription store.Subscription `json:"subscription"`
	}
	e.apiJSON("PATCH", "/api/v2/subscriptions/"+created.Subscription.ID, map[string]any{"status": "paused"}, &patched)
	if patched.Subscription.Status != store.SubStatusPaused {
		t.Fatalf("patched status = %s, want paused", patched.Subscription.Status)
	}
	delResp := e.apiCall("DELETE", "/api/v2/subscriptions/"+created.Subscription.ID, nil)
	delResp.Body.Close()
	if delResp.StatusCode != http.StatusOK {
		t.Fatalf("delete status = %d, want 200", delResp.StatusCode)
	}
}

func TestSubscriptionsHistoryAPIRenewExportAndIsolation(t *testing.T) {
	e := newTestEnv(t)
	e.login(e.password())

	// Create monthly ¥10 subscription.
	var created struct {
		Subscription store.Subscription `json:"subscription"`
	}
	e.apiJSON("POST", "/api/v2/subscriptions", map[string]any{
		"name":         "云盘",
		"amount_cents": 1000,
		"currency":     "CNY",
		"cycle":        "monthly",
		"next_date":    "2027-03-01",
		"auto_renew":   false,
	}, &created)
	id := created.Subscription.ID

	// Renew #1 with empty JSON body keeps current price/cycle.
	var r1 struct {
		Subscription store.Subscription    `json:"subscription"`
		Log          store.SubscriptionLog `json:"log"`
	}
	e.apiJSON("POST", "/api/v2/subscriptions/"+id+"/renew", nil, &r1)
	if r1.Subscription.RenewalCount != 1 || r1.Subscription.TotalSpentCNYCents != 1000 || r1.Log.ID == "" {
		t.Fatalf("unexpected r1: %+v", r1)
	}

	// Renew #2 with price hike (¥20) and cycle change (yearly).
	var r2 struct {
		Subscription store.Subscription    `json:"subscription"`
		Log          store.SubscriptionLog `json:"log"`
	}
	e.apiJSON("POST", "/api/v2/subscriptions/"+id+"/renew", map[string]any{
		"paid_date":    "2027-03-10",
		"amount_cents": 2000,
		"cycle":        "yearly",
		"note":         "改年付",
	}, &r2)
	if r2.Subscription.AmountCents != 2000 || r2.Subscription.Cycle != store.SubCycleYearly || r2.Subscription.TotalSpentCNYCents != 3000 || r2.Subscription.RenewalCount != 2 {
		t.Fatalf("unexpected r2: %+v", r2)
	}

	// History list returns 2 entries.
	var hist struct {
		Logs []store.SubscriptionLog `json:"logs"`
	}
	e.apiJSON("GET", "/api/v2/subscriptions/"+id+"/history", nil, &hist)
	if len(hist.Logs) != 2 {
		t.Fatalf("expected 2 history logs, got %d", len(hist.Logs))
	}

	// Export includes subscription_logs.
	var exp struct {
		SubscriptionLogs []store.SubscriptionLog `json:"subscription_logs"`
	}
	e.apiJSON("GET", "/api/v2/account/export", nil, &exp)
	if len(exp.SubscriptionLogs) != 2 {
		t.Fatalf("expected 2 exported subscription_logs, got %d", len(exp.SubscriptionLogs))
	}

	// Archive excludes subscription from summary & sidebar due count while preserving history.
	var archived struct {
		Subscription store.Subscription `json:"subscription"`
	}
	e.apiJSON("PATCH", "/api/v2/subscriptions/"+id, map[string]any{"status": "cancelled"}, &archived)
	var listResp struct {
		Summary store.SubscriptionsSummary `json:"summary"`
	}
	e.apiJSON("GET", "/api/v2/subscriptions", nil, &listResp)
	if listResp.Summary.ActiveCount != 0 || listResp.Summary.DueSoonCount != 0 || listResp.Summary.Due30dCount != 0 {
		t.Fatalf("archived sub leaked into summary: %+v", listResp.Summary)
	}
	e.apiJSON("GET", "/api/v2/subscriptions/"+id+"/history", nil, &hist)
	if len(hist.Logs) != 2 {
		t.Fatalf("expected 2 logs retained after archive, got %d", len(hist.Logs))
	}

	// Tenant isolation: another user gets 404 on admin's subscription history and renew.
	var invResp struct {
		Invite struct {
			Code string `json:"code"`
		} `json:"invite"`
	}
	e.apiJSON("POST", "/api/v2/admin/invites", map[string]any{"max_uses": 1, "expires_in_days": 7}, &invResp)
	form := url.Values{
		"code":             {invResp.Invite.Code},
		"username":         {"subbob"},
		"display_name":     {"Bob"},
		"password":         {"bobpass12345"},
		"password_confirm": {"bobpass12345"},
	}
	regReq, _ := http.NewRequest(http.MethodPost, e.ts.URL+"/register", strings.NewReader(form.Encode()))
	regReq.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	regReq.Header.Set("Origin", e.ts.URL)
	jar := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	regResp, err := jar.Do(regReq)
	if err != nil {
		t.Fatal(err)
	}
	sessionCookies := regResp.Cookies()
	regResp.Body.Close()
	otherCall := func(method, path string) int {
		req, _ := http.NewRequest(method, e.ts.URL+path, nil)
		req.Header.Set("Origin", e.ts.URL)
		req.Header.Set("X-Today", "1")
		for _, c := range sessionCookies {
			req.AddCookie(c)
		}
		resp, err := jar.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		return resp.StatusCode
	}
	if code := otherCall(http.MethodGet, "/api/v2/subscriptions/"+id+"/history"); code != http.StatusNotFound {
		t.Fatalf("expected 404 reading admin sub history, got %d", code)
	}
	if code := otherCall(http.MethodPost, "/api/v2/subscriptions/"+id+"/renew"); code != http.StatusNotFound {
		t.Fatalf("expected 404 renewing admin sub, got %d", code)
	}
	if code := otherCall(http.MethodDelete, "/api/v2/subscriptions/"+id+"/history/"+r1.Log.ID); code != http.StatusNotFound {
		t.Fatalf("expected 404 deleting admin sub log, got %d", code)
	}

	// Admin deletes single log, repeat returns 404.
	var delLog struct {
		OK bool `json:"ok"`
	}
	e.apiJSON("DELETE", "/api/v2/subscriptions/"+id+"/history/"+r1.Log.ID, nil, &delLog)
	if !delLog.OK {
		t.Fatal("expected ok=true deleting sub log")
	}
	miss := e.apiCall("DELETE", "/api/v2/subscriptions/"+id+"/history/"+r1.Log.ID, nil)
	miss.Body.Close()
	if miss.StatusCode != http.StatusNotFound {
		t.Fatalf("expected 404 deleting missing sub log, got %d", miss.StatusCode)
	}
}

func TestSubscriptionsAPIIconField(t *testing.T) {
	e := newTestEnv(t)
	e.login(e.password())

	// Reject invalid and over-length icon values with 400 and clean Chinese error.
	for _, badIcon := range []string{"bad_icon", "-leading", "a--b", "图标", strings.Repeat("x", 33)} {
		resp := e.apiCall("POST", "/api/v2/subscriptions", map[string]any{
			"name":      "Bad Icon Sub",
			"next_date": "2027-03-01",
			"icon":      badIcon,
		})
		var errBody struct {
			Error string `json:"error"`
		}
		_ = json.NewDecoder(resp.Body).Decode(&errBody)
		resp.Body.Close()
		if resp.StatusCode != http.StatusBadRequest {
			t.Fatalf("icon %q status = %d, want 400", badIcon, resp.StatusCode)
		}
		if errBody.Error == "" || strings.Contains(errBody.Error, "store:") || strings.Contains(errBody.Error, "sql:") {
			t.Fatalf("icon %q unexpected error body: %q", badIcon, errBody.Error)
		}
	}

	// Create without icon defaults to "" and serializes key explicitly.
	rawCreate := e.apiCall("POST", "/api/v2/subscriptions", map[string]any{
		"name":      "Default Auto",
		"next_date": "2027-03-01",
	})
	var createdRaw map[string]any
	_ = json.NewDecoder(rawCreate.Body).Decode(&createdRaw)
	rawCreate.Body.Close()
	subMap, _ := createdRaw["subscription"].(map[string]any)
	val, hasIcon := subMap["icon"]
	if !hasIcon || val != "" {
		t.Fatalf("default icon json = has:%v val:%#v, want empty string", hasIcon, val)
	}

	// Create with mixed case + whitespace normalizes to lowercase kebab-case.
	var created struct {
		Subscription store.Subscription `json:"subscription"`
	}
	e.apiJSON("POST", "/api/v2/subscriptions", map[string]any{
		"name":      "Spotify",
		"next_date": "2027-03-05",
		"icon":      "  Spotify-Duo  ",
	}, &created)
	if created.Subscription.Icon != "spotify-duo" {
		t.Fatalf("normalized icon = %q, want spotify-duo", created.Subscription.Icon)
	}
	id := created.Subscription.ID

	// Export includes icon field for both subscriptions.
	expResp := e.apiCall("GET", "/api/v2/account/export", nil)
	var exp struct {
		Subscriptions []map[string]any `json:"subscriptions"`
	}
	_ = json.NewDecoder(expResp.Body).Decode(&exp)
	expResp.Body.Close()
	foundSpotify := false
	for _, s := range exp.Subscriptions {
		v, ok := s["icon"]
		if !ok {
			t.Fatalf("export missing icon key on %#v", s)
		}
		if s["id"] == id && v == "spotify-duo" {
			foundSpotify = true
		}
	}
	if !foundSpotify {
		t.Fatalf("export did not contain spotify-duo icon: %#v", exp.Subscriptions)
	}

	// PATCH invalid icon returns 400.
	badPatch := e.apiCall("PATCH", "/api/v2/subscriptions/"+id, map[string]any{"icon": "BAD_ICON"})
	badPatch.Body.Close()
	if badPatch.StatusCode != http.StatusBadRequest {
		t.Fatalf("bad patch icon status = %d, want 400", badPatch.StatusCode)
	}

	// PATCH omitting icon keeps existing value.
	var omitted struct {
		Subscription store.Subscription `json:"subscription"`
	}
	e.apiJSON("PATCH", "/api/v2/subscriptions/"+id, map[string]any{"name": "Spotify Family"}, &omitted)
	if omitted.Subscription.Icon != "spotify-duo" {
		t.Fatalf("omitted patch icon = %q, want spotify-duo", omitted.Subscription.Icon)
	}

	// PATCH setting new icon normalizes and preserves reminder_sent_for, bumps Rev.
	sentKey := "2027-03-05:2027-03-01"
	if err := e.st.MarkSubscriptionReminderSent(context.Background(), id, sentKey); err != nil {
		t.Fatal(err)
	}
	revBefore := e.st.Rev()
	var updated struct {
		Subscription store.Subscription `json:"subscription"`
	}
	e.apiJSON("PATCH", "/api/v2/subscriptions/"+id, map[string]any{"icon": "  Apple-Music  "}, &updated)
	if updated.Subscription.Icon != "apple-music" || updated.Subscription.ReminderSentFor != sentKey || e.st.Rev() <= revBefore {
		t.Fatalf("patch icon = %+v rev=%d (before=%d)", updated.Subscription, e.st.Rev(), revBefore)
	}

	// PATCH explicit empty string clears icon back to "".
	var cleared struct {
		Subscription store.Subscription `json:"subscription"`
	}
	e.apiJSON("PATCH", "/api/v2/subscriptions/"+id, map[string]any{"icon": ""}, &cleared)
	if cleared.Subscription.Icon != "" || cleared.Subscription.ReminderSentFor != sentKey {
		t.Fatalf("clear patch icon = %+v, want empty icon and preserved reminder_sent_for", cleared.Subscription)
	}
}

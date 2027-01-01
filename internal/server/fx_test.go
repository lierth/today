package server

import (
	"context"
	"encoding/json"
	"math"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"today/internal/store"
)

func almostEqual(a, b, tol float64) bool {
	return math.Abs(a-b) <= tol
}

func TestFXPrimarySourceAndDeepCopy(t *testing.T) {
	t.Cleanup(store.ResetCurrencyRatesForTest)

	// Verify caller mutation does not corrupt global snapshot.
	def := store.DefaultCurrencyRates()
	if def.Source != store.FXSourceFallback || def.UpdatedAt != "" {
		t.Fatalf("default snapshot = %+v", def)
	}
	def.Rates[store.SubCurrencyUSD] = 99.0
	if store.CurrencyRates().Rates[store.SubCurrencyUSD] != 6.7849 {
		t.Fatal("mutating DefaultCurrencyRates leaked into global state")
	}

	var gotUA, gotAccept string
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotUA = r.Header.Get("User-Agent")
		gotAccept = r.Header.Get("Accept")
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"result":"success","rates":{"USD":0.142857142857,"HKD":1.111111111111,"EUR":0.125,"JPY":20.0}}`))
	}))
	defer ts.Close()

	e := newTestEnv(t)
	e.srv.cfg.DataDir = t.TempDir()
	e.srv.outbound = ts.Client()
	e.srv.now = func() time.Time { return time.Date(2027, 1, 2, 8, 0, 0, 0, time.UTC) }
	e.srv.fxSources = []fxSourceSpec{
		{name: store.FXSourceERAPI, url: ts.URL + "/er"},
	}

	revBefore := e.srv.sharedRev.Load()
	if !e.srv.refreshFXRates(t.Context()) {
		t.Fatal("expected primary er-api refresh to succeed")
	}
	if gotUA != "Today" || gotAccept != "application/json" {
		t.Fatalf("headers UA=%q Accept=%q", gotUA, gotAccept)
	}
	if e.srv.sharedRev.Load() <= revBefore {
		t.Fatal("expected sharedRev to increment when transitioning from fallback to live")
	}

	snap := store.CurrencyRates()
	if snap.Source != store.FXSourceERAPI || snap.UpdatedAt != "2027-01-02T08:00:00Z" {
		t.Fatalf("unexpected snap meta: %+v", snap)
	}
	if !almostEqual(snap.Rates[store.SubCurrencyUSD], 7.0, 1e-5) ||
		!almostEqual(snap.Rates[store.SubCurrencyHKD], 0.9, 1e-5) ||
		!almostEqual(snap.Rates[store.SubCurrencyEUR], 8.0, 1e-5) ||
		!almostEqual(snap.Rates[store.SubCurrencyJPY], 0.05, 1e-5) ||
		snap.Rates[store.SubCurrencyCNY] != 1.0 {
		t.Fatalf("unexpected converted rates: %+v", snap.Rates)
	}

	// Second refresh with identical rates updates UpdatedAt without bumping sharedRev.
	e.srv.now = func() time.Time { return time.Date(2027, 1, 2, 20, 0, 0, 0, time.UTC) }
	revMid := e.srv.sharedRev.Load()
	if !e.srv.refreshFXRates(t.Context()) {
		t.Fatal("expected second er-api refresh to succeed")
	}
	if e.srv.sharedRev.Load() != revMid {
		t.Fatalf("expected sharedRev unchanged on identical rates: %d vs %d", e.srv.sharedRev.Load(), revMid)
	}
	if store.CurrencyRates().UpdatedAt != "2027-01-02T20:00:00Z" {
		t.Fatalf("expected updated_at refreshed, got %q", store.CurrencyRates().UpdatedAt)
	}
}

func TestFXFallbackToFrankfurterAndBothFail(t *testing.T) {
	t.Cleanup(store.ResetCurrencyRatesForTest)

	cases := []struct {
		name    string
		status  int
		payload string
	}{
		{"http 500", http.StatusInternalServerError, `{}`},
		{"bad json", http.StatusOK, `{not-json`},
		{"missing currency", http.StatusOK, `{"result":"success","rates":{"USD":0.14,"HKD":1.1,"EUR":0.12}}`},
		{"out of range", http.StatusOK, `{"result":"success","rates":{"USD":0.01,"HKD":1.1,"EUR":0.12,"JPY":20.0}}`},
		{"result error", http.StatusOK, `{"result":"error","rates":{"USD":0.14,"HKD":1.1,"EUR":0.12,"JPY":20.0}}`},
		{"oversized body", http.StatusOK, `{"result":"success","pad":"` + strings.Repeat("a", fxMaxBodyBytes+10) + `"}`},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			store.ResetCurrencyRatesForTest()
			ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path == "/er" {
					w.WriteHeader(tc.status)
					_, _ = w.Write([]byte(tc.payload))
					return
				}
				w.Header().Set("Content-Type", "application/json")
				// 1 EUR = 7.80 CNY, 1.04 USD, 8.125 HKD, 156 JPY
				// => EUR=7.80, USD=7.50, HKD=0.96, JPY=0.05
				_, _ = w.Write([]byte(`{"base":"EUR","rates":{"CNY":7.8,"USD":1.04,"HKD":8.125,"JPY":156.0}}`))
			}))
			defer ts.Close()

			e := newTestEnv(t)
			e.srv.cfg.DataDir = t.TempDir()
			e.srv.outbound = ts.Client()
			e.srv.now = func() time.Time { return time.Date(2027, 1, 2, 9, 0, 0, 0, time.UTC) }
			e.srv.fxSources = []fxSourceSpec{
				{name: store.FXSourceERAPI, url: ts.URL + "/er"},
				{name: store.FXSourceFrankfurter, url: ts.URL + "/ff"},
			}

			if !e.srv.refreshFXRates(t.Context()) {
				t.Fatal("expected frankfurter backup to succeed")
			}
			snap := store.CurrencyRates()
			if snap.Source != store.FXSourceFrankfurter {
				t.Fatalf("source = %s, want frankfurter", snap.Source)
			}
			if !almostEqual(snap.Rates[store.SubCurrencyEUR], 7.8, 1e-5) ||
				!almostEqual(snap.Rates[store.SubCurrencyUSD], 7.5, 1e-5) ||
				!almostEqual(snap.Rates[store.SubCurrencyHKD], 0.96, 1e-5) ||
				!almostEqual(snap.Rates[store.SubCurrencyJPY], 0.05, 1e-5) {
				t.Fatalf("unexpected frankfurter rates: %+v", snap.Rates)
			}
		})
	}

	// When both sources fail, existing snapshot must be retained.
	prev := store.CurrencyRates()
	failTS := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusBadGateway)
	}))
	defer failTS.Close()

	e := newTestEnv(t)
	e.srv.cfg.DataDir = t.TempDir()
	e.srv.outbound = failTS.Client()
	e.srv.fxSources = []fxSourceSpec{
		{name: store.FXSourceERAPI, url: failTS.URL + "/er"},
		{name: store.FXSourceFrankfurter, url: failTS.URL + "/ff"},
	}
	if e.srv.refreshFXRates(t.Context()) {
		t.Fatal("expected refreshFXRates to return false when both sources fail")
	}
	after := store.CurrencyRates()
	if after.Source != prev.Source || !almostEqual(after.Rates[store.SubCurrencyUSD], prev.Rates[store.SubCurrencyUSD], 1e-9) {
		t.Fatalf("existing rates overwritten on failure: before=%+v after=%+v", prev, after)
	}
}

func TestFXCachePermissionsOfflineRestoreAndCorruptFallback(t *testing.T) {
	t.Cleanup(store.ResetCurrencyRatesForTest)

	dir := t.TempDir()
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"result":"success","rates":{"USD":0.137,"HKD":1.08,"EUR":0.128,"JPY":21.5}}`))
	}))
	defer ts.Close()

	e := newTestEnv(t)
	e.srv.cfg.DataDir = dir
	e.srv.outbound = ts.Client()
	e.srv.now = func() time.Time { return time.Date(2027, 1, 2, 10, 0, 0, 0, time.UTC) }
	e.srv.fxSources = []fxSourceSpec{{name: store.FXSourceERAPI, url: ts.URL}}

	if !e.srv.refreshFXRates(t.Context()) {
		t.Fatal("refresh failed")
	}
	cachePath := filepath.Join(dir, fxCacheFileName)
	info, err := os.Stat(cachePath)
	if err != nil {
		t.Fatalf("missing cache file: %v", err)
	}
	if perm := info.Mode().Perm(); perm != 0o600 {
		t.Fatalf("cache perm = %o, want 600", perm)
	}

	// Simulate offline restart loading persisted cache.
	store.ResetCurrencyRatesForTest()
	e2 := newTestEnv(t)
	e2.srv.cfg.DataDir = dir
	e2.srv.loadFXCache()
	restored := store.CurrencyRates()
	if restored.Source != store.FXSourceERAPI || !almostEqual(restored.Rates[store.SubCurrencyUSD], 1.0/0.137, 1e-5) {
		t.Fatalf("offline restore failed: %+v", restored)
	}

	// Corrupt cache file silently falls back to defaults.
	store.ResetCurrencyRatesForTest()
	if err := os.WriteFile(cachePath, []byte(`{corrupt`), 0o600); err != nil {
		t.Fatal(err)
	}
	e2.srv.loadFXCache()
	if store.CurrencyRates().Source != store.FXSourceFallback {
		t.Fatalf("expected fallback after corrupt cache, got %+v", store.CurrencyRates())
	}

	// Out-of-bounds cached rates silently fall back to defaults.
	badDisk := `{"updated_at":"2027-01-02T10:00:00Z","source":"er-api","rates":{"CNY":1,"USD":99,"HKD":0.87,"EUR":7.8,"JPY":0.043}}`
	if err := os.WriteFile(cachePath, []byte(badDisk), 0o600); err != nil {
		t.Fatal(err)
	}
	e2.srv.loadFXCache()
	if store.CurrencyRates().Source != store.FXSourceFallback {
		t.Fatalf("expected fallback after out-of-range cache, got %+v", store.CurrencyRates())
	}
}

func TestFXHotRecalcHistoryLockETagAndMultiTenant(t *testing.T) {
	t.Cleanup(store.ResetCurrencyRatesForTest)

	e := newTestEnv(t)
	e.login(e.password())
	ctx := context.Background()

	// Rate A: USD = 7.0
	store.SetCurrencyRates(store.FXSnapshot{
		Rates: map[store.SubCurrency]float64{
			store.SubCurrencyCNY: 1.0,
			store.SubCurrencyUSD: 7.0,
			store.SubCurrencyHKD: 0.9,
			store.SubCurrencyEUR: 8.0,
			store.SubCurrencyJPY: 0.05,
		},
		UpdatedAt: "2027-01-02T01:00:00Z",
		Source:    store.FXSourceERAPI,
	})

	var created struct {
		Subscription store.Subscription `json:"subscription"`
	}
	e.apiJSON("POST", "/api/v2/subscriptions", map[string]any{
		"name":         "Claude Pro",
		"amount_cents": 2000,
		"currency":     "USD",
		"cycle":        "monthly",
		"next_date":    "2027-03-01",
		"auto_renew":   false,
	}, &created)
	if created.Subscription.AmountCNYCents != 14000 {
		t.Fatalf("rate A amount_cny_cents = %d, want 14000", created.Subscription.AmountCNYCents)
	}

	// Renew under rate A locks log1 at 14000 cents.
	var renewed struct {
		Log store.SubscriptionLog `json:"log"`
	}
	e.apiJSON("POST", "/api/v2/subscriptions/"+created.Subscription.ID+"/renew", map[string]any{
		"paid_date": "2027-02-20",
	}, &renewed)
	if renewed.Log.AmountCNYCents != 14000 {
		t.Fatalf("log1 amount_cny_cents = %d, want 14000", renewed.Log.AmountCNYCents)
	}

	// First GET captures weak ETag and verifies FX metadata.
	r1 := e.apiCall("GET", "/api/v2/subscriptions", nil)
	etag1 := r1.Header.Get("ETag")
	r1.Body.Close()
	if r1.StatusCode != http.StatusOK || etag1 == "" {
		t.Fatalf("GET #1 status=%d etag=%q", r1.StatusCode, etag1)
	}

	// Matching ETag returns 304.
	req304, _ := http.NewRequest(http.MethodGet, e.ts.URL+"/api/v2/subscriptions", nil)
	req304.Header.Set("If-None-Match", etag1)
	r304, err := e.client.Do(req304)
	if err != nil {
		t.Fatal(err)
	}
	r304.Body.Close()
	if r304.StatusCode != http.StatusNotModified {
		t.Fatalf("expected 304, got %d", r304.StatusCode)
	}

	// Capture bootstrap ETag before FX update and verify 304.
	b1 := e.apiCall("GET", "/api/v2/bootstrap", nil)
	bootETag1 := b1.Header.Get("ETag")
	b1.Body.Close()
	if b1.StatusCode != http.StatusOK || bootETag1 == "" {
		t.Fatalf("bootstrap GET #1 status=%d etag=%q", b1.StatusCode, bootETag1)
	}
	reqBoot304, _ := http.NewRequest(http.MethodGet, e.ts.URL+"/api/v2/bootstrap", nil)
	reqBoot304.Header.Set("If-None-Match", bootETag1)
	b304, err := e.client.Do(reqBoot304)
	if err != nil {
		t.Fatal(err)
	}
	b304.Body.Close()
	if b304.StatusCode != http.StatusNotModified {
		t.Fatalf("expected bootstrap 304, got %d", b304.StatusCode)
	}

	// Switch to rate B: USD = 6.5 via refreshFXRates (bumps sharedRev).
	tsB := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"result":"success","rates":{"USD":0.15384615384615385,"HKD":1.111111111111,"EUR":0.125,"JPY":20.0}}`))
	}))
	defer tsB.Close()
	e.srv.cfg.DataDir = t.TempDir()
	e.srv.outbound = tsB.Client()
	e.srv.now = func() time.Time { return time.Date(2027, 1, 2, 13, 0, 0, 0, time.UTC) }
	e.srv.fxSources = []fxSourceSpec{{name: store.FXSourceERAPI, url: tsB.URL}}
	if !e.srv.refreshFXRates(ctx) {
		t.Fatal("rate B refresh failed")
	}

	// Old ETag must now return 200 with updated CNY amount and fx_rates, while history stays locked at 14000.
	reqFresh, _ := http.NewRequest(http.MethodGet, e.ts.URL+"/api/v2/subscriptions", nil)
	reqFresh.Header.Set("If-None-Match", etag1)
	rFresh, err := e.client.Do(reqFresh)
	if err != nil {
		t.Fatal(err)
	}
	if rFresh.StatusCode != http.StatusOK {
		rFresh.Body.Close()
		t.Fatalf("expected 200 after FX update, got %d", rFresh.StatusCode)
	}
	if rFresh.Header.Get("ETag") == etag1 {
		rFresh.Body.Close()
		t.Fatal("expected ETag to change after FX update")
	}
	var payload struct {
		Subscriptions []store.Subscription       `json:"subscriptions"`
		Summary       store.SubscriptionsSummary `json:"summary"`
		FXRates       map[store.SubCurrency]float64 `json:"fx_rates"`
		FXUpdatedAt   string                     `json:"fx_updated_at"`
		FXSource      store.FXSource             `json:"fx_source"`
	}
	if err := json.NewDecoder(rFresh.Body).Decode(&payload); err != nil {
		rFresh.Body.Close()
		t.Fatal(err)
	}
	rFresh.Body.Close()
	if payload.FXSource != store.FXSourceERAPI || payload.FXUpdatedAt != "2027-01-02T13:00:00Z" ||
		!almostEqual(payload.FXRates[store.SubCurrencyUSD], 6.5, 1e-5) {
		t.Fatalf("unexpected fx metadata: %+v", payload)
	}
	if len(payload.Subscriptions) != 1 || payload.Subscriptions[0].AmountCNYCents != 13000 ||
		payload.Summary.MonthlyCNYCents != 13000 {
		t.Fatalf("expected hot recalc to 13000, got sub=%+v summary=%+v", payload.Subscriptions, payload.Summary)
	}
	if payload.Subscriptions[0].TotalSpentCNYCents != 14000 {
		t.Fatalf("total_spent_cny_cents mutated: %d, want 14000", payload.Subscriptions[0].TotalSpentCNYCents)
	}
	var hist struct {
		Logs []store.SubscriptionLog `json:"logs"`
	}
	e.apiJSON("GET", "/api/v2/subscriptions/"+created.Subscription.ID+"/history", nil, &hist)
	if len(hist.Logs) != 1 || hist.Logs[0].AmountCNYCents != 14000 {
		t.Fatalf("historical log mutated: %+v", hist.Logs)
	}

	// Bootstrap also invalidates its weak ETag and exposes subscriptions.fx_rates.
	reqBootFresh, _ := http.NewRequest(http.MethodGet, e.ts.URL+"/api/v2/bootstrap", nil)
	reqBootFresh.Header.Set("If-None-Match", bootETag1)
	bFresh, err := e.client.Do(reqBootFresh)
	if err != nil {
		t.Fatal(err)
	}
	if bFresh.StatusCode != http.StatusOK || bFresh.Header.Get("ETag") == bootETag1 {
		bFresh.Body.Close()
		t.Fatalf("expected bootstrap 200 with new ETag, got status=%d etag=%q (old=%q)", bFresh.StatusCode, bFresh.Header.Get("ETag"), bootETag1)
	}
	var bootPayload struct {
		Subscriptions struct {
			FXRates     map[store.SubCurrency]float64 `json:"fx_rates"`
			FXUpdatedAt string                        `json:"fx_updated_at"`
			FXSource    store.FXSource                `json:"fx_source"`
		} `json:"subscriptions"`
	}
	if err := json.NewDecoder(bFresh.Body).Decode(&bootPayload); err != nil {
		bFresh.Body.Close()
		t.Fatal(err)
	}
	bFresh.Body.Close()
	if bootPayload.Subscriptions.FXSource != store.FXSourceERAPI ||
		bootPayload.Subscriptions.FXUpdatedAt != "2027-01-02T13:00:00Z" ||
		!almostEqual(bootPayload.Subscriptions.FXRates[store.SubCurrencyUSD], 6.5, 1e-5) {
		t.Fatalf("unexpected bootstrap fx metadata: %+v", bootPayload.Subscriptions)
	}

	// Multi-tenant: second user shares the exact same FX snapshot.
	var invResp struct {
		Invite struct {
			Code string `json:"code"`
		} `json:"invite"`
	}
	e.apiJSON("POST", "/api/v2/admin/invites", map[string]any{"max_uses": 1, "expires_in_days": 7}, &invResp)
	form := url.Values{
		"code":             {invResp.Invite.Code},
		"username":         {"fxalice"},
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
	aliceCookies := regResp.Cookies()
	regResp.Body.Close()

	aliceReq, _ := http.NewRequest(http.MethodGet, e.ts.URL+"/api/v2/subscriptions", nil)
	aliceReq.Header.Set("Origin", e.ts.URL)
	aliceReq.Header.Set("X-Today", "1")
	for _, c := range aliceCookies {
		aliceReq.AddCookie(c)
	}
	aliceResp, err := noRedir.Do(aliceReq)
	if err != nil {
		t.Fatal(err)
	}
	var alicePayload struct {
		FXRates     map[store.SubCurrency]float64 `json:"fx_rates"`
		FXUpdatedAt string                        `json:"fx_updated_at"`
		FXSource    store.FXSource                `json:"fx_source"`
	}
	_ = json.NewDecoder(aliceResp.Body).Decode(&alicePayload)
	aliceResp.Body.Close()
	if alicePayload.FXSource != store.FXSourceERAPI || alicePayload.FXUpdatedAt != "2027-01-02T13:00:00Z" ||
		!almostEqual(alicePayload.FXRates[store.SubCurrencyUSD], 6.5, 1e-5) {
		t.Fatalf("alice did not share live FX rates: %+v", alicePayload)
	}
}

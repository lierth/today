package server

import (
	"encoding/json"
	"net/http"
	"net/url"
	"strings"
	"testing"
)

func TestBootstrapAllFieldsAndTenantIsolation(t *testing.T) {
	e := newTestEnv(t)
	e.login(e.password())

	// Seed owner data.
	var ownerItem map[string]any
	e.apiJSON("POST", "/api/v2/items", map[string]any{"title": "管理员专属事项"}, &ownerItem)

	// Register isolated member alice.
	var invResp struct {
		Invite struct {
			Code string `json:"code"`
		} `json:"invite"`
	}
	e.apiJSON("POST", "/api/v2/admin/invites", map[string]any{"max_uses": 1, "expires_in_days": 7}, &invResp)
	form := url.Values{
		"code":             {invResp.Invite.Code},
		"username":         {"aliceboot"},
		"display_name":     {"Alice"},
		"password":         {"alicepass123"},
		"password_confirm": {"alicepass123"},
	}
	regReq, _ := http.NewRequest(http.MethodPost, e.ts.URL+"/register", strings.NewReader(form.Encode()))
	regReq.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	regReq.Header.Set("Origin", e.ts.URL)
	regResp, err := http.DefaultTransport.RoundTrip(regReq)
	if err != nil {
		t.Fatal(err)
	}
	_ = regResp.Body.Close()

	tokReq, _ := http.NewRequest(http.MethodPost, e.ts.URL+"/api/v2/auth/token", strings.NewReader(`{"username":"aliceboot","password":"alicepass123"}`))
	tokReq.Header.Set("Content-Type", "application/json")
	tokReq.Header.Set("X-Today-Client", "1")
	tokResp, err := http.DefaultTransport.RoundTrip(tokReq)
	if err != nil {
		t.Fatal(err)
	}
	var tokOut struct {
		Token string `json:"token"`
	}
	_ = json.NewDecoder(tokResp.Body).Decode(&tokOut)
	_ = tokResp.Body.Close()

	// Admin bootstrap contains all 9 keys and owner's item.
	adminResp := e.get("/api/v2/bootstrap")
	adminBody := e.readBody(adminResp)
	if adminResp.StatusCode != http.StatusOK {
		t.Fatalf("admin bootstrap = %d body=%s", adminResp.StatusCode, adminBody)
	}
	var adminDoc map[string]any
	if err := json.Unmarshal([]byte(adminBody), &adminDoc); err != nil {
		t.Fatal(err)
	}
	for _, k := range []string{"today", "counts", "categories", "tags", "habits", "days", "devices", "settings", "account"} {
		if _, ok := adminDoc[k]; !ok {
			t.Fatalf("bootstrap missing key %q", k)
		}
	}
	if !strings.Contains(adminBody, "管理员专属事项") {
		t.Fatalf("admin bootstrap missing owner item")
	}

	// Member bootstrap must not leak owner's item, and empty arrays must be [] not null.
	mReq, _ := http.NewRequest(http.MethodGet, e.ts.URL+"/api/v2/bootstrap", nil)
	mReq.Header.Set("Authorization", "Bearer "+tokOut.Token)
	mResp, err := http.DefaultTransport.RoundTrip(mReq)
	if err != nil {
		t.Fatal(err)
	}
	mBody := e.readBody(mResp)
	if mResp.StatusCode != http.StatusOK {
		t.Fatalf("member bootstrap = %d body=%s", mResp.StatusCode, mBody)
	}
	if strings.Contains(mBody, "管理员专属事项") {
		t.Fatalf("member bootstrap leaked owner item!")
	}
	if strings.Contains(mBody, `"categories":null`) || strings.Contains(mBody, `"tags":null`) {
		t.Fatalf("bootstrap returned null instead of []: %s", mBody)
	}
}

func TestAPIETag304AndInvalidationOnWrite(t *testing.T) {
	e := newTestEnv(t)
	e.login(e.password())

	// First request returns 200 + weak ETag.
	r1 := e.get("/api/v2/bootstrap")
	_ = e.readBody(r1)
	if r1.StatusCode != http.StatusOK {
		t.Fatalf("first bootstrap = %d, want 200", r1.StatusCode)
	}
	etag1 := r1.Header.Get("ETag")
	if !strings.HasPrefix(etag1, `W/"`) {
		t.Fatalf("expected weak ETag, got %q", etag1)
	}
	if cc := r1.Header.Get("Cache-Control"); cc != "private, no-cache" {
		t.Fatalf("Cache-Control = %q, want private, no-cache", cc)
	}

	// Conditional repeat with matching ETag returns 304 empty body.
	req304, _ := http.NewRequest(http.MethodGet, e.ts.URL+"/api/v2/bootstrap", nil)
	req304.Header.Set("If-None-Match", etag1)
	r304, err := e.client.Do(req304)
	if err != nil {
		t.Fatal(err)
	}
	b304 := e.readBody(r304)
	if r304.StatusCode != http.StatusNotModified || len(b304) != 0 {
		t.Fatalf("expected 304 empty body, got %d (%d bytes)", r304.StatusCode, len(b304))
	}

	// Any write invalidates ETag immediately.
	var created map[string]any
	e.apiJSON("POST", "/api/v2/items", map[string]any{"title": "打破缓存"}, &created)

	reqAfter, _ := http.NewRequest(http.MethodGet, e.ts.URL+"/api/v2/bootstrap", nil)
	reqAfter.Header.Set("If-None-Match", etag1)
	rAfter, err := e.client.Do(reqAfter)
	if err != nil {
		t.Fatal(err)
	}
	bAfter := e.readBody(rAfter)
	if rAfter.StatusCode != http.StatusOK {
		t.Fatalf("after write expected 200, got %d", rAfter.StatusCode)
	}
	if rAfter.Header.Get("ETag") == etag1 {
		t.Fatalf("expected ETag to change after write")
	}
	if !strings.Contains(bAfter, "打破缓存") {
		t.Fatalf("expected new item in bootstrap body")
	}
}

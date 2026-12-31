package server

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/cookiejar"
	"net/url"
	"strings"
	"testing"
	"time"
)

func TestAuthHandoffLifecycleAndSecurity(t *testing.T) {
	e := newTestEnv(t)

	// Unauthenticated handoff creation must return 401.
	unauthReq, _ := http.NewRequest(http.MethodPost, e.ts.URL+"/api/v2/auth/handoff", strings.NewReader(`{"next":"/calendar"}`))
	unauthReq.Header.Set("Content-Type", "application/json")
	unauthReq.Header.Set("X-Today-Client", "1")
	unauthResp, err := http.DefaultClient.Do(unauthReq)
	if err != nil {
		t.Fatal(err)
	}
	unauthResp.Body.Close()
	if unauthResp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("unauthenticated handoff = %d, want 401", unauthResp.StatusCode)
	}

	// Mint a Bearer token simulating Mac remote mode.
	var tokResp struct {
		Token string `json:"token"`
	}
	tokBody, _ := json.Marshal(map[string]string{"password": e.password()})
	tokReq, _ := http.NewRequest(http.MethodPost, e.ts.URL+"/api/v2/auth/token", bytes.NewReader(tokBody))
	tokReq.Header.Set("Content-Type", "application/json")
	tokReq.Header.Set("X-Today-Client", "1")
	tr, err := http.DefaultClient.Do(tokReq)
	if err != nil {
		t.Fatal(err)
	}
	if err := json.NewDecoder(tr.Body).Decode(&tokResp); err != nil {
		tr.Body.Close()
		t.Fatal(err)
	}
	tr.Body.Close()
	if tokResp.Token == "" {
		t.Fatal("expected bearer token")
	}

	mintHandoff := func(next string) string {
		t.Helper()
		b, _ := json.Marshal(map[string]string{"next": next})
		req, _ := http.NewRequest(http.MethodPost, e.ts.URL+"/api/v2/auth/handoff", bytes.NewReader(b))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("X-Today-Client", "1")
		req.Header.Set("Authorization", "Bearer "+tokResp.Token)
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		if resp.StatusCode != http.StatusOK {
			t.Fatalf("POST /api/v2/auth/handoff = %d, want 200", resp.StatusCode)
		}
		if cc := resp.Header.Get("Cache-Control"); !strings.Contains(cc, "no-store") {
			t.Fatalf("Cache-Control = %q, want no-store", cc)
		}
		var out struct {
			URL string `json:"url"`
		}
		if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
			t.Fatal(err)
		}
		if !strings.HasPrefix(out.URL, "/auth/handoff?code=") {
			t.Fatalf("unexpected handoff url: %q", out.URL)
		}
		return out.URL
	}

	noRedirect := func() *http.Client {
		jar, _ := cookiejar.New(nil)
		return &http.Client{
			Jar: jar,
			CheckRedirect: func(*http.Request, []*http.Request) error {
				return http.ErrUseLastResponse
			},
		}
	}

	// First use succeeds, sets HttpOnly cookie, and redirects 303 to target path.
	handoffURL := mintHandoff("/calendar?view=month")
	c1 := noRedirect()
	resp, err := c1.Get(e.ts.URL + handoffURL)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusSeeOther {
		t.Fatalf("handoff GET = %d, want 303", resp.StatusCode)
	}
	if loc := resp.Header.Get("Location"); loc != "/calendar?view=month" {
		t.Fatalf("Location = %q, want /calendar?view=month", loc)
	}
	if cc := resp.Header.Get("Cache-Control"); !strings.Contains(cc, "no-store") {
		t.Fatalf("handoff GET Cache-Control = %q, want no-store", cc)
	}
	var gotCookie *http.Cookie
	for _, ck := range resp.Cookies() {
		if ck.Name == sessionCookie {
			gotCookie = ck
		}
	}
	if gotCookie == nil || !gotCookie.HttpOnly || gotCookie.Value == "" {
		t.Fatalf("missing HttpOnly session cookie: %+v", resp.Cookies())
	}

	// Session cookie works on protected APIs.
	accResp, err := c1.Get(e.ts.URL + "/api/v2/account")
	if err != nil {
		t.Fatal(err)
	}
	accResp.Body.Close()
	if accResp.StatusCode != http.StatusOK {
		t.Fatalf("account with handoff cookie = %d, want 200", accResp.StatusCode)
	}

	// Replay of the exact same code fails and redirects to /login without cookie.
	c2 := noRedirect()
	replay, err := c2.Get(e.ts.URL + handoffURL)
	if err != nil {
		t.Fatal(err)
	}
	replay.Body.Close()
	if replay.StatusCode != http.StatusSeeOther || replay.Header.Get("Location") != "/login" {
		t.Fatalf("replay = %d loc=%q, want 303 /login", replay.StatusCode, replay.Header.Get("Location"))
	}
	for _, ck := range replay.Cookies() {
		if ck.Name == sessionCookie && ck.Value != "" {
			t.Fatal("replay must not issue session cookie")
		}
	}

	// Missing code redirects to /login.
	miss, err := c2.Get(e.ts.URL + "/auth/handoff")
	if err != nil {
		t.Fatal(err)
	}
	miss.Body.Close()
	if miss.StatusCode != http.StatusSeeOther || miss.Header.Get("Location") != "/login" {
		t.Fatalf("missing code = %d loc=%q, want 303 /login", miss.StatusCode, miss.Header.Get("Location"))
	}

	// Malicious next values fall back safely to "/".
	for _, evil := range []string{"//evil.com", `/\evil.com`, "https://evil.com", "javascript:alert(1)", "/ok\nSet-Cookie:x=1"} {
		u := mintHandoff(evil)
		r2, err := noRedirect().Get(e.ts.URL + u)
		if err != nil {
			t.Fatal(err)
		}
		r2.Body.Close()
		if r2.StatusCode != http.StatusSeeOther || r2.Header.Get("Location") != "/" {
			t.Fatalf("evil next %q -> %d loc=%q, want 303 /", evil, r2.StatusCode, r2.Header.Get("Location"))
		}
	}

	// Expired code fails and redirects to /login.
	expURL := mintHandoff("/inbox")
	parsed, _ := url.Parse(expURL)
	code := parsed.Query().Get("code")
	e.srv.handoffMu.Lock()
	entry := e.srv.handoffCodes[code]
	entry.expiresAt = e.srv.clock().Add(-time.Second)
	e.srv.handoffCodes[code] = entry
	e.srv.handoffMu.Unlock()
	expResp, err := noRedirect().Get(e.ts.URL + expURL)
	if err != nil {
		t.Fatal(err)
	}
	expResp.Body.Close()
	if expResp.StatusCode != http.StatusSeeOther || expResp.Header.Get("Location") != "/login" {
		t.Fatalf("expired code = %d loc=%q, want 303 /login", expResp.StatusCode, expResp.Header.Get("Location"))
	}

	// Map size stays strictly bounded at handoffMaxSize.
	for range handoffMaxSize + 10 {
		_ = mintHandoff("/")
	}
	e.srv.handoffMu.Lock()
	n := len(e.srv.handoffCodes)
	e.srv.handoffMu.Unlock()
	if n > handoffMaxSize {
		t.Fatalf("handoffCodes size = %d, exceeds cap %d", n, handoffMaxSize)
	}
}

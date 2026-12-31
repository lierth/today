package server

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/cookiejar"
	"strings"
	"testing"
	"time"
)

// The tray opens local pages through this link, so the whole value of it is
// the lock: one minute, one use, loopback only.
func TestLocalLoginTokenLifecycle(t *testing.T) {
	e := newTestEnv(t)
	now := e.srv.Clock()
	link, err := e.srv.LocalLoginToken(context.Background(), "/", now)
	if err != nil {
		t.Fatal(err)
	}
	resp, err := e.client.Get(e.ts.URL + link)
	if err != nil {
		t.Fatal(err)
	}
	body, _ := io.ReadAll(resp.Body)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("first use: %d %s", resp.StatusCode, body)
	}
	if !strings.Contains(string(body), "id=\"root\"") {
		t.Fatalf("the link should land on the app shell: %s", body)
	}
	// The cookie is now a real session.
	page, err := e.client.Get(e.ts.URL + "/api/v2/today")
	if err != nil {
		t.Fatal(err)
	}
	page.Body.Close()
	if page.StatusCode != http.StatusOK {
		t.Fatalf("session after link: %d", page.StatusCode)
	}
}

func TestLocalLoginRejectsReplay(t *testing.T) {
	e := newTestEnv(t)
	link, err := e.srv.LocalLoginToken(context.Background(), "/app", e.srv.Clock())
	if err != nil {
		t.Fatal(err)
	}
	first, err := e.client.Get(e.ts.URL + link)
	if err != nil {
		t.Fatal(err)
	}
	first.Body.Close()
	// A fresh client: replay must fail because of the nonce, not the cookie.
	jar, _ := cookiejar.New(nil)
	second := &http.Client{Jar: jar}
	resp, err := second.Get(e.ts.URL + link)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("replay: %d", resp.StatusCode)
	}
}

func TestLocalLoginRejectsExpired(t *testing.T) {
	e := newTestEnv(t)
	link, err := e.srv.LocalLoginToken(context.Background(), "/app",
		e.srv.Clock().Add(-2*localTokenTTL))
	if err != nil {
		t.Fatal(err)
	}
	resp, err := http.Get(e.ts.URL + link)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expired: %d", resp.StatusCode)
	}
}

func TestLocalLoginRejectsForgedSignature(t *testing.T) {
	e := newTestEnv(t)
	link, err := e.srv.LocalLoginToken(context.Background(), "/app", e.srv.Clock())
	if err != nil {
		t.Fatal(err)
	}
	// Flip the destination: the MAC covers it.
	tampered := strings.Replace(link, "x=%2Fapp", "x=%2Fsettings", 1)
	resp, err := http.Get(e.ts.URL + tampered)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("tampered next: %d", resp.StatusCode)
	}
}

func TestLocalLoginRejectsNonLoopback(t *testing.T) {
	e := newTestEnv(t)
	now := e.srv.Clock()
	link, err := e.srv.LocalLoginToken(context.Background(), "/app", now)
	if err != nil {
		t.Fatal(err)
	}
	// The check reads RemoteAddr, which only the server can set; build the
	// request the server would see and call the validator directly.
	req := e.req(http.MethodGet, "http://example.invalid"+link, nil)
	req.RemoteAddr = "192.168.1.50:51000"
	if _, ok := e.srv.validateLocalToken(req, now); ok {
		t.Fatal("a LAN address must not be able to redeem the link")
	}
	req.RemoteAddr = "127.0.0.1:51000"
	if _, ok := e.srv.validateLocalToken(req, now); !ok {
		t.Fatal("loopback should redeem it")
	}
	req.RemoteAddr = "[::1]:51000"
	if !isLocalRequest(req) {
		t.Fatal("::1 is local")
	}
	req.RemoteAddr = "10.0.0.7"
	if isLocalRequest(req) {
		t.Fatal("10.0.0.7 is not local")
	}
}

// Reverse proxies connect from 127.0.0.1, so "loopback" alone cannot mean
// "the person at this Mac". A leaked link opened through a proxy would
// otherwise log the internet in.
func TestLocalLoginRejectsReverseProxy(t *testing.T) {
	e := newTestEnv(t)
	now := e.srv.Clock()
	link, err := e.srv.LocalLoginToken(context.Background(), "/app", now)
	if err != nil {
		t.Fatal(err)
	}
	headers := []string{"X-Forwarded-For", "X-Forwarded-Host", "Forwarded"}
	for _, h := range headers {
		req := e.req(http.MethodGet, "http://example.invalid"+link, nil)
		req.RemoteAddr = "127.0.0.1:52000"
		req.Header.Set(h, "203.0.113.9")
		if _, ok := e.srv.validateLocalToken(req, now); ok {
			t.Fatalf("a loopback request carrying %s must be rejected", h)
		}
	}
	// Without them it is the local browser and works.
	req := e.req(http.MethodGet, "http://example.invalid"+link, nil)
	req.RemoteAddr = "127.0.0.1:52000"
	if _, ok := e.srv.validateLocalToken(req, now); !ok {
		t.Fatal("a plain loopback request should pass")
	}
}

func TestIsLocalRequest(t *testing.T) {
	req, _ := http.NewRequest(http.MethodGet, "/", nil)
	req.RemoteAddr = "127.0.0.1:1000"
	if !isLocalRequest(req) {
		t.Fatal("plain loopback is local")
	}
	req.Header.Set("X-Forwarded-For", "203.0.113.9")
	if isLocalRequest(req) {
		t.Fatal("proxied traffic arrives from loopback but is not local")
	}
}

func TestLocalLoginTokenStorePrunes(t *testing.T) {
	s := &localTokenStore{}
	now := time.Date(2026, 11, 19, 10, 0, 0, 0, time.UTC)
	if !s.consume("a", now) {
		t.Fatal("first use should pass")
	}
	if s.consume("a", now) {
		t.Fatal("second use should fail")
	}
	if !s.consume("b", now.Add(2*localTokenTTL)) {
		t.Fatal("a fresh nonce should pass")
	}
	if _, ok := s.used["a"]; ok {
		t.Fatal("old nonce was not pruned")
	}
}

func TestLocalLoginJSONStillNeedsSession(t *testing.T) {
	e := newTestEnv(t)
	resp, err := http.Get(e.ts.URL + "/api/settings")
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("api without session: %d", resp.StatusCode)
	}
	var payload map[string]any
	_ = json.NewDecoder(resp.Body).Decode(&payload)
}

func TestLocalExpiredHTMLAndAuthedBypass(t *testing.T) {
	e := newTestEnv(t)
	expired, err := e.srv.LocalLoginToken(context.Background(), "/calendar", e.srv.Clock().Add(-2*localTokenTTL))
	if err != nil {
		t.Fatal(err)
	}

	// Unauthenticated expired link renders styled bilingual HTML with drag bar and /login CTA.
	req, _ := http.NewRequest(http.MethodGet, e.ts.URL+expired, nil)
	req.Header.Set("Accept-Language", "zh-CN")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := io.ReadAll(resp.Body)
	resp.Body.Close()
	body := string(raw)
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expired status = %d, want 401", resp.StatusCode)
	}
	if !strings.Contains(resp.Header.Get("Content-Type"), "text/html") || !strings.Contains(resp.Header.Get("Cache-Control"), "no-store") {
		t.Fatalf("unexpected headers: ct=%q cc=%q", resp.Header.Get("Content-Type"), resp.Header.Get("Cache-Control"))
	}
	for _, want := range []string{"mac-titlebar-drag", `href="/login"`, `href="/"`, "登录链接已失效"} {
		if !strings.Contains(body, want) {
			t.Fatalf("expired page missing %q", want)
		}
	}

	// English Accept-Language renders English copy.
	enReq, _ := http.NewRequest(http.MethodGet, e.ts.URL+expired, nil)
	enReq.Header.Set("Accept-Language", "en-US")
	enResp, err := http.DefaultClient.Do(enReq)
	if err != nil {
		t.Fatal(err)
	}
	enRaw, _ := io.ReadAll(enResp.Body)
	enResp.Body.Close()
	if !strings.Contains(string(enRaw), "Sign-in link expired") {
		t.Fatalf("expected English expired copy, got: %s", enRaw)
	}

	// Already authenticated session visiting an expired /local link redirects 303 to safe next path.
	e.login(e.password())
	noRedir := &http.Client{
		Jar: e.client.Jar,
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
	redirResp, err := noRedir.Get(e.ts.URL + expired)
	if err != nil {
		t.Fatal(err)
	}
	redirResp.Body.Close()
	if redirResp.StatusCode != http.StatusSeeOther || redirResp.Header.Get("Location") != "/calendar" {
		t.Fatalf("authed expired /local = %d loc=%q, want 303 /calendar", redirResp.StatusCode, redirResp.Header.Get("Location"))
	}

	// Login and register pages both expose .mac-titlebar-drag.
	if !strings.Contains(loginPage("", ""), `class="mac-titlebar-drag"`) {
		t.Fatal("loginPage missing .mac-titlebar-drag")
	}
	if !strings.Contains(registerPage("", "", "", ""), `class="mac-titlebar-drag"`) {
		t.Fatal("registerPage missing .mac-titlebar-drag")
	}
}

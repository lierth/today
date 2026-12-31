package host

import (
	"context"
	"encoding/json"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"today/internal/config"
	"today/internal/server"
	"today/internal/store"
)

func TestResolveWebTargetURLLocalAndRemote(t *testing.T) {
	// Local mode uses Server.LocalLoginToken.
	st, err := store.Open(filepath.Join(t.TempDir(), "today.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	logger := log.New(io.Discard, "", 0)
	srv, err := server.New(st, server.Config{Addr: "127.0.0.1:0", Dev: true, Logger: logger})
	if err != nil {
		t.Fatal(err)
	}
	localHost := New(srv, true, logger)
	localHost.mu.Lock()
	localHost.base = "http://127.0.0.1:18680"
	localHost.mu.Unlock()

	target, origin := localHost.resolveWebTargetURL("/calendar")
	if origin != "http://127.0.0.1:18680" {
		t.Fatalf("local origin = %q", origin)
	}
	if !strings.HasPrefix(target, origin+"/local?") || !strings.Contains(target, "x=%2Fcalendar") {
		t.Fatalf("local target = %q, want /local? with next=/calendar", target)
	}

	// Remote mode calls POST /api/v2/auth/handoff with Bearer token.
	var gotAuth, gotNext string
	handoffStatus := http.StatusOK
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPost && r.URL.Path == "/api/v2/auth/handoff" {
			gotAuth = r.Header.Get("Authorization")
			var body struct {
				Next string `json:"next"`
			}
			_ = json.NewDecoder(r.Body).Decode(&body)
			gotNext = body.Next
			if handoffStatus != http.StatusOK {
				w.WriteHeader(handoffStatus)
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]string{"url": "/auth/handoff?code=abc123"})
			return
		}
		w.WriteHeader(http.StatusNotFound)
	}))
	defer ts.Close()

	dataDir := t.TempDir()
	if err := saveRemoteToken(dataDir, "tok-xyz"); err != nil {
		t.Fatal(err)
	}
	rh := NewRemote(ts.URL, dataDir, true, logger)
	rh.mode = config.ModeRemote
	target, origin = rh.resolveWebTargetURL("/settings#devices")
	if origin != ts.URL {
		t.Fatalf("remote origin = %q, want %q", origin, ts.URL)
	}
	if gotAuth != "Bearer tok-xyz" || gotNext != "/settings#devices" {
		t.Fatalf("handoff req auth=%q next=%q", gotAuth, gotNext)
	}
	if target != ts.URL+"/auth/handoff?code=abc123" {
		t.Fatalf("remote target = %q", target)
	}

	// Old server returning 404 falls back gracefully to base + path.
	handoffStatus = http.StatusNotFound
	target, origin = rh.resolveWebTargetURL("/inbox")
	if origin != ts.URL || target != ts.URL+"/inbox" {
		t.Fatalf("fallback target=%q origin=%q, want %s/inbox", target, origin, ts.URL)
	}
}

func TestOpenPageUsesEmbeddedWindowHook(t *testing.T) {
	var opened []string
	h := &Host{
		openWebHook: func(path string) {
			opened = append(opened, path)
		},
	}
	p := NewPanel(h)
	ctx := context.Background()
	if err := p.OpenPage(ctx, "matrix"); err != nil {
		t.Fatal(err)
	}
	if err := p.OpenWebPath("/settings#devices"); err != nil {
		t.Fatal(err)
	}
	if err := p.OpenWebPath("//evil.com"); err != nil {
		t.Fatal(err)
	}
	want := []string{"/matrix", "/settings#devices", "/"}
	if len(opened) != len(want) {
		t.Fatalf("opened = %v, want %v", opened, want)
	}
	for i := range want {
		if opened[i] != want[i] {
			t.Fatalf("opened[%d] = %q, want %q", i, opened[i], want[i])
		}
	}
	if !sameOrigin("http://127.0.0.1:18680/inbox", "HTTP://127.0.0.1:18680") {
		t.Fatal("sameOrigin should match case-insensitively")
	}
	if sameOrigin("https://example.com/a", "http://127.0.0.1:18680") {
		t.Fatal("sameOrigin must reject cross-origin URL")
	}
	if got := deepLinkPath("today://item/abc-123"); got != "/?item=abc-123" {
		t.Fatalf("deepLinkPath = %q, want /?item=abc-123", got)
	}
	for _, stuck := range []string{"http://127.0.0.1:18680/local?n=1", "http://127.0.0.1:18680/auth/handoff?code=x", "http://127.0.0.1:18680/login"} {
		if !isAuthStuckURL(stuck) {
			t.Fatalf("expected %q to be treated as auth-stuck URL", stuck)
		}
	}
	for _, okURL := range []string{"http://127.0.0.1:18680/", "http://127.0.0.1:18680/calendar", "http://127.0.0.1:18680/settings"} {
		if isAuthStuckURL(okURL) {
			t.Fatalf("expected %q NOT to be auth-stuck", okURL)
		}
	}
	if !strings.Contains(ensureMacTitlebarDragScript, "__today_mac_drag_fallback") || !strings.Contains(ensureMacTitlebarDragScript, ".mac-titlebar-drag") {
		t.Fatal("fallback drag script missing expected selectors")
	}
}

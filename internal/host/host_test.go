package host

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/egoist/mygo"
	"today/internal/app"
	"today/internal/datahome"
)

func TestDeepLinkTarget(t *testing.T) {
	const base = "http://127.0.0.1:18680"
	cases := map[string]string{
		"":                   base + "/",
		"today://":           base + "/",
		"today://app":        base + "/",
		"today://settings":   base + "/settings",
		"today://items":      base + "/search",
		"today://item/abc":   base + "/?item=abc",
		"today://item/a/b":   base + "/search",
		"today://unknown":    base + "/",
		"https://example.co": "https://example.co",
		"garbage":            base + "/",
	}
	for raw, want := range cases {
		if got := deepLinkTarget(raw, base); got != want {
			t.Fatalf("deepLinkTarget(%q) = %q, want %q", raw, got, want)
		}
	}
}

func TestWebAddr(t *testing.T) {
	cases := map[string]string{
		"0.0.0.0:18680":     "127.0.0.1:18680",
		":18680":            "127.0.0.1:18680",
		"[::]:18680":        "127.0.0.1:18680",
		"127.0.0.1":         "127.0.0.1",
		"192.168.1.2:18680": "192.168.1.2:18680",
	}
	for in, want := range cases {
		if got := webAddr(in); got != want {
			t.Fatalf("webAddr(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestPortOf(t *testing.T) {
	cases := map[string]string{
		"0.0.0.0:18680": "18680",
		"[::]:18680":    "18680",
		"127.0.0.1:0":   "",
		"127.0.0.1":     "",
		"unix:/tmp/x":   "",
		"192.168.1:900": "900",
	}
	for in, want := range cases {
		if got := portOf(in); got != want {
			t.Fatalf("portOf(%q) = %q, want %q", in, got, want)
		}
	}
}

// A stranger can hold 127.0.0.1:18680 while Today holds the wildcard address;
// the probe must skip the stranger and keep the server that answers with our
// instance id.
func TestProbeBaseSkipsForeignListener(t *testing.T) {
	stranger := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte("ok"))
	}))
	defer stranger.Close()

	ours := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("X-Today-Instance", "abc123")
		_, _ = w.Write([]byte("ok"))
	}))
	defer ours.Close()

	idx := strings.LastIndex(ours.URL, ":")
	addr := "0.0.0.0" + ours.URL[idx:]
	base, ok := probeBase(addr, "abc123")
	if !ok {
		t.Fatalf("probeBase(%q) found no server", addr)
	}
	if base != "http://"+ours.Listener.Addr().String() {
		t.Fatalf("probeBase(%q) = %q, want our server", addr, base)
	}
	if _, ok := probeBase(addr, "other"); ok {
		t.Fatal("probeBase accepted a server with a different instance id")
	}
}

// A plain HTTP listener without the marker is not Today: probing must fail
// even though it answers 200.
func TestProbeBaseRequiresMarker(t *testing.T) {
	stranger := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte("ok"))
	}))
	defer stranger.Close()

	idx := strings.LastIndex(stranger.URL, ":")
	addr := "0.0.0.0" + stranger.URL[idx:]
	if _, ok := probeBase(addr, ""); ok {
		t.Fatal("probeBase trusted a listener that sends no instance id")
	}
}

// The quit hook runs again when the OS ends the session, so the cleanup has
// to be safe to call twice — and it must stop the background loop first, so
// nothing reads the store after it closed.
func TestCloseRunsCleanupOnce(t *testing.T) {
	h := New(nil, true, nil)
	released, stopped := 0, 0
	h.release = func() { released++ }
	h.shutdown = func() error { stopped++; return nil }

	loopDone := make(chan struct{})
	go func() {
		h.loop()
		close(loopDone)
	}()

	h.close("quit")
	h.close("session end")

	select {
	case <-loopDone:
	case <-time.After(2 * time.Second):
		t.Fatal("loop kept running after close")
	}
	if released != 1 || stopped != 1 {
		t.Fatalf("cleanup ran %d/%d times, want once each", released, stopped)
	}
}

// A shutdown error is reported but must not stop the release from happening:
// the process is going away either way.
func TestCloseReportsShutdownError(t *testing.T) {
	h := New(nil, true, nil)
	released := false
	h.release = func() { released = true }
	h.shutdown = func() error { return errors.New("boom") }

	h.close("quit")
	if !released {
		t.Fatal("release did not run before the failing shutdown")
	}
}

func TestCloseWithoutCleanupStillMarksQuitting(t *testing.T) {
	h := New(nil, true, nil)
	h.close("quit")
	h.close("session end")
	select {
	case <-h.done:
	default:
		t.Fatal("cached panel would prevent quitting without cleanup hooks")
	}
}

func TestPanelDismissRetainsContentButAllowsQuit(t *testing.T) {
	h := New(nil, true, nil)
	h.panelWanted = true
	dismiss := &mygo.CloseEvent{}
	h.onPanelClose(dismiss)
	if !dismiss.DefaultPrevented() || h.panelWanted {
		t.Fatal("dismiss should retain the WebView and cancel a pending open")
	}
	h.close("quit")
	quit := &mygo.CloseEvent{}
	h.onPanelClose(quit)
	if quit.DefaultPrevented() {
		t.Fatal("cached panel blocked app quit")
	}
}

func TestNativeThemeSource(t *testing.T) {
	for _, tc := range []struct {
		mode  string
		style string
		want  mygo.ThemeSource
	}{
		{"", "slate", mygo.ThemeSystem},
		{"", "graphite", mygo.ThemeSystem},
		{"system", "slate", mygo.ThemeSystem},
		{"system", "graphite", mygo.ThemeSystem},
		{"system", "obsidian", mygo.ThemeSystem},
		{"light", "slate", mygo.ThemeLight},
		{"light", "graphite", mygo.ThemeLight},
		{"light", "obsidian", mygo.ThemeLight},
		{"dark", "slate", mygo.ThemeDark},
		{"dark", "graphite", mygo.ThemeDark},
		{"dark", "air", mygo.ThemeDark},
		{"fixed", "slate", mygo.ThemeLight},
		{"fixed", "plonk", mygo.ThemeLight},
		{"fixed", "paper", mygo.ThemeLight},
		{"fixed", "air", mygo.ThemeLight},
		{"fixed", "graphite", mygo.ThemeDark},
		{"fixed", "obsidian", mygo.ThemeDark},
	} {
		if got := nativeThemeSource(tc.mode, tc.style); got != tc.want {
			t.Errorf("nativeThemeSource(%q, %q) = %q, want %q", tc.mode, tc.style, got, tc.want)
		}
	}
}

func TestLoginSettingWithTrayDoesNotDeadlock(t *testing.T) {
	h := New(nil, true, nil)
	h.settings = map[string]string{"open_at_login": "false"}
	h.tray = &mygo.Tray{}
	changed := make(chan bool, 1)
	go func() {
		changed <- h.setSettings(map[string]string{"open_at_login": "true"})
	}()
	select {
	case got := <-changed:
		if !got || h.setting("open_at_login") != "true" {
			t.Fatal("login setting was not applied")
		}
	case <-time.After(time.Second):
		t.Fatal("updating settings with an existing tray deadlocked")
	}
}

func TestTrayTitleIsOptional(t *testing.T) {
	for _, tc := range []struct {
		name     string
		settings map[string]string
		want     string
	}{
		{"default", nil, "icon"},
		{"hidden", map[string]string{"tray_mode": "icon"}, "icon"},
		{"progress", map[string]string{"tray_mode": "progress"}, "progress"},
		{"next", map[string]string{"tray_mode": "next"}, "next"},
		{"legacy shown", map[string]string{"tray_title": "true"}, "progress"},
		{"legacy hidden", map[string]string{"tray_title": "false"}, "icon"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			h := New(nil, true, nil)
			h.settings = tc.settings
			if got := h.trayMode(); got != tc.want {
				t.Fatalf("trayMode = %q, want %q", got, tc.want)
			}
			if tc.want == "icon" && h.title() != "" {
				t.Fatal("icon-only mode still shows a title")
			}
		})
	}
}

func TestResolveWaitAddrAndWaitForBase(t *testing.T) {
	home := t.TempDir()
	t.Setenv(datahome.EnvOverride, home)

	// Missing run/addr falls back to app.DefaultAddr.
	if got := resolveWaitAddr(""); got != app.DefaultAddr {
		t.Fatalf("fallback resolveWaitAddr = %q, want %q", got, app.DefaultAddr)
	}
	// Explicit flag wins over run/addr.
	if got := resolveWaitAddr("127.0.0.1:19001"); got != "127.0.0.1:19001" {
		t.Fatalf("explicit resolveWaitAddr = %q", got)
	}

	// Start a fake Today server and advertise its addr via run/addr.
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/healthz" {
			w.Header().Set("X-Today-Instance", "inst-be10")
			_, _ = w.Write([]byte("ok"))
			return
		}
		w.WriteHeader(http.StatusNotFound)
	}))
	defer ts.Close()
	activeAddr := strings.TrimPrefix(ts.URL, "http://")
	addrFile := datahome.AddrPath(home)
	if err := os.MkdirAll(filepath.Dir(addrFile), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(addrFile, []byte(activeAddr+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if got := resolveWaitAddr(""); got != activeAddr {
		t.Fatalf("resolveWaitAddr from run/addr = %q, want %q", got, activeAddr)
	}
	if got := waitForBase(""); got != ts.URL {
		t.Fatalf("waitForBase = %q, want %q", got, ts.URL)
	}
}

package server

import (
	"context"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestValidateAddr(t *testing.T) {
	good := []string{"18680", ":18680", "0.0.0.0:18680", "127.0.0.1:9000", "[::1]:9001"}
	for _, addr := range good {
		if err := ValidateAddr(addr); err != nil {
			t.Errorf("ValidateAddr(%q): %v", addr, err)
		}
	}
	bad := []string{"", "   ", "0", ":0", ":99999", "abc", "host:port", ":70000"}
	for _, addr := range bad {
		if err := ValidateAddr(addr); err == nil {
			t.Errorf("ValidateAddr(%q): want error", addr)
		}
	}
}

func TestNormalizeAddr(t *testing.T) {
	cases := map[string]string{
		"8788":           ":8788",
		":8788":          ":8788",
		"0.0.0.0:8788":   "0.0.0.0:8788",
		"127.0.0.1:9000": "127.0.0.1:9000",
		"":               "",
	}
	for in, want := range cases {
		if got := NormalizeAddr(in); got != want {
			t.Errorf("NormalizeAddr(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestExpandAddrKeepsHost(t *testing.T) {
	cases := []struct{ current, input, want string }{
		{"127.0.0.1:8891", "8892", "127.0.0.1:8892"},
		{"[::]:18680", "8892", "[::]:8892"},
		{"0.0.0.0:18680", "8892", "0.0.0.0:8892"},
		{"127.0.0.1:8891", "0.0.0.0:8892", "0.0.0.0:8892"},
		{"127.0.0.1:8891", ":8892", ":8892"},
		{"127.0.0.1:8891", "", ""},
	}
	for _, c := range cases {
		if got := ExpandAddr(c.current, c.input); got != c.want {
			t.Errorf("ExpandAddr(%q, %q) = %q, want %q", c.current, c.input, got, c.want)
		}
	}
}

func TestSameListen(t *testing.T) {
	same := [][2]string{
		{":18680", "0.0.0.0:18680"},
		{":18680", "[::]:18680"},
		{"18680", ":18680"},
		{"127.0.0.1:18680", "127.0.0.1:18680"},
	}
	for _, p := range same {
		if !sameListen(p[0], p[1]) {
			t.Errorf("sameListen(%q, %q) = false, want true", p[0], p[1])
		}
	}
	diff := [][2]string{
		{"127.0.0.1:18680", "0.0.0.0:18680"},
		{"127.0.0.1:18680", "127.0.0.1:18681"},
		{"0.0.0.0:18680", "192.168.1.2:18680"},
	}
	for _, p := range diff {
		if sameListen(p[0], p[1]) {
			t.Errorf("sameListen(%q, %q) = true, want false", p[0], p[1])
		}
	}
}

// A rejected port must leave the listener untouched: the user would otherwise
// lose access to the page that reports the mistake. The port is changed from
// the Mac app's settings window, so the check is on the method it calls; the
// HTTP door answers 404 and changes nothing either.
func TestSettingsRejectsBadPort(t *testing.T) {
	e := newTestEnv(t)
	before := e.srv.Addr()
	if err := e.srv.SetListenAddr("99999"); err == nil {
		t.Fatal("an impossible port was accepted")
	}
	if after := e.srv.Addr(); after != before {
		t.Fatalf("addr moved from %q to %q", before, after)
	}

	e.login(e.password())
	resp := e.apiCall("PUT", "/api/v2/listen", map[string]string{"listen": "99999"})
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("HTTP listen: %d, want 404", resp.StatusCode)
	}
	if after := e.srv.Addr(); after != before {
		t.Fatalf("addr moved from %q to %q", before, after)
	}
}

func TestRunAddrWriteRebindAndSafeRemove(t *testing.T) {
	e := newTestEnv(t)
	runDir := filepath.Join(t.TempDir(), "run")
	srv, err := New(e.st, Config{
		Addr:   "127.0.0.1:0",
		Dev:    true,
		Logger: log.New(io.Discard, "", 0),
		Paths:  Paths{Run: runDir},
	})
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	if err := srv.Start(ctx); err != nil {
		t.Fatal(err)
	}
	addrPath := filepath.Join(runDir, "addr")
	raw, err := os.ReadFile(addrPath)
	if err != nil {
		t.Fatalf("run/addr not written: %v", err)
	}
	firstAddr := strings.TrimSpace(string(raw))
	if firstAddr != srv.Addr() {
		t.Fatalf("run/addr = %q, want %q", firstAddr, srv.Addr())
	}
	if info, err := os.Stat(addrPath); err != nil || info.Mode().Perm() != 0o600 {
		t.Fatalf("run/addr mode = %v, err=%v (want 0600)", info.Mode().Perm(), err)
	}

	// Rebind to a concrete free port updates run/addr atomically.
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	nextAddr := ln.Addr().String()
	_ = ln.Close()
	if err := srv.Rebind(nextAddr); err != nil {
		t.Fatal(err)
	}
	raw, err = os.ReadFile(addrPath)
	if err != nil {
		t.Fatal(err)
	}
	secondAddr := strings.TrimSpace(string(raw))
	if secondAddr != srv.Addr() || secondAddr == firstAddr {
		t.Fatalf("run/addr after rebind = %q, server=%q, first=%q", secondAddr, srv.Addr(), firstAddr)
	}

	// If another instance overwrites run/addr, Shutdown must NOT remove it.
	if err := os.WriteFile(addrPath, []byte("127.0.0.1:19999\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	sctx, scancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer scancel()
	if err := srv.Shutdown(sctx); err != nil {
		t.Fatal(err)
	}
	if raw, err := os.ReadFile(addrPath); err != nil || strings.TrimSpace(string(raw)) != "127.0.0.1:19999" {
		t.Fatalf("Shutdown clobbered newer instance run/addr: %q, err=%v", string(raw), err)
	}

	// Normal Shutdown deletes the file it owns.
	srv2, err := New(e.st, Config{
		Addr:   "127.0.0.1:0",
		Dev:    true,
		Logger: log.New(io.Discard, "", 0),
		Paths:  Paths{Run: runDir},
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := srv2.Start(ctx); err != nil {
		t.Fatal(err)
	}
	if err := srv2.Shutdown(sctx); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(addrPath); !os.IsNotExist(err) {
		t.Fatalf("expected run/addr removed on Shutdown, err=%v", err)
	}
}

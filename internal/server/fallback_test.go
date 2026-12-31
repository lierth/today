package server

import (
	"context"
	"io"
	"log"
	"net"
	"net/http"
	"path/filepath"
	"strconv"
	"testing"
	"time"

	"today/internal/store"
)

// The GUI must come up even when the configured port is taken: without a
// running app there is no settings page to fix the port from.
func TestStartFallsBackToNearbyPort(t *testing.T) {
	for _, host := range []string{"127.0.0.1", "0.0.0.0"} {
		t.Run(host, func(t *testing.T) { testStartFallsBackToNearbyPort(t, host) })
	}
}

func testStartFallsBackToNearbyPort(t *testing.T, host string) {
	t.Helper()
	busy, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = busy.Close() }()
	busyPort := strconv.Itoa(busy.Addr().(*net.TCPAddr).Port)
	addr := net.JoinHostPort(host, busyPort)

	dir := t.TempDir()
	st, err := store.Open(filepath.Join(dir, "today.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = st.Close() }()
	srv, err := New(st, Config{Addr: addr, DataDir: dir, Dev: true, FallbackPort: true, Logger: log.New(io.Discard, "", 0)})
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	if err := srv.Start(ctx); err != nil {
		t.Fatalf("Start: %v", err)
	}
	defer func() {
		sctx, scancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer scancel()
		_ = srv.Shutdown(sctx)
	}()
	if srv.Port() == busyPort {
		t.Fatalf("still on the busy port %s", busyPort)
	}
	if srv.BindNote() == "" {
		t.Fatal("BindNote empty after fallback")
	}
	client := &http.Client{Timeout: 2 * time.Second}
	resp, err := client.Get("http://" + net.JoinHostPort("127.0.0.1", srv.Port()) + "/healthz")
	if err != nil {
		t.Fatalf("fallback listener unreachable: %v", err)
	}
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusOK || resp.Header.Get("X-Today-Instance") != srv.InstanceID() {
		t.Fatalf("healthz did not reach the fallback server: %d", resp.StatusCode)
	}
}

func TestStartRefusesToFallBackWhenNotAllowed(t *testing.T) {
	busy, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = busy.Close() }()
	dir := t.TempDir()
	st, err := store.Open(filepath.Join(dir, "today.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = st.Close() }()
	srv, err := New(st, Config{Addr: busy.Addr().String(), DataDir: dir, Dev: true, Logger: log.New(io.Discard, "", 0)})
	if err != nil {
		t.Fatal(err)
	}
	if err := srv.Start(context.Background()); err == nil {
		t.Fatal("want a bind error for the CLI path")
	}
}

func TestNextFreeListener(t *testing.T) {
	busy, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = busy.Close() }()
	addr := busy.Addr().String()
	ln, err := nextFreeListener(addr)
	if err != nil {
		t.Fatalf("nextFreeListener: %v", err)
	}
	got := ln.Addr().String()
	_ = ln.Close()
	if got == addr {
		t.Fatalf("returned the busy address %s", got)
	}
}

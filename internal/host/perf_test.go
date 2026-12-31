package host

import (
	"context"
	"os"
	"testing"
	"time"
)

func TestRemoteClientTokenCache(t *testing.T) {
	dir := t.TempDir()
	if err := saveRemoteToken(dir, "tok-first"); err != nil {
		t.Fatal(err)
	}
	c := newRemoteClient("http://example.test", dir)
	if got := c.token(context.Background()); got != "tok-first" {
		t.Fatalf("first token = %q, want tok-first", got)
	}
	// Cached hit returns same value.
	if got := c.token(context.Background()); got != "tok-first" {
		t.Fatalf("cached token = %q, want tok-first", got)
	}
	// Updating file (new size/mtime) refreshes cache.
	if err := saveRemoteToken(dir, "tok-second-updated"); err != nil {
		t.Fatal(err)
	}
	if got := c.token(context.Background()); got != "tok-second-updated" {
		t.Fatalf("updated token = %q, want tok-second-updated", got)
	}
	// Deleting file clears cache.
	if err := os.Remove(remoteTokenPath(dir)); err != nil {
		t.Fatal(err)
	}
	if got := c.token(context.Background()); got != "" {
		t.Fatalf("deleted token = %q, want empty", got)
	}
}

func TestHostKickDebounceCoalescesBurst(t *testing.T) {
	h := &Host{wake: make(chan struct{}, 8)}
	for i := 0; i < 10; i++ {
		h.kick()
		time.Sleep(5 * time.Millisecond)
	}
	select {
	case <-h.wake:
	case <-time.After(300 * time.Millisecond):
		t.Fatal("expected debounced kick signal")
	}
	select {
	case <-h.wake:
		t.Fatal("expected burst to coalesce into a single wake signal")
	case <-time.After(100 * time.Millisecond):
	}
}

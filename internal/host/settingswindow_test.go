package host

import (
	"log"
	"io"
	"sync"
	"testing"
	"time"
)

func TestScheduleNativeThemeDelayDebounceAndSystemImmediate(t *testing.T) {
	h := NewOnboarding(t.TempDir(), true, log.New(io.Discard, "", 0))
	var mu sync.Mutex
	var calls []string
	h.applyNativeTheme = func(mode, style string) {
		mu.Lock()
		calls = append(calls, mode+":"+style)
		mu.Unlock()
	}

	// 1) Explicit light/dark defers execution, and rapid consecutive switches
	//    cancel the earlier timer so only the last one fires.
	h.scheduleNativeTheme("dark", "graphite", 40*time.Millisecond)
	h.scheduleNativeTheme("light", "slate", 40*time.Millisecond)
	// syncNativeThemeIfIdle must not cut short the pending transition.
	h.syncNativeThemeIfIdle("dark", "graphite")

	mu.Lock()
	if len(calls) != 0 {
		t.Fatalf("expected deferred call, got early %v", calls)
	}
	mu.Unlock()

	time.Sleep(80 * time.Millisecond)
	mu.Lock()
	if len(calls) != 1 || calls[0] != "light:slate" {
		t.Fatalf("calls after debounce = %v, want [light:slate]", calls)
	}
	calls = nil
	mu.Unlock()

	// 2) Switching to system executes immediately and cancels any pending timer.
	h.scheduleNativeTheme("dark", "graphite", 200*time.Millisecond)
	h.scheduleNativeTheme("system", "slate", 200*time.Millisecond)
	mu.Lock()
	if len(calls) != 1 || calls[0] != "system:slate" {
		t.Fatalf("system switch calls = %v, want [system:slate]", calls)
	}
	calls = nil
	mu.Unlock()

	// 3) close() cancels pending timer cleanly.
	h.scheduleNativeTheme("dark", "graphite", 40*time.Millisecond)
	h.close("test")
	time.Sleep(80 * time.Millisecond)
	mu.Lock()
	if len(calls) != 0 {
		t.Fatalf("timer fired after close: %v", calls)
	}
	mu.Unlock()
}

package server

import (
	"bytes"
	"encoding/json"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

type lockedBuffer struct {
	mu  sync.Mutex
	buf bytes.Buffer
}

func (b *lockedBuffer) Write(p []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.Write(p)
}

func (b *lockedBuffer) String() string {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.String()
}

func TestDiagnosticsMiddlewarePanicLevelsAndRedaction(t *testing.T) {
	prevSlow := diagSlowThreshold
	diagSlowThreshold = 15 * time.Millisecond
	t.Cleanup(func() { diagSlowThreshold = prevSlow })

	var logBuf lockedBuffer
	s := &Server{log: log.New(&logBuf, "", 0)}

	mux := http.NewServeMux()
	mux.HandleFunc("GET /panic", func(w http.ResponseWriter, r *http.Request) {
		panic("boom-test")
	})
	mux.HandleFunc("GET /api/v2/fail", func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, "bad", http.StatusInternalServerError)
	})
	mux.HandleFunc("GET /api/v2/warn", func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, "nope", http.StatusUnauthorized)
	})
	mux.HandleFunc("POST /api/v2/write", func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	})
	mux.HandleFunc("GET /slow", func(w http.ResponseWriter, r *http.Request) {
		time.Sleep(30 * time.Millisecond)
		w.WriteHeader(http.StatusOK)
	})
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	})
	h := s.withDiagnostics(mux)

	// Panic recovery.
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/panic?token=super-secret", nil))
	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("panic status = %d, want 500", rec.Code)
	}

	// 5xx, 4xx, WRITE, SLOW, and quiet GET 200.
	for _, tc := range []struct {
		method string
		target string
	}{
		{http.MethodGet, "/api/v2/fail?key=secret-key"},
		{http.MethodGet, "/api/v2/warn?token=warn-secret"},
		{http.MethodPost, "/api/v2/write?password=pw-secret"},
		{http.MethodGet, "/slow"},
		{http.MethodGet, "/healthz"},
	} {
		req := httptest.NewRequest(tc.method, tc.target, strings.NewReader(`{"password":"body-secret"}`))
		req.Header.Set("Authorization", "Bearer header-secret-token")
		req.Header.Set("Cookie", "today_session=cookie-secret")
		w := httptest.NewRecorder()
		h.ServeHTTP(w, req)
	}

	logged := logBuf.String()
	for _, want := range []string{
		"[diag] PANIC",
		"[diag] ERROR",
		"[diag] WARN",
		"[diag] WRITE",
		"[diag] SLOW",
	} {
		if !strings.Contains(logged, want) {
			t.Fatalf("diag log missing %q:\n%s", want, logged)
		}
	}
	if strings.Contains(logged, "/healthz") {
		t.Fatalf("fast GET /healthz should not spam diag log:\n%s", logged)
	}
	for _, secret := range []string{
		"super-secret",
		"secret-key",
		"warn-secret",
		"pw-secret",
		"body-secret",
		"header-secret-token",
		"cookie-secret",
	} {
		if strings.Contains(logged, secret) {
			t.Fatalf("diag log leaked secret %q:\n%s", secret, logged)
		}
	}
}

func TestAdminLogsEndpointsAndAuth(t *testing.T) {
	e := newTestEnv(t)
	e.login(e.password())

	logsDir := filepath.Join(t.TempDir(), "logs")
	e.srv.cfg.Paths.Logs = logsDir
	e.srv.cfg.LogKeepDays = 14

	// Empty / missing logs dir returns 200 with empty arrays.
	emptyResp := e.get("/api/v2/admin/logs")
	defer emptyResp.Body.Close()
	if emptyResp.StatusCode != http.StatusOK {
		t.Fatalf("empty admin logs status = %d, want 200", emptyResp.StatusCode)
	}
	if cc := emptyResp.Header.Get("Cache-Control"); cc != "no-store" {
		t.Fatalf("Cache-Control = %q, want no-store", cc)
	}

	// Write a sample log file.
	if err := os.MkdirAll(logsDir, 0o700); err != nil {
		t.Fatal(err)
	}
	logPath := filepath.Join(logsDir, "today-2026-12-31.log")
	var sample strings.Builder
	for i := 1; i <= 15; i++ {
		sample.WriteString("line-" + string(rune('a'+i-1)) + "\n")
	}
	if err := os.WriteFile(logPath, []byte(sample.String()), 0o600); err != nil {
		t.Fatal(err)
	}

	// Admin reads tail with lines=10.
	resp := e.get("/api/v2/admin/logs?lines=10")
	body, _ := io.ReadAll(resp.Body)
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("admin logs status = %d, body=%s", resp.StatusCode, string(body))
	}
	var payload struct {
		Dir        string        `json:"dir"`
		KeepDays   int           `json:"keep_days"`
		MaxTotalMB int           `json:"max_total_mb"`
		TotalBytes int64         `json:"total_bytes"`
		Files      []logFileInfo `json:"files"`
		Lines      []string      `json:"lines"`
	}
	if err := json.Unmarshal(body, &payload); err != nil {
		t.Fatalf("decode admin logs: %v", err)
	}
	if payload.Dir != logsDir || payload.KeepDays != 14 || payload.MaxTotalMB != 50 {
		t.Fatalf("unexpected metadata: %+v", payload)
	}
	if len(payload.Files) != 1 || payload.Files[0].Name != "today-2026-12-31.log" {
		t.Fatalf("unexpected files: %+v", payload.Files)
	}
	if len(payload.Lines) != 10 || payload.Lines[0] != "line-f" || payload.Lines[9] != "line-o" {
		t.Fatalf("unexpected tail lines: %+v", payload.Lines)
	}

	// Admin downloads latest log.
	dl := e.get("/api/v2/admin/logs/download")
	dlBody, _ := io.ReadAll(dl.Body)
	_ = dl.Body.Close()
	if dl.StatusCode != http.StatusOK {
		t.Fatalf("download status = %d, want 200", dl.StatusCode)
	}
	if ct := dl.Header.Get("Content-Type"); !strings.HasPrefix(ct, "text/plain") {
		t.Fatalf("download Content-Type = %q", ct)
	}
	if cd := dl.Header.Get("Content-Disposition"); !strings.Contains(cd, "attachment; filename=\"today-diag-") {
		t.Fatalf("download Content-Disposition = %q", cd)
	}
	if string(dlBody) != sample.String() {
		t.Fatalf("download body mismatch")
	}

	// Register a normal member and confirm 403 on both admin log routes.
	var invResp struct {
		Invite struct {
			Code string `json:"code"`
		} `json:"invite"`
	}
	e.apiJSON("POST", "/api/v2/admin/invites", map[string]any{"max_uses": 1, "expires_in_days": 7}, &invResp)
	form := url.Values{
		"code":             {invResp.Invite.Code},
		"username":         {"memberlog"},
		"display_name":     {"Member"},
		"password":         {"memberpass123"},
		"password_confirm": {"memberpass123"},
	}
	regReq, _ := http.NewRequest(http.MethodPost, e.ts.URL+"/register", strings.NewReader(form.Encode()))
	regReq.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	regReq.Header.Set("Origin", e.ts.URL)
	regResp, err := http.DefaultTransport.RoundTrip(regReq)
	if err != nil {
		t.Fatal(err)
	}
	_ = regResp.Body.Close()
	tokReq, _ := http.NewRequest(http.MethodPost, e.ts.URL+"/api/v2/auth/token", strings.NewReader(`{"username":"memberlog","password":"memberpass123"}`))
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

	for _, p := range []string{"/api/v2/admin/logs", "/api/v2/admin/logs/download"} {
		req, _ := http.NewRequest(http.MethodGet, e.ts.URL+p, nil)
		req.Header.Set("Authorization", "Bearer "+tokOut.Token)
		r, err := http.DefaultTransport.RoundTrip(req)
		if err != nil {
			t.Fatal(err)
		}
		_ = r.Body.Close()
		if r.StatusCode != http.StatusForbidden {
			t.Fatalf("member GET %s = %d, want 403", p, r.StatusCode)
		}
	}
}

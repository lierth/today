package server

import (
	"bytes"
	"compress/gzip"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"today/internal/store"
)

func TestWithGzipCompressesTextAndSkipsBinary(t *testing.T) {
	mux := http.NewServeMux()
	bigJSON := `{"message":"` + strings.Repeat("today-board-", 40) + `"}`
	mux.HandleFunc("GET /data.json", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.Header().Set("Content-Length", "999")
		_, _ = io.WriteString(w, bigJSON)
	})
	smallJSON := `{"ok":true}`
	mux.HandleFunc("GET /small.json", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		_, _ = io.WriteString(w, smallJSON)
	})
	mux.HandleFunc("GET /img.png", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "image/png")
		_, _ = w.Write([]byte("PNG-RAW-DATA"))
	})
	mux.HandleFunc("GET /backup.tar.gz", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/gzip")
		_, _ = w.Write([]byte("GZ-RAW-DATA"))
	})
	mux.HandleFunc("GET /bin", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/octet-stream")
		_, _ = w.Write([]byte("OCTET-RAW"))
	})
	mux.HandleFunc("GET /preencoded", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/plain")
		w.Header().Set("Content-Encoding", "br")
		_, _ = w.Write([]byte("already-encoded"))
	})
	mux.HandleFunc("GET /stream", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		if f, ok := w.(http.Flusher); ok {
			_, _ = w.Write([]byte("data: hi\n\n"))
			f.Flush()
		}
	})
	h := withGzip(mux)

	// Compressible JSON with Accept-Encoding: gzip.
	req := httptest.NewRequest(http.MethodGet, "/data.json", nil)
	req.Header.Set("Accept-Encoding", "gzip, deflate")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if got := rec.Header().Get("Content-Encoding"); got != "gzip" {
		t.Fatalf("data.json Content-Encoding = %q, want gzip", got)
	}
	if !strings.Contains(rec.Header().Get("Vary"), "Accept-Encoding") {
		t.Fatalf("data.json Vary = %q, want Accept-Encoding", rec.Header().Get("Vary"))
	}
	if cl := rec.Header().Get("Content-Length"); cl != "" {
		t.Fatalf("data.json Content-Length = %q, want deleted", cl)
	}
	zr, err := gzip.NewReader(bytes.NewReader(rec.Body.Bytes()))
	if err != nil {
		t.Fatalf("gzip reader: %v", err)
	}
	defer zr.Close()
	decoded, err := io.ReadAll(zr)
	if err != nil || string(decoded) != bigJSON {
		t.Fatalf("decoded mismatch: err=%v len=%d want=%d", err, len(decoded), len(bigJSON))
	}

	// Small JSON (<256B) stays uncompressed to avoid gzip header bloat.
	reqSmall := httptest.NewRequest(http.MethodGet, "/small.json", nil)
	reqSmall.Header.Set("Accept-Encoding", "gzip")
	recSmall := httptest.NewRecorder()
	h.ServeHTTP(recSmall, reqSmall)
	if ce := recSmall.Header().Get("Content-Encoding"); ce != "" {
		t.Fatalf("small.json Content-Encoding = %q, want empty", ce)
	}
	if recSmall.Body.String() != smallJSON {
		t.Fatalf("small.json body = %q, want %q", recSmall.Body.String(), smallJSON)
	}

	// q=0 disables gzip.
	reqNoQ := httptest.NewRequest(http.MethodGet, "/data.json", nil)
	reqNoQ.Header.Set("Accept-Encoding", "gzip;q=0")
	recNoQ := httptest.NewRecorder()
	h.ServeHTTP(recNoQ, reqNoQ)
	if recNoQ.Header().Get("Content-Encoding") != "" {
		t.Fatalf("gzip;q=0 should not compress")
	}

	// Binary / pre-encoded / SSE skipped.
	for _, tc := range []struct {
		path string
		want string
	}{
		{"/img.png", "PNG-RAW-DATA"},
		{"/backup.tar.gz", "GZ-RAW-DATA"},
		{"/bin", "OCTET-RAW"},
		{"/preencoded", "already-encoded"},
		{"/stream", "data: hi\n\n"},
	} {
		r := httptest.NewRequest(http.MethodGet, tc.path, nil)
		r.Header.Set("Accept-Encoding", "gzip")
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if ce := w.Header().Get("Content-Encoding"); ce == "gzip" {
			t.Fatalf("%s must not be gzip-compressed", tc.path)
		}
		if w.Body.String() != tc.want {
			t.Fatalf("%s body = %q, want %q", tc.path, w.Body.String(), tc.want)
		}
	}
}

func TestUserCacheInvalidationOnPasswordAndLogoutAll(t *testing.T) {
	ctx := context.Background()
	e := newTestEnv(t)
	adminPW := e.password()
	e.login(adminPW)

	// Create invite and register alice.
	var invResp struct {
		Invite struct {
			Code string `json:"code"`
		} `json:"invite"`
	}
	e.apiJSON("POST", "/api/v2/admin/invites", map[string]any{"max_uses": 1, "expires_in_days": 7}, &invResp)
	form := url.Values{
		"code":             {invResp.Invite.Code},
		"username":         {"alice"},
		"display_name":     {"Alice"},
		"password":         {"alice-pw-123"},
		"password_confirm": {"alice-pw-123"},
	}
	regReq, err := http.NewRequest(http.MethodPost, e.ts.URL+"/register", strings.NewReader(form.Encode()))
	if err != nil {
		t.Fatal(err)
	}
	regReq.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	regReq.Header.Set("Origin", e.ts.URL)
	regResp, err := http.DefaultTransport.RoundTrip(regReq)
	if err != nil {
		t.Fatalf("register: %v", err)
	}
	_ = regResp.Body.Close()
	if regResp.StatusCode != http.StatusFound {
		t.Fatalf("register status = %d, want 302", regResp.StatusCode)
	}

	issueToken := func(username, password string) string {
		t.Helper()
		b, _ := json.Marshal(map[string]string{"username": username, "password": password})
		req := httptest.NewRequest(http.MethodPost, "/api/v2/auth/token", bytes.NewReader(b))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("X-Today-Client", "1")
		rec := httptest.NewRecorder()
		e.srv.Handler().ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("issue token (%s) status = %d body=%s", username, rec.Code, rec.Body.String())
		}
		var out struct {
			Token string `json:"token"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
			t.Fatal(err)
		}
		return out.Token
	}

	aliceTok := issueToken("alice", "alice-pw-123")
	alice, err := e.st.GetUserByUsername(ctx, "alice")
	if err != nil {
		t.Fatalf("get alice: %v", err)
	}
	// Warm the cache.
	if _, err := e.srv.cachedUserByID(ctx, alice.ID); err != nil {
		t.Fatalf("warm cache: %v", err)
	}
	e.srv.userCacheMu.RLock()
	_, cached := e.srv.userCache[alice.ID]
	e.srv.userCacheMu.RUnlock()
	if !cached {
		t.Fatal("expected alice in userCache after cachedUserByID")
	}

	// Logout-all must invalidate cache immediately so the old Bearer token fails at once (not after 3s).
	req := httptest.NewRequest(http.MethodPost, "/api/v2/account/logout-all", nil)
	req.Header.Set("Authorization", "Bearer "+aliceTok)
	req.Header.Set("X-Today-Client", "1")
	rec := httptest.NewRecorder()
	e.srv.Handler().ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("logout-all status = %d body=%s", rec.Code, rec.Body.String())
	}

	check := httptest.NewRequest(http.MethodGet, "/api/v2/account", nil)
	check.Header.Set("Authorization", "Bearer "+aliceTok)
	checkRec := httptest.NewRecorder()
	e.srv.Handler().ServeHTTP(checkRec, check)
	if checkRec.Code != http.StatusUnauthorized {
		t.Fatalf("old token after logout-all = %d, want 401 immediately", checkRec.Code)
	}

	// Fresh token invalidated immediately when admin resets member password.
	aliceTok2 := issueToken("alice", "alice-pw-123")
	if _, err := e.srv.cachedUserByID(ctx, alice.ID); err != nil {
		t.Fatal(err)
	}
	adminTok := issueToken("admin", adminPW)
	resetReq := httptest.NewRequest(http.MethodPatch, "/api/v2/admin/users/"+alice.ID, strings.NewReader(`{"new_password":"alice-new-pw-456"}`))
	resetReq.Header.Set("Authorization", "Bearer "+adminTok)
	resetReq.Header.Set("Content-Type", "application/json")
	resetReq.Header.Set("X-Today-Client", "1")
	resetRec := httptest.NewRecorder()
	e.srv.Handler().ServeHTTP(resetRec, resetReq)
	if resetRec.Code != http.StatusOK {
		t.Fatalf("admin reset status = %d body=%s", resetRec.Code, resetRec.Body.String())
	}
	check2 := httptest.NewRequest(http.MethodGet, "/api/v2/account", nil)
	check2.Header.Set("Authorization", "Bearer "+aliceTok2)
	check2Rec := httptest.NewRecorder()
	e.srv.Handler().ServeHTTP(check2Rec, check2)
	if check2Rec.Code != http.StatusUnauthorized {
		t.Fatalf("old token after admin password reset = %d, want 401 immediately", check2Rec.Code)
	}

	// Owner SetPassword also invalidates immediately.
	if _, err := e.srv.cachedUserByID(ctx, store.OwnerUserID); err != nil {
		t.Fatal(err)
	}
	if err := e.srv.SetPassword(ctx, "owner-new-pw-999"); err != nil {
		t.Fatal(err)
	}
	e.srv.userCacheMu.RLock()
	_, ownerStillCached := e.srv.userCache[store.OwnerUserID]
	e.srv.userCacheMu.RUnlock()
	if ownerStillCached {
		t.Fatal("expected owner cache entry to be invalidated immediately on SetPassword")
	}

	// Expired TTL refreshes from DB automatically.
	e.srv.userCacheMu.Lock()
	e.srv.userCache[alice.ID] = cachedUser{user: alice, expiresAt: time.Now().Add(-time.Second)}
	e.srv.userCacheMu.Unlock()
	refreshed, err := e.srv.cachedUserByID(ctx, alice.ID)
	if err != nil {
		t.Fatal(err)
	}
	if refreshed.TokenVersion <= alice.TokenVersion {
		t.Fatalf("expected refreshed token_version > %d, got %d", alice.TokenVersion, refreshed.TokenVersion)
	}
}

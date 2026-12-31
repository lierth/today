package host

import (
	"context"
	"encoding/json"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"today/internal/config"
	"today/internal/server"
	"today/internal/store"
)

func TestCompleteOnboardingLocalAndRemote(t *testing.T) {
	// Local mode rejects empty/short password and invalid username before creating DB.
	localDir := t.TempDir()
	hLocal := NewOnboarding(localDir, true, log.New(io.Discard, "", 0))
	localRestarts := 0
	hLocal.restart = func() error { localRestarts++; return nil }
	pLocal := NewPanel(hLocal)
	if !hLocal.isOnboarding() {
		t.Fatal("expected onboarding mode")
	}

	if _, err := pLocal.CompleteOnboarding(context.Background(), "local", "", "owner1", ""); err == nil || !strings.Contains(err.Error(), "至少 8 位") {
		t.Fatalf("empty local password err = %v", err)
	}
	if _, err := pLocal.CompleteOnboarding(context.Background(), "local", "", "owner1", "short"); err == nil || !strings.Contains(err.Error(), "至少 8 位") {
		t.Fatalf("short local password err = %v", err)
	}
	if _, err := os.Stat(filepath.Join(localDir, "today.db")); !os.IsNotExist(err) {
		t.Fatal("invalid local onboarding must not create today.db")
	}

	// Valid local onboarding creates today.db with custom username/password and restarts.
	res, err := pLocal.CompleteOnboarding(context.Background(), "local", "", "mzc_owner", "strongpass123")
	if err != nil || !res.OK || res.Message != "账号已创建，正在启动本地服务" {
		t.Fatalf("CompleteOnboarding(local) = %+v, err=%v", res, err)
	}
	if localRestarts != 1 {
		t.Fatalf("local restarts = %d, want 1", localRestarts)
	}
	savedLocal, err := config.Load(localDir)
	if err != nil || savedLocal.Mode != config.ModeLocal {
		t.Fatalf("saved local config = %+v, err=%v", savedLocal, err)
	}
	st, err := store.Open(filepath.Join(localDir, "today.db"))
	if err != nil {
		t.Fatalf("open created today.db: %v", err)
	}
	defer st.Close()
	owner, err := st.GetUserByID(context.Background(), store.OwnerUserID)
	if err != nil || owner.Username != "mzc_owner" || owner.Role != store.RoleAdmin {
		t.Fatalf("owner user = %+v, err=%v", owner, err)
	}
	srv, err := server.New(st, server.Config{DataDir: localDir, Dev: true, Logger: log.New(io.Discard, "", 0)})
	if err != nil {
		t.Fatal(err)
	}
	if ok, err := srv.CheckPassword(context.Background(), "strongpass123"); err != nil || !ok {
		t.Fatalf("CheckPassword failed: ok=%v err=%v", ok, err)
	}

	// Mock remote server for TestBackendConnection + remote onboarding.
	var tokenHits int
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/api/version":
			_ = json.NewEncoder(w).Encode(map[string]string{"version": "0.5.4", "build_id": "test"})
		case r.Method == http.MethodPost && r.URL.Path == "/api/v2/auth/token":
			tokenHits++
			var body struct {
				Username string `json:"username"`
				Password string `json:"password"`
			}
			_ = json.NewDecoder(r.Body).Decode(&body)
			if body.Username != "alice" || body.Password != "alicepass123" {
				w.WriteHeader(http.StatusUnauthorized)
				_ = json.NewEncoder(w).Encode(map[string]string{"error": "用户名或密码不对"})
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]string{"token": "tok-onboard-secret"})
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer ts.Close()

	remDir := t.TempDir()
	hRem := NewOnboarding(remDir, true, log.New(io.Discard, "", 0))
	remRestarts := 0
	hRem.restart = func() error { remRestarts++; return nil }
	pRem := NewPanel(hRem)

	// TestBackendConnection works in onboarding mode (srv == nil && remote == nil).
	conn, err := pRem.TestBackendConnection(context.Background(), ts.URL, "alice", "alicepass123")
	if err != nil || !conn.OK || conn.Version != "0.5.4" {
		t.Fatalf("TestBackendConnection in onboarding = %+v, err=%v", conn, err)
	}

	// Empty password must be rejected with clear Chinese error before hitting server.
	tokenHits = 0
	if _, err := pRem.CompleteOnboarding(context.Background(), "remote", ts.URL, "alice", "   "); err == nil || !strings.Contains(err.Error(), "请填写登录密码") {
		t.Fatalf("empty password err = %v", err)
	}
	if tokenHits != 0 || remRestarts != 0 {
		t.Fatalf("empty password should not call server or restart: hits=%d restarts=%d", tokenHits, remRestarts)
	}
	if _, err := os.Stat(config.Path(remDir)); !os.IsNotExist(err) {
		t.Fatal("failed onboarding should not write config.json")
	}

	// Valid remote onboarding saves token to remote.token (0600) only and restarts.
	remRes, err := pRem.CompleteOnboarding(context.Background(), "remote", ts.URL+"/", " alice ", "alicepass123")
	if err != nil || !remRes.OK || remRes.Version != "0.5.4" || remRes.Message != "连接成功，正在进入远程模式" {
		t.Fatalf("CompleteOnboarding(remote) = %+v, err=%v", remRes, err)
	}
	if remRestarts != 1 {
		t.Fatalf("remote restarts = %d, want 1", remRestarts)
	}
	rawCfg, err := os.ReadFile(config.Path(remDir))
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(rawCfg), "tok-onboard-secret") || strings.Contains(string(rawCfg), "alicepass123") {
		t.Fatalf("secret leaked into config.json: %s", rawCfg)
	}
	savedRem, err := config.Load(remDir)
	if err != nil || savedRem.Mode != config.ModeRemote || savedRem.RemoteURL != ts.URL || savedRem.RemoteUsername != "alice" {
		t.Fatalf("saved remote config = %+v, err=%v", savedRem, err)
	}
	info, err := os.Stat(remoteTokenPath(remDir))
	if err != nil {
		t.Fatalf("stat remote.token: %v", err)
	}
	if perm := info.Mode().Perm(); perm != 0o600 {
		t.Fatalf("remote.token perm = %o, want 600", perm)
	}
	tok, err := loadRemoteToken(remDir)
	if err != nil || tok != "tok-onboard-secret" {
		t.Fatalf("remote.token = %q, err=%v", tok, err)
	}
}

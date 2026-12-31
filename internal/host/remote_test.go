package host

import (
	"context"
	"encoding/json"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"

	"today/internal/boardlink"
	"today/internal/config"
	"today/internal/server"
)

func TestRemoteModeBindingsAndConfigSecurity(t *testing.T) {

	var mu sync.Mutex
	var gotTheme string
	var gotStatus string
	var gotAuth string
	var backupListHits int
	var updateStatusHits int
	var settingsPatchHits int
	isAdmin := true
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		switch {
		case r.Method == "GET" && r.URL.Path == "/api/v2/account":
			role := "member"
			name := "Alice"
			user := "alice"
			if isAdmin {
				role = "admin"
				name = "Admin"
				user = "admin"
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"user_id":      "u-" + user,
				"username":     user,
				"display_name": name,
				"role":         role,
				"is_admin":     isAdmin,
			})
		case r.Method == "GET" && r.URL.Path == "/api/version":
			_ = json.NewEncoder(w).Encode(map[string]string{"version": "1.2.3", "build_id": "abc"})
		case r.Method == "POST" && r.URL.Path == "/api/v2/auth/token":
			var b struct {
				Username string `json:"username"`
				Password string `json:"password"`
			}
			_ = json.NewDecoder(r.Body).Decode(&b)
			if b.Password != "secret1234" || (b.Username != "" && b.Username != "alice") {
				w.WriteHeader(http.StatusUnauthorized)
				_ = json.NewEncoder(w).Encode(map[string]string{"error": "用户名或密码不对"})
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]string{"token": "tok-remote-xyz"})
		case r.Method == "GET" && r.URL.Path == "/api/v2/today":
			gotAuth = r.Header.Get("Authorization")
			if gotAuth != "Bearer tok-remote-xyz" {
				w.WriteHeader(http.StatusUnauthorized)
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"day":     map[string]string{"key": "2026-12-30", "label": "12月30日", "weekday": "周三", "lunar": "冬月廿二"},
				"items":   []map[string]any{{"id": "i1", "title": "远程任务", "status": "open"}},
				"total":   1,
				"done":    0,
				"weather": "北京·晴·2级·1~8°C",
			})
		case r.Method == "POST" && r.URL.Path == "/api/v2/items":
			_ = json.NewEncoder(w).Encode(map[string]any{"id": "i2", "title": "新增", "status": "open"})
		case r.Method == "POST" && r.URL.Path == "/api/v2/items/i1/status":
			var b struct{ Status string }
			_ = json.NewDecoder(r.Body).Decode(&b)
			gotStatus = b.Status
			_ = json.NewEncoder(w).Encode(map[string]any{"id": "i1", "status": b.Status})
		case r.Method == "GET" && r.URL.Path == "/api/v2/devices":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"devices": []server.DeviceView{{
					Online:         true,
					EffectiveTheme: "desk-split",
				}},
			})
		case r.Method == "POST" && r.URL.Path == "/api/v2/devices/dev1/theme":
			var b struct{ Theme string }
			_ = json.NewDecoder(r.Body).Decode(&b)
			gotTheme = b.Theme
			_ = json.NewEncoder(w).Encode(map[string]string{"id": "dev1", "theme": b.Theme})
		case r.Method == "GET" && r.URL.Path == "/api/v2/settings":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"settings": map[string]string{"theme": "light", "ui_style": "paper"},
				"zones":    []string{"Asia/Shanghai"},
				"weather":  map[string]any{"key_set": true},
			})
		case r.Method == "PATCH" && r.URL.Path == "/api/v2/settings":
			settingsPatchHits++
			_ = json.NewEncoder(w).Encode(map[string]any{"ok": true})
		case r.Method == "GET" && r.URL.Path == "/api/v2/update/status":
			updateStatusHits++
			_ = json.NewEncoder(w).Encode(server.UpdateStatus{
				Version: "1.2.3", Latest: "v1.3.0", HasUpdate: true,
				Status: "发现新版本 v1.3.0", URL: "https://github.com/lierth/today/releases/tag/v1.3.0",
				DeployMode: "docker",
			})
		case r.Method == "GET" && r.URL.Path == "/api/v2/backups":
			backupListHits++
			_ = json.NewEncoder(w).Encode(map[string]any{"backups": []map[string]any{{"name": "today.db", "size": 1024, "when": "2026-12-30 10:00", "where": "本地"}}})
		case r.Method == "POST" && r.URL.Path == "/api/v2/backups":
			_ = json.NewEncoder(w).Encode(map[string]any{"backups": []any{}})
		case r.Method == "PATCH" && r.URL.Path == "/api/v2/devices/dev1":
			_ = json.NewEncoder(w).Encode(map[string]any{"device": map[string]any{"id": "dev1", "name": "书房屏"}})
		case r.Method == "GET" && r.URL.Path == "/api/v2/devices/preview.png":
			w.Header().Set("Content-Type", "image/png")
			_, _ = w.Write([]byte{0x89, 0x50, 0x4e, 0x47})
		case r.Method == "GET" && r.URL.Path == "/api/v2/inbox":
			_ = json.NewEncoder(w).Encode(map[string]any{"items": []map[string]any{{"id": "in1", "title": "灵感", "inbox": true, "status": "open"}}})
		case r.Method == "GET" && r.URL.Path == "/api/v2/matrix":
			_ = json.NewEncoder(w).Encode(map[string]any{"q1": []map[string]any{{"id": "q1a", "title": "紧急重要", "important": true, "urgent": true, "priority": 3, "status": "open"}}})
		case r.Method == "PATCH" && r.URL.Path == "/api/v2/items/i1":
			_ = json.NewEncoder(w).Encode(map[string]any{"id": "i1"})
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer ts.Close()

	dataDir := t.TempDir()
	h := NewRemote(ts.URL, dataDir, true, log.New(io.Discard, "", 0))
	p := NewPanel(h)
	ctx := context.Background()

	// TestBackendConnection with wrong password.
	bad, err := p.TestBackendConnection(ctx, ts.URL, "alice", "wrong")
	if err != nil || bad.OK {
		t.Fatalf("bad password test = %+v, err=%v", bad, err)
	}

	// SetBackendMode saves token in remote.token (0600), never in config.json.
	status, err := p.SetBackendMode(ctx, config.ModeRemote, ts.URL, "alice", "secret1234")
	if err != nil || !status.OK {
		t.Fatalf("SetBackendMode = %+v, err=%v", status, err)
	}
	tokInfo, err := os.Stat(remoteTokenPath(dataDir))
	if err != nil {
		t.Fatalf("stat remote.token: %v", err)
	}
	if mode := tokInfo.Mode().Perm(); mode != 0o600 {
		t.Fatalf("remote.token perm = %o, want 600", mode)
	}
	rawCfg, err := os.ReadFile(config.Path(dataDir))
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(rawCfg), "tok-remote-xyz") || strings.Contains(string(rawCfg), "secret1234") {
		t.Fatalf("secret leaked into config.json: %s", rawCfg)
	}

	// Today / Add / SetDone / SetDeviceTheme all route to remote.
	today, err := p.Today(ctx)
	if err != nil || today.Total != 1 || len(today.Items) != 1 || today.Items[0].Title != "远程任务" {
		t.Fatalf("Today = %+v, err=%v", today, err)
	}
	if gotAuth != "Bearer tok-remote-xyz" {
		t.Fatalf("Authorization header = %q", gotAuth)
	}
	added, err := p.Add(ctx, "新增")
	if err != nil || added.ID != "i2" {
		t.Fatalf("Add = %+v, err=%v", added, err)
	}
	if err := p.SetDone(ctx, "i1", true); err != nil || gotStatus != "done" {
		t.Fatalf("SetDone status=%q err=%v", gotStatus, err)
	}
	if err := p.SetDeviceTheme(ctx, "dev1", "timeline"); err != nil || gotTheme != "timeline" {
		t.Fatalf("SetDeviceTheme theme=%q err=%v", gotTheme, err)
	}

	// Proxied remote management & v2 task bindings.
	if err := p.BackupNow(ctx); err == nil || !strings.Contains(err.Error(), "本地模式") {
		t.Fatalf("BackupNow in remote mode = %v, want errRemoteUnsupported", err)
	}
	if err := p.RenameDevice(ctx, "dev1", "书房屏"); err != nil {
		t.Fatalf("RenameDevice in remote mode = %v", err)
	}
	if preview, err := p.PreviewFrame(ctx, "dev1", 1); err != nil || !strings.HasPrefix(preview, "data:image/png;base64,") {
		t.Fatalf("PreviewFrame in remote mode = %q err=%v", preview, err)
	}
	if inbox, err := p.Inbox(ctx); err != nil || len(inbox) != 1 || !inbox[0].Inbox {
		t.Fatalf("Inbox in remote mode = %+v err=%v", inbox, err)
	}
	if mat, err := p.Matrix(ctx); err != nil || len(mat.Q1) != 1 || !mat.Q1[0].Important {
		t.Fatalf("Matrix in remote mode = %+v err=%v", mat, err)
	}
	if _, err := p.QuickAddInbox(ctx, "记一笔"); err != nil {
		t.Fatalf("QuickAddInbox in remote mode = %v", err)
	}
	if err := p.MoveQuadrant(ctx, "i1", 1); err != nil {
		t.Fatalf("MoveQuadrant in remote mode = %v", err)
	}
	if prefs, err := p.Prefs(ctx); err != nil || prefs.UIStyle != "slate" {
		t.Fatalf("Prefs in remote mode = %+v, err=%v", prefs, err)
	}
	if err := p.SetSetting(ctx, "ui_style", "graphite"); err != nil {
		t.Fatalf("SetSetting(ui_style, graphite) in remote mode = %v", err)
	}
	if err := p.SetSetting(ctx, "ui_style", "air"); err != nil {
		t.Fatalf("SetSetting(ui_style, air) legacy in remote mode = %v", err)
	}
	if err := p.SetSetting(ctx, "ui_style", "nope"); err == nil {
		t.Fatal("expected invalid ui_style rejected in remote mode")
	}
	// Mac-local client preferences must stay in config.json client_prefs and
	// never send PATCH /api/v2/settings to the remote server.
	mu.Lock()
	settingsPatchHits = 0
	mu.Unlock()
	for _, kv := range [][2]string{
		{"tray_mode", "next"},
		{"open_at_login", "true"},
		{"update_auto_check", "false"},
	} {
		if err := p.SetSetting(ctx, kv[0], kv[1]); err != nil {
			t.Fatalf("remote SetSetting(%s, %s) failed: %v", kv[0], kv[1], err)
		}
	}
	mu.Lock()
	if settingsPatchHits != 0 {
		t.Fatalf("Mac-local settings leaked %d PATCH requests to remote server", settingsPatchHits)
	}
	mu.Unlock()
	// Admin SettingsData skips /api/v2/backups and loads remote update status.
	mu.Lock()
	isAdmin = true
	backupListHits = 0
	updateStatusHits = 0
	mu.Unlock()
	view, err := p.SettingsData(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if view.Settings["tray_mode"] != "next" || view.Settings["open_at_login"] != "true" || view.Settings["update_auto_check"] != "false" {
		t.Fatalf("SettingsData missing persisted client_prefs: %+v", view.Settings)
	}
	if !view.RemoteIsAdmin || !view.RemoteTokenSet || view.RemoteAccountRole != "admin" || view.RemoteAccountName != "Admin" || !view.WeatherKeySet {
		t.Fatalf("admin settings view = %+v", view)
	}
	if view.Update.RemoteVersion != "1.2.3" || view.Update.RemoteLatest != "v1.3.0" ||
		!view.Update.RemoteHasUpdate || view.Update.RemoteDeployMode != "docker" {
		t.Fatalf("remote update view = %+v", view.Update)
	}
	mu.Lock()
	if backupListHits != 0 || updateStatusHits != 1 {
		t.Fatalf("admin hits: backups=%d update=%d, want 0/1", backupListHits, updateStatusHits)
	}
	isAdmin = false
	backupListHits = 0
	updateStatusHits = 0
	mu.Unlock()

	// Member SettingsData skips BOTH /api/v2/backups and /api/v2/update/status.
	memberView, err := p.SettingsData(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if memberView.RemoteIsAdmin || memberView.RemoteAccountRole != "member" || memberView.RemoteAccountName != "Alice" || !memberView.WeatherKeySet {
		t.Fatalf("member settings view = %+v", memberView)
	}
	if memberView.Update.RemoteVersion != "" || len(memberView.Backups) != 0 {
		t.Fatalf("member view leaked admin/backup data: %+v", memberView)
	}
	mu.Lock()
	if backupListHits != 0 || updateStatusHits != 0 {
		t.Fatalf("member hits: backups=%d update=%d, want 0/0", backupListHits, updateStatusHits)
	}
	mu.Unlock()

	// Truly local-only actions return friendly Chinese error in remote mode.
	if err := p.SetListenPort(ctx, "8788"); err == nil || !strings.Contains(err.Error(), "本地模式") {
		t.Fatalf("SetListenPort in remote mode = %v", err)
	}

	// Disconnected server returns concise Chinese error.
	ts.Close()
	if _, err := p.Today(ctx); err == nil || !strings.Contains(err.Error(), "远程服务") {
		t.Fatalf("disconnected error = %v", err)
	}
}

type mockRoundTripper func(*http.Request) (*http.Response, error)

func (f mockRoundTripper) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestRemoteBoardPairingBridge(t *testing.T) {
	ctx := context.Background()
	const id = "today-aabbccddeeff"
	const ticket = "0123456789abcdef0123456789abcdef"
	const remoteToken = "remTok_0123456789abcdef0123456789"

	var remoteCalls int
	var lastRotate bool
	var lastRemoteName string
	remoteServerURL := "https://today.example.com"

	remoteSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/v2/devices/pair" {
			http.NotFound(w, r)
			return
		}
		var body struct {
			ID     string `json:"id"`
			Name   string `json:"name"`
			Code   string `json:"code"`
			Rotate bool   `json:"rotate"`
		}
		_ = json.NewDecoder(r.Body).Decode(&body)
		remoteCalls++
		lastRotate = body.Rotate
		lastRemoteName = body.Name
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusCreated)
		_ = json.NewEncoder(w).Encode(map[string]any{
			"device":     map[string]string{"id": body.ID, "name": body.Name},
			"token":      remoteToken,
			"server_url": remoteServerURL,
		})
	}))
	defer remoteSrv.Close()

	h := NewRemote(remoteSrv.URL, t.TempDir(), true, log.New(io.Discard, "", 0))
	h.remote.tokenOverride = "tok-remote"
	p := NewPanel(h)

	board := boardlink.Board{ID: id, Name: "显示屏 · ddeeff", Pairable: true, Address: "192.168.1.50", LocalIP: "192.168.1.10"}
	h.remoteBoardScan = func(context.Context) ([]boardlink.Board, error) {
		return []boardlink.Board{board}, nil
	}

	var boardCommits int
	var committedServer, committedToken string
	h.remoteBoardHTTP = &http.Client{Transport: mockRoundTripper(func(r *http.Request) (*http.Response, error) {
		var body map[string]string
		_ = json.NewDecoder(r.Body).Decode(&body)
		switch r.URL.Path {
		case "/pair/verify":
			if body["code"] != "123456" {
				return &http.Response{StatusCode: http.StatusForbidden, Body: io.NopCloser(strings.NewReader(`{}`)), Header: http.Header{}}, nil
			}
			return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(`{"id":"` + id + `","ticket":"` + ticket + `"}`)), Header: http.Header{}}, nil
		case "/pair":
			boardCommits++
			committedServer = body["server"]
			committedToken = body["token"]
			return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(`{"id":"` + id + `","paired":true}`)), Header: http.Header{}}, nil
		default:
			t.Fatalf("unexpected board request %s", r.URL.Path)
			return nil, nil
		}
	})}

	// 1) DiscoverBoards scans locally and caches in remoteBoards.
	found, err := p.DiscoverBoards(ctx)
	if err != nil || len(found) != 1 || found[0].ID != id {
		t.Fatalf("DiscoverBoards = %+v err=%v", found, err)
	}

	// 2) Wrong code fails locally before touching remote server.
	if _, err := p.PairBoard(ctx, id, "000000", "书房"); err == nil {
		t.Fatal("wrong code accepted")
	}
	if remoteCalls != 0 || boardCommits != 0 {
		t.Fatalf("wrong code leaked calls: remote=%d board=%d", remoteCalls, boardCommits)
	}

	// 3) Loopback remote base URL + loopback server_url returns explicit Chinese error and skips /pair.
	remoteServerURL = "http://127.0.0.1:18680"
	if _, err := p.PairBoard(ctx, id, "123456", "书房"); err == nil || !strings.Contains(err.Error(), "本机地址") {
		t.Fatalf("loopback error = %v", err)
	}
	if boardCommits != 0 {
		t.Fatal("committed loopback server url to board")
	}

	// 4) Loopback remote base URL falls back to non-loopback server_url from remote.
	remoteServerURL = "https://today.example.com/"
	row, err := p.PairBoard(ctx, id, "123456", "书房")
	if err != nil || row.ID != id || row.Name != "书房" {
		t.Fatalf("PairBoard bridge = %+v err=%v", row, err)
	}
	if !lastRotate || lastRemoteName != "书房" {
		t.Fatalf("remote pair args: rotate=%v name=%q", lastRotate, lastRemoteName)
	}
	if committedServer != "https://today.example.com" || committedToken != remoteToken {
		t.Fatalf("committed server=%q token=%q", committedServer, committedToken)
	}
	if boardCommits != 1 {
		t.Fatalf("boardCommits = %d, want 1", boardCommits)
	}
	// Cache entry was cleared after success.
	if _, err := p.PairBoard(ctx, id, "123456", "书房"); err == nil {
		t.Fatal("expected cleared board cache error")
	}
}

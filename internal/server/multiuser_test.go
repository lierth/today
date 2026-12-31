package server

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"today/internal/store"
)

func TestMultiUserInviteRegistrationIsolationAndAdminControls(t *testing.T) {
	e := newTestEnv(t)
	e.login(e.password())

	// 1. Admin creates an item, a countdown, and configures shared Amap weather key.
	var adminItem map[string]any
	e.apiJSON("POST", "/api/v2/items", map[string]any{"title": "管理员私密待办"}, &adminItem)
	var adminSettings map[string]any
	e.apiJSON("PATCH", "/api/v2/settings", map[string]string{
		"amap_weather_key": "amap-shared-key-1234",
		"weather_city":     "北京",
	}, &adminSettings)

	// 2. Admin creates a 1-use invite valid for 7 days.
	var invResp struct {
		Invite struct {
			ID          string `json:"id"`
			Code        string `json:"code"`
			RegisterURL string `json:"register_url"`
		} `json:"invite"`
	}
	e.apiJSON("POST", "/api/v2/admin/invites", map[string]any{
		"note":            "给 Alice",
		"max_uses":        1,
		"expires_in_days": 7,
	}, &invResp)
	if invResp.Invite.Code == "" || !strings.Contains(invResp.Invite.RegisterURL, "/register?code=") {
		t.Fatalf("unexpected invite response: %+v", invResp)
	}

	// 3. Alice registers with the invite code via a separate browser cookie jar.
	jar, _ := cookiejar.New(nil)
	aliceClient := &http.Client{
		Jar: jar,
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
	form := url.Values{
		"code":             {invResp.Invite.Code},
		"username":         {"alice"},
		"display_name":     {"Alice"},
		"password":         {"alicepass123"},
		"password_confirm": {"alicepass123"},
	}
	regReq, _ := http.NewRequest("POST", e.ts.URL+"/register", strings.NewReader(form.Encode()))
	regReq.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	regReq.Header.Set("Origin", e.ts.URL)
	regResp, err := aliceClient.Do(regReq)
	if err != nil {
		t.Fatalf("register: %v", err)
	}
	_ = regResp.Body.Close()
	if regResp.StatusCode != http.StatusFound {
		t.Fatalf("expected 302 after register, got %d", regResp.StatusCode)
	}

	// Reusing the 1-use invite code must fail.
	form.Set("username", "bob")
	regReq2, _ := http.NewRequest("POST", e.ts.URL+"/register", strings.NewReader(form.Encode()))
	regReq2.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	regReq2.Header.Set("Origin", e.ts.URL)
	regResp2, err := aliceClient.Do(regReq2)
	if err != nil {
		t.Fatal(err)
	}
	body2, _ := io.ReadAll(regResp2.Body)
	_ = regResp2.Body.Close()
	if regResp2.StatusCode != http.StatusBadRequest || !strings.Contains(string(body2), "已用完") {
		t.Fatalf("expected 400 exhausted invite, got %d: %s", regResp2.StatusCode, string(body2))
	}

	// Helper to call API as Alice.
	aliceJSON := func(method, path string, payload any) (int, []byte) {
		var rBody io.Reader
		if payload != nil {
			b, _ := json.Marshal(payload)
			rBody = bytes.NewReader(b)
		}
		req, _ := http.NewRequest(method, e.ts.URL+path, rBody)
		if payload != nil {
			req.Header.Set("Content-Type", "application/json")
		}
		req.Header.Set("X-Today-Client", "1")
		resp, err := aliceClient.Do(req)
		if err != nil {
			t.Fatalf("alice %s %s: %v", method, path, err)
		}
		raw, _ := io.ReadAll(resp.Body)
		_ = resp.Body.Close()
		return resp.StatusCode, raw
	}

	// 4. Verify Alice sees her own identity, zero admin items, shared weather key,
	// and does NOT receive host-only proxy_summary or data_note.
	code, raw := aliceJSON("GET", "/api/v2/account", nil)
	if code != http.StatusOK || !strings.Contains(string(raw), `"username":"alice"`) || !strings.Contains(string(raw), `"is_admin":false`) {
		t.Fatalf("alice /account = %d: %s", code, string(raw))
	}
	code, raw = aliceJSON("GET", "/api/v2/today", nil)
	if code != http.StatusOK || strings.Contains(string(raw), "管理员私密待办") {
		t.Fatalf("data leak! alice saw admin task: %d %s", code, string(raw))
	}
	code, raw = aliceJSON("GET", "/api/v2/settings", nil)
	if code != http.StatusOK || !strings.Contains(string(raw), `"key_set":true`) {
		t.Fatalf("expected shared weather key_set=true for alice, got %d: %s", code, string(raw))
	}
	var aliceSetResp struct {
		ProxySummary string `json:"proxy_summary"`
		DataNote     string `json:"data_note"`
	}
	if err := json.Unmarshal(raw, &aliceSetResp); err != nil {
		t.Fatal(err)
	}
	if aliceSetResp.ProxySummary != "" || aliceSetResp.DataNote != "" {
		t.Fatalf("member leaked host metadata: %+v", aliceSetResp)
	}

	// Admin pairs a device; Alice must get 403 trying to hijack it and 404 trying to control it.
	var adminPair struct {
		Device struct {
			ID string `json:"id"`
		} `json:"device"`
		Token string `json:"token"`
	}
	e.apiJSON("POST", "/api/v2/devices/pair", map[string]any{"id": "admin-board", "name": "客厅屏", "rotate": true}, &adminPair)
	code, _ = aliceJSON("POST", "/api/v2/devices/pair", map[string]any{"id": "admin-board", "name": "抢占", "rotate": true})
	if code != http.StatusForbidden {
		t.Fatalf("expected 403 for hijacking admin device, got %d", code)
	}
	for _, p := range []string{"/api/v2/devices/admin-board/refresh", "/api/v2/devices/admin-board/preview-sound", "/api/v2/devices/admin-board/reset"} {
		code, _ = aliceJSON("POST", p, map[string]any{})
		if code != http.StatusNotFound {
			t.Fatalf("expected 404 for alice calling %s, got %d", p, code)
		}
	}

	// Alice pairs her own device and gets her own X-Night / X-Sound headers (not admin's).
	e.apiJSON("PATCH", "/api/v2/settings", map[string]string{
		"night_off": "true", "night_start": "23:00", "night_end": "07:00", "sound_volume": "80",
	}, &adminSettings)
	code, _ = aliceJSON("PATCH", "/api/v2/settings", map[string]string{
		"night_off": "true", "night_start": "21:30", "night_end": "06:30", "sound_volume": "15",
	})
	if code != http.StatusOK {
		t.Fatalf("alice patch night/sound = %d", code)
	}
	code, raw = aliceJSON("POST", "/api/v2/devices/pair", map[string]any{"id": "alice-board", "name": "卧室屏", "rotate": true})
	if code != http.StatusCreated {
		t.Fatalf("alice pair own board = %d: %s", code, string(raw))
	}
	var alicePair struct {
		Token string `json:"token"`
	}
	if err := json.Unmarshal(raw, &alicePair); err != nil {
		t.Fatal(err)
	}
	frameReq, _ := http.NewRequest("GET", e.ts.URL+"/v1/devices/alice-board/frame", nil)
	frameReq.Header.Set("X-Device-Token", alicePair.Token)
	frameResp, err := http.DefaultClient.Do(frameReq)
	if err != nil {
		t.Fatal(err)
	}
	_ = frameResp.Body.Close()
	if frameResp.StatusCode != http.StatusOK {
		t.Fatalf("alice board frame = %d", frameResp.StatusCode)
	}
	if got := frameResp.Header.Get("X-Night"); got != "1290-390" {
		t.Fatalf("alice X-Night = %q, want 1290-390 (21:30-06:30)", got)
	}
	if got := frameResp.Header.Get("X-Sound"); !strings.HasPrefix(got, "vol=15;") {
		t.Fatalf("alice X-Sound = %q, want vol=15;...", got)
	}

	// Alice can save her own city & create her own task, but cannot touch admin settings or admin endpoints.
	code, _ = aliceJSON("PATCH", "/api/v2/settings", map[string]string{"weather_city": "上海"})
	if code != http.StatusOK {
		t.Fatalf("alice set city = %d", code)
	}
	code, _ = aliceJSON("PATCH", "/api/v2/settings", map[string]string{"amap_weather_key": "hijack"})
	if code != http.StatusForbidden {
		t.Fatalf("expected 403 for member editing weather key, got %d", code)
	}
	code, _ = aliceJSON("GET", "/api/v2/admin/users", nil)
	if code != http.StatusForbidden {
		t.Fatalf("expected 403 for member accessing admin users, got %d", code)
	}
	code, _ = aliceJSON("GET", "/api/v2/backups", nil)
	if code != http.StatusForbidden {
		t.Fatalf("expected 403 for member accessing backups, got %d", code)
	}

	code, _ = aliceJSON("POST", "/api/v2/items", map[string]any{"title": "Alice 的个人待办"})
	if code != http.StatusCreated {
		t.Fatalf("alice create item = %d", code)
	}

	// Admin must NOT see Alice's personal item.
	adminTodayResp := e.get("/api/v2/today")
	adminTodayRaw := e.readBody(adminTodayResp)
	if strings.Contains(adminTodayRaw, "Alice 的个人待办") {
		t.Fatalf("data leak! admin saw alice task: %s", adminTodayRaw)
	}

	// 5. Alice updates display_name, tests single-device logout (does NOT revoke Bearer token),
	//    then tests logout-all (DOES revoke Bearer token without kicking admin).
	code, raw = aliceJSON("PATCH", "/api/v2/account", map[string]string{"display_name": "  小爱同学  "})
	if code != http.StatusOK || !strings.Contains(string(raw), `"display_name":"小爱同学"`) {
		t.Fatalf("alice PATCH /account = %d: %s", code, string(raw))
	}
	code, _ = aliceJSON("PATCH", "/api/v2/account", map[string]string{"display_name": strings.Repeat("长", 33)})
	if code != http.StatusBadRequest {
		t.Fatalf("alice overlong display_name = %d, want 400", code)
	}

	// Alice exports her own data (isolated from admin).
	code, raw = aliceJSON("GET", "/api/v2/account/export", nil)
	if code != http.StatusOK || !strings.Contains(string(raw), "Alice 的个人待办") || strings.Contains(string(raw), "管理员私密待办") {
		t.Fatalf("alice personal export bad (code=%d): %s", code, string(raw))
	}

	var tokResp struct {
		Token string `json:"token"`
	}
	e.apiJSON("POST", "/api/v2/auth/token", map[string]string{
		"username": "alice",
		"password": "alicepass123",
	}, &tokResp)
	if tokResp.Token == "" {
		t.Fatal("expected alice bearer token")
	}

	// Single-device logout clears cookie only; Bearer token stays valid.
	code, _ = aliceJSON("POST", "/api/v2/account/logout", map[string]any{})
	if code != http.StatusOK {
		t.Fatalf("alice single logout = %d", code)
	}
	singleTokReq, _ := http.NewRequest("GET", e.ts.URL+"/api/v2/today", nil)
	singleTokReq.Header.Set("Authorization", "Bearer "+tokResp.Token)
	singleTokResp, err := http.DefaultClient.Do(singleTokReq)
	if err != nil {
		t.Fatal(err)
	}
	_ = singleTokResp.Body.Close()
	if singleTokResp.StatusCode != http.StatusOK {
		t.Fatalf("single logout wrongly revoked bearer token: %d", singleTokResp.StatusCode)
	}

	// Re-login Alice to run logout-all via session.
	relogin1, _ := http.NewRequest("POST", e.ts.URL+"/login", strings.NewReader(url.Values{
		"username": {"alice"}, "password": {"alicepass123"},
	}.Encode()))
	relogin1.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	relogin1.Header.Set("Origin", e.ts.URL)
	r1, err := aliceClient.Do(relogin1)
	if err != nil {
		t.Fatal(err)
	}
	_ = r1.Body.Close()

	code, _ = aliceJSON("POST", "/api/v2/account/logout-all", map[string]any{})
	if code != http.StatusOK {
		t.Fatalf("alice logout-all = %d", code)
	}
	tokReq, _ := http.NewRequest("GET", e.ts.URL+"/api/v2/today", nil)
	tokReq.Header.Set("Authorization", "Bearer "+tokResp.Token)
	tokCheck, err := http.DefaultClient.Do(tokReq)
	if err != nil {
		t.Fatal(err)
	}
	_ = tokCheck.Body.Close()
	if tokCheck.StatusCode != http.StatusUnauthorized {
		t.Fatalf("alice old bearer token after logout-all = %d, want 401", tokCheck.StatusCode)
	}
	// Admin session must remain valid.
	if resp := e.get("/api/v2/today"); resp.StatusCode != http.StatusOK {
		_ = e.readBody(resp)
		t.Fatalf("admin session affected by alice logout-all: %d", resp.StatusCode)
	} else {
		_ = e.readBody(resp)
	}
	// Re-login Alice for subsequent steps.
	reloginReq, _ := http.NewRequest("POST", e.ts.URL+"/login", strings.NewReader(url.Values{
		"username": {"alice"}, "password": {"alicepass123"},
	}.Encode()))
	reloginReq.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	reloginReq.Header.Set("Origin", e.ts.URL)
	reloginResp, err := aliceClient.Do(reloginReq)
	if err != nil {
		t.Fatal(err)
	}
	_ = reloginResp.Body.Close()

	// 6. RunBackup creates both root snapshot and Alice's member snapshot with intact data.
	var usersList struct {
		Users []struct {
			ID       string `json:"id"`
			Username string `json:"username"`
		} `json:"users"`
	}
	e.apiJSON("GET", "/api/v2/admin/users", nil, &usersList)
	aliceID := ""
	for _, u := range usersList.Users {
		if u.Username == "alice" {
			aliceID = u.ID
		}
	}
	if aliceID == "" {
		t.Fatal("alice missing from admin users list")
	}
	dayStr := e.srv.Clock().In(e.loc).Format(store.DateLayout)
	if err := e.srv.RunBackup(dayStr); err != nil {
		t.Fatalf("RunBackup failed: %v", err)
	}
	snapName := "today-" + strings.ReplaceAll(dayStr, "-", "") + ".db"
	rootSnap := filepath.Join(e.srv.backupDir(), snapName)
	if info, err := os.Stat(rootSnap); err != nil || info.Size() == 0 {
		t.Fatalf("missing root snapshot %s: err=%v", rootSnap, err)
	}
	aliceSnap := filepath.Join(e.srv.backupDir(), "users", aliceID, snapName)
	aliceSnapStore, err := store.Open(aliceSnap)
	if err != nil {
		t.Fatalf("open alice snapshot %s: %v", aliceSnap, err)
	}
	aliceItems, err := aliceSnapStore.ItemsOn(context.Background(), dayStr)
	_ = aliceSnapStore.Close()
	if err != nil {
		t.Fatalf("read alice snapshot items: %v", err)
	}
	foundAliceItem := false
	for _, it := range aliceItems {
		if it.Title == "Alice 的个人待办" {
			foundAliceItem = true
		}
	}
	if !foundAliceItem {
		t.Fatalf("alice snapshot missing her item: %+v", aliceItems)
	}

	// Full admin export returns tar.gz containing both root today.db and Alice's users/<id>/today.db.
	expResp := e.get("/api/v2/backup/export")
	expRaw := []byte(e.readBody(expResp))
	if expResp.StatusCode != http.StatusOK || !strings.HasPrefix(expResp.Header.Get("Content-Type"), "application/gzip") {
		t.Fatalf("backup export = %d ct=%q", expResp.StatusCode, expResp.Header.Get("Content-Type"))
	}
	gzr, err := gzip.NewReader(bytes.NewReader(expRaw))
	if err != nil {
		t.Fatalf("gzip reader: %v", err)
	}
	tr := tar.NewReader(gzr)
	entries := map[string]bool{}
	for {
		hdr, err := tr.Next()
		if err == io.EOF {
			break
		}
		if err != nil {
			t.Fatalf("tar next: %v", err)
		}
		entries[hdr.Name] = true
	}
	_ = gzr.Close()
	if !entries["today.db"] || !entries["users/"+aliceID+"/today.db"] {
		t.Fatalf("tar.gz missing expected dbs: %+v", entries)
	}

	// Member cannot access full backup export.
	code, _ = aliceJSON("GET", "/api/v2/backup/export", nil)
	if code != http.StatusForbidden {
		t.Fatalf("member full backup export = %d, want 403", code)
	}

	// Verify pickFrameCountdown helper formatting.
	if got := pickFrameCountdown([]store.DayEvent{{Title: "春节", Kind: store.DayKindCountdown, DaysDelta: 47, Pinned: true}}); got != "距春节 47天" {
		t.Fatalf("pickFrameCountdown pinned = %q", got)
	}
	if got := pickFrameCountdown([]store.DayEvent{{Title: "生日", Kind: store.DayKindCountdown, DaysDelta: 0}}); got != "今天·生日" {
		t.Fatalf("pickFrameCountdown today = %q", got)
	}

	// Verify /healthz checks DB connectivity and returns X-Today-Instance.
	hz := e.get("/healthz")
	_ = e.readBody(hz)
	if hz.StatusCode != http.StatusOK || hz.Header.Get("X-Today-Instance") == "" {
		t.Fatalf("healthz = %d inst=%q", hz.StatusCode, hz.Header.Get("X-Today-Instance"))
	}

	// 7. Admin disables Alice -> Alice's session immediately returns 401.
	var patchResp map[string]any
	e.apiJSON("PATCH", "/api/v2/admin/users/"+aliceID, map[string]any{"disabled": true}, &patchResp)

	code, _ = aliceJSON("GET", "/api/v2/today", nil)
	if code != http.StatusUnauthorized {
		t.Fatalf("expected 401 after admin disabled alice, got %d", code)
	}

	// 8. Admin deletes Alice cleanly, including her backup directory.
	var delResp map[string]any
	e.apiJSON("DELETE", "/api/v2/admin/users/"+aliceID, nil, &delResp)
	if _, err := os.Stat(filepath.Join(e.srv.backupDir(), "users", aliceID)); !os.IsNotExist(err) {
		t.Fatalf("expected alice backup dir removed, stat err=%v", err)
	}
}

func TestTrashKeepDaysValidationAndMultiTenantPurge(t *testing.T) {
	e := newTestEnv(t)
	e.login(e.password())
	ctx := context.Background()

	// Default value is "14".
	var adminSet struct {
		Settings map[string]string `json:"settings"`
	}
	e.apiJSON("GET", "/api/v2/settings", nil, &adminSet)
	if adminSet.Settings["trash_keep_days"] != "14" {
		t.Fatalf("default trash_keep_days = %q, want 14", adminSet.Settings["trash_keep_days"])
	}

	// Invalid values return 400.
	for _, bad := range []string{"0", "366", "abc"} {
		resp := e.apiCall("PATCH", "/api/v2/settings", map[string]string{"trash_keep_days": bad})
		raw := e.readBody(resp)
		if resp.StatusCode != http.StatusBadRequest || !strings.Contains(raw, "1–365") {
			t.Fatalf("PATCH trash_keep_days=%q = %d %s, want 400", bad, resp.StatusCode, raw)
		}
	}

	// Create member Alice.
	var invResp struct {
		Invite struct {
			Code string `json:"code"`
		} `json:"invite"`
	}
	e.apiJSON("POST", "/api/v2/admin/invites", map[string]any{"max_uses": 1, "expires_in_days": 7}, &invResp)
	jar, _ := cookiejar.New(nil)
	aliceClient := &http.Client{
		Jar:           jar,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
	form := url.Values{
		"code":             {invResp.Invite.Code},
		"username":         {"alice"},
		"password":         {"alicepass123"},
		"password_confirm": {"alicepass123"},
	}
	regReq, _ := http.NewRequest("POST", e.ts.URL+"/register", strings.NewReader(form.Encode()))
	regReq.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	regReq.Header.Set("Origin", e.ts.URL)
	regResp, err := aliceClient.Do(regReq)
	if err != nil {
		t.Fatal(err)
	}
	_ = regResp.Body.Close()

	aliceJSON := func(method, path string, payload any) (int, []byte) {
		var rBody io.Reader
		if payload != nil {
			b, _ := json.Marshal(payload)
			rBody = bytes.NewReader(b)
		}
		req, _ := http.NewRequest(method, e.ts.URL+path, rBody)
		if payload != nil {
			req.Header.Set("Content-Type", "application/json")
		}
		req.Header.Set("X-Today-Client", "1")
		resp, err := aliceClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		raw, _ := io.ReadAll(resp.Body)
		_ = resp.Body.Close()
		return resp.StatusCode, raw
	}

	// Admin sets trash_keep_days=30, member sets trash_keep_days=2 independently.
	e.apiJSON("PATCH", "/api/v2/settings", map[string]string{"trash_keep_days": "30"}, nil)
	if code, raw := aliceJSON("PATCH", "/api/v2/settings", map[string]string{"trash_keep_days": "2"}); code != http.StatusOK {
		t.Fatalf("alice PATCH trash_keep_days=2 = %d %s", code, raw)
	}
	e.apiJSON("GET", "/api/v2/settings", nil, &adminSet)
	if adminSet.Settings["trash_keep_days"] != "30" {
		t.Fatalf("admin trash_keep_days affected by alice: %q", adminSet.Settings["trash_keep_days"])
	}

	// Soft-delete an item in Alice's store and advance clock by 3 days.
	aliceUser, err := e.st.GetUserByUsername(ctx, "alice")
	if err != nil {
		t.Fatal(err)
	}
	th, err := e.srv.tenantByUser(ctx, aliceUser)
	if err != nil {
		t.Fatal(err)
	}
	oldNow := e.srv.Clock()
	aliceItem, err := th.st.CreateItem(ctx, store.Item{Title: "过期回收站"}, e.loc)
	if err != nil {
		t.Fatal(err)
	}
	if err := th.st.DeleteItem(ctx, aliceItem.ID); err != nil {
		t.Fatal(err)
	}
	// Advance time 3 days and lower Alice's retention to 1 day.
	future := oldNow.Add(3 * 24 * time.Hour)
	e.srv.now = func() time.Time { return future }
	th.st.SetNow(func() time.Time { return future })
	if code, raw := aliceJSON("PATCH", "/api/v2/settings", map[string]string{"trash_keep_days": "1"}); code != http.StatusOK {
		t.Fatalf("alice lower trash_keep_days=1 = %d %s", code, raw)
	}
	// Item must already be deleted right after PATCH (without calling Trash()).
	if _, err := th.st.Item(ctx, aliceItem.ID); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("expected alice item immediately purged by PATCH, err=%v", err)
	}
}

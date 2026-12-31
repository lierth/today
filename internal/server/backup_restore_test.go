package server

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"context"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"today/internal/backup"
	"today/internal/store"
)

func uploadRestoreMultipart(t *testing.T, url, filename string, data []byte, authCookie []*http.Cookie, bearer string) (*http.Response, map[string]any) {
	t.Helper()
	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	fw, err := mw.CreateFormFile("file", filename)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := fw.Write(data); err != nil {
		t.Fatal(err)
	}
	if err := mw.Close(); err != nil {
		t.Fatal(err)
	}
	req, err := http.NewRequest(http.MethodPost, url, &buf)
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Content-Type", mw.FormDataContentType())
	req.Header.Set("X-Today-Client", "1")
	if bearer != "" {
		req.Header.Set("Authorization", "Bearer "+bearer)
	}
	for _, ck := range authCookie {
		req.AddCookie(ck)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := io.ReadAll(resp.Body)
	resp.Body.Close()
	var out map[string]any
	_ = json.Unmarshal(raw, &out)
	return resp, out
}

func TestBackupRestoreSecurityAndRoundTrip(t *testing.T) {
	e := newTestEnv(t)
	e.login(e.password())
	ctx := context.Background()

	// Create a non-admin member with a private item and media file.
	todayKey, loc := e.srv.localTodayKeyFor(ctx, e.st)
	inv, err := e.st.CreateInvite(ctx, store.OwnerUserID, "alice", 1, 7)
	if err != nil {
		t.Fatal(err)
	}
	aliceHash, err := hashPassword("alice-pass-123")
	if err != nil {
		t.Fatal(err)
	}
	alice, err := e.st.RegisterWithInvite(ctx, inv.Code, "alice", "Alice", aliceHash)
	if err != nil {
		t.Fatal(err)
	}
	aliceHandle, err := e.srv.tenantByUser(ctx, alice)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := aliceHandle.st.CreateItem(ctx, store.Item{Title: "Alice恢复前任务", DateLocal: todayKey}, loc); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(aliceHandle.mediaDir, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(aliceHandle.mediaDir, "alice.txt"), []byte("alice-media"), 0o600); err != nil {
		t.Fatal(err)
	}

	// Non-admin receives 403.
	aliceTok, _, err := e.srv.issueSignedTokenForUser(ctx, bearerTokenTag, alice, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	resp, _ := uploadRestoreMultipart(t, e.ts.URL+"/api/v2/backup/restore", "bad.db", []byte("not-sqlite"), nil, aliceTok)
	if resp.StatusCode != http.StatusForbidden {
		t.Fatalf("non-admin restore = %d, want 403", resp.StatusCode)
	}

	// Prepare root item + media and warm API cache.
	if _, err := e.st.CreateItem(ctx, store.Item{Title: "Admin原始任务", DateLocal: todayKey}, loc); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(e.srv.mediaDir(), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(e.srv.mediaDir(), "root.txt"), []byte("root-media"), 0o600); err != nil {
		t.Fatal(err)
	}

	// Capture full .tar.gz export.
	expResp := e.get("/api/v2/backup/export")
	if expResp.StatusCode != http.StatusOK {
		t.Fatalf("export status = %d", expResp.StatusCode)
	}
	tarGzData, err := io.ReadAll(expResp.Body)
	expResp.Body.Close()
	if err != nil || len(tarGzData) < 100 {
		t.Fatalf("export read err=%v len=%d", err, len(tarGzData))
	}

	// Also capture a single .db snapshot.
	snapDir := t.TempDir()
	snapPath, err := backup.Create(e.srv.cfg.Paths.DB, snapDir, "today", e.srv.clock())
	if err != nil {
		t.Fatal(err)
	}
	dbBytes, err := os.ReadFile(snapPath)
	if err != nil {
		t.Fatal(err)
	}

	// Reject non-SQLite garbage file.
	adminTok, _, err := e.srv.issueSignedTokenForUser(ctx, bearerTokenTag, e.srv.ownerUser(ctx), time.Now())
	if err != nil {
		t.Fatal(err)
	}
	badResp, _ := uploadRestoreMultipart(t, e.ts.URL+"/api/v2/backup/restore", "bad.db", []byte("corrupted-file-data"), nil, adminTok)
	if badResp.StatusCode != http.StatusBadRequest {
		t.Fatalf("bad sqlite restore = %d, want 400", badResp.StatusCode)
	}

	// Reject tar.gz containing path traversal.
	makeEvilTar := func(name string, typeFlag byte, linkname string) []byte {
		var b bytes.Buffer
		gz := gzip.NewWriter(&b)
		tw := tar.NewWriter(gz)
		hdr := &tar.Header{Name: name, Typeflag: typeFlag, Mode: 0o600, Size: int64(len("x")), Linkname: linkname}
		if typeFlag == tar.TypeSymlink {
			hdr.Size = 0
		}
		_ = tw.WriteHeader(hdr)
		if hdr.Size > 0 {
			_, _ = tw.Write([]byte("x"))
		}
		_ = tw.Close()
		_ = gz.Close()
		return b.Bytes()
	}
	travResp, _ := uploadRestoreMultipart(t, e.ts.URL+"/api/v2/backup/restore", "evil.tar.gz", makeEvilTar("../evil", tar.TypeReg, ""), nil, adminTok)
	if travResp.StatusCode != http.StatusBadRequest {
		t.Fatalf("path traversal tar = %d, want 400", travResp.StatusCode)
	}
	symResp, _ := uploadRestoreMultipart(t, e.ts.URL+"/api/v2/backup/restore", "sym.tar.gz", makeEvilTar("media/link", tar.TypeSymlink, "/etc/passwd"), nil, adminTok)
	if symResp.StatusCode != http.StatusBadRequest {
		t.Fatalf("symlink tar = %d, want 400", symResp.StatusCode)
	}

	// Mutate live data + remove media + warm API cache.
	if _, err := e.st.CreateItem(ctx, store.Item{Title: "待覆盖的脏任务", DateLocal: todayKey}, loc); err != nil {
		t.Fatal(err)
	}
	if _, err := aliceHandle.st.CreateItem(ctx, store.Item{Title: "Alice待覆盖任务", DateLocal: todayKey}, loc); err != nil {
		t.Fatal(err)
	}
	_ = os.Remove(filepath.Join(e.srv.mediaDir(), "root.txt"))
	_ = os.Remove(filepath.Join(aliceHandle.mediaDir, "alice.txt"))

	// Warm apiCache before restore.
	warmReq := httptest.NewRequest(http.MethodGet, "/api/v2/today", nil)
	warmReq.Header.Set("Authorization", "Bearer "+adminTok)
	warmRec := httptest.NewRecorder()
	e.srv.Handler().ServeHTTP(warmRec, warmReq)
	if warmRec.Code != http.StatusOK || !strings.Contains(warmRec.Body.String(), "待覆盖的脏任务") {
		t.Fatalf("expected dirty item before restore: %d %s", warmRec.Code, warmRec.Body.String())
	}

	// Restore single .db snapshot first and verify cache invalidated.
	dbResp, dbOut := uploadRestoreMultipart(t, e.ts.URL+"/api/v2/backup/restore", "today.db", dbBytes, nil, adminTok)
	if dbResp.StatusCode != http.StatusOK || dbOut["ok"] != true {
		t.Fatalf("single db restore = %d %+v", dbResp.StatusCode, dbOut)
	}
	if cc := dbResp.Header.Get("Cache-Control"); !strings.Contains(cc, "no-store") {
		t.Fatalf("restore Cache-Control = %q, want no-store", cc)
	}
	if _, err := os.Stat(filepath.Join(e.srv.backupDir())); err != nil {
		t.Fatalf("expected backup dir present: %v", err)
	}
	e.srv.apiCacheMu.RLock()
	apiCacheLen := len(e.srv.apiCache)
	e.srv.apiCacheMu.RUnlock()
	if apiCacheLen != 0 {
		t.Fatalf("expected apiCache cleared after restore, got %d", apiCacheLen)
	}

	// Mutate again, then restore full .tar.gz including member DB + media.
	if _, err := e.st.CreateItem(ctx, store.Item{Title: "第二次脏任务", DateLocal: todayKey}, loc); err != nil {
		t.Fatal(err)
	}
	adminTok2, _, err := e.srv.issueSignedTokenForUser(ctx, bearerTokenTag, e.srv.ownerUser(ctx), time.Now())
	if err != nil {
		t.Fatal(err)
	}
	tarResp, tarOut := uploadRestoreMultipart(t, e.ts.URL+"/api/v2/backup/restore", "today-backup.tar.gz", tarGzData, nil, adminTok2)
	if tarResp.StatusCode != http.StatusOK || tarOut["ok"] != true || int(tarOut["restored_users"].(float64)) != 1 {
		t.Fatalf("tar.gz restore = %d %+v", tarResp.StatusCode, tarOut)
	}

	// Verify root item & media restored and dirty item gone.
	rootItems, err := e.st.ItemsOn(ctx, todayKey)
	if err != nil {
		t.Fatal(err)
	}
	var titles []string
	for _, it := range rootItems {
		titles = append(titles, it.Title)
	}
	joined := strings.Join(titles, ",")
	if !strings.Contains(joined, "Admin原始任务") || strings.Contains(joined, "第二次脏任务") {
		t.Fatalf("unexpected restored root items: %v", titles)
	}
	if got, err := os.ReadFile(filepath.Join(e.srv.mediaDir(), "root.txt")); err != nil || string(got) != "root-media" {
		t.Fatalf("root media not restored: %q %v", got, err)
	}

	// Verify member DB & media restored via fresh tenant handle.
	aliceAfter, err := e.srv.tenantByUser(ctx, alice)
	if err != nil {
		t.Fatal(err)
	}
	aliceItems, err := aliceAfter.st.ItemsOn(ctx, todayKey)
	if err != nil {
		t.Fatal(err)
	}
	var aTitles []string
	for _, it := range aliceItems {
		aTitles = append(aTitles, it.Title)
	}
	aJoined := strings.Join(aTitles, ",")
	if !strings.Contains(aJoined, "Alice恢复前任务") || strings.Contains(aJoined, "Alice待覆盖任务") {
		t.Fatalf("unexpected restored alice items: %v", aTitles)
	}
	if got, err := os.ReadFile(filepath.Join(aliceAfter.mediaDir, "alice.txt")); err != nil || string(got) != "alice-media" {
		t.Fatalf("alice media not restored: %q %v", got, err)
	}
}

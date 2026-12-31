package server

import (
	"bytes"
	"compress/gzip"
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"today/internal/frame"
	"today/internal/store"
)

func TestAPICachePrecompressedGzipAndInvalidation(t *testing.T) {
	e := newTestEnv(t)
	e.login(e.password())

	// First GET warms apiCache and returns an ETag.
	req1, _ := http.NewRequest(http.MethodGet, e.ts.URL+"/api/v2/bootstrap", nil)
	req1.Header.Set("Accept-Encoding", "gzip")
	resp1, err := e.client.Do(req1)
	if err != nil {
		t.Fatal(err)
	}
	raw1, err := io.ReadAll(resp1.Body)
	resp1.Body.Close()
	if err != nil || resp1.StatusCode != http.StatusOK {
		t.Fatalf("bootstrap #1 = %d err=%v", resp1.StatusCode, err)
	}
	etag1 := resp1.Header.Get("ETag")
	if etag1 == "" {
		t.Fatal("missing ETag on bootstrap")
	}
	entry, ok := e.srv.getAPICache(etag1)
	if !ok || len(entry.raw) == 0 || len(entry.gz) == 0 {
		t.Fatalf("expected populated apiCache raw+gz for %s (ok=%v raw=%d gz=%d)", etag1, ok, len(entry.raw), len(entry.gz))
	}

	// Second GET without If-None-Match hits pre-compressed gzip cache.
	req2, _ := http.NewRequest(http.MethodGet, e.ts.URL+"/api/v2/bootstrap", nil)
	req2.Header.Set("Accept-Encoding", "gzip")
	resp2, err := e.client.Do(req2)
	if err != nil {
		t.Fatal(err)
	}
	gzBody, _ := io.ReadAll(resp2.Body)
	resp2.Body.Close()
	if resp2.StatusCode != http.StatusOK || resp2.Header.Get("Content-Encoding") != "gzip" {
		t.Fatalf("bootstrap #2 = %d ce=%q", resp2.StatusCode, resp2.Header.Get("Content-Encoding"))
	}
	gr, err := gzip.NewReader(bytes.NewReader(gzBody))
	if err != nil {
		t.Fatalf("gzip reader: %v", err)
	}
	decoded, _ := io.ReadAll(gr)
	_ = gr.Close()
	if !bytes.Equal(decoded, entry.raw) {
		t.Fatal("cached gzip payload does not decode to raw JSON")
	}

	// If-None-Match returns 304.
	req3, _ := http.NewRequest(http.MethodGet, e.ts.URL+"/api/v2/bootstrap", nil)
	req3.Header.Set("If-None-Match", etag1)
	resp3, err := e.client.Do(req3)
	if err != nil {
		t.Fatal(err)
	}
	resp3.Body.Close()
	if resp3.StatusCode != http.StatusNotModified {
		t.Fatalf("bootstrap #3 = %d, want 304", resp3.StatusCode)
	}
	_ = raw1

	// Write mutates rev and produces a new ETag with updated payload.
	e.apiJSON("POST", "/api/v2/items", map[string]any{"raw": "缓存失效测试事项"}, nil)
	req4, _ := http.NewRequest(http.MethodGet, e.ts.URL+"/api/v2/bootstrap", nil)
	req4.Header.Set("If-None-Match", etag1)
	resp4, err := e.client.Do(req4)
	if err != nil {
		t.Fatal(err)
	}
	body4, _ := io.ReadAll(resp4.Body)
	resp4.Body.Close()
	if resp4.StatusCode != http.StatusOK {
		t.Fatalf("bootstrap #4 after write = %d, want 200", resp4.StatusCode)
	}
	if resp4.Header.Get("ETag") == etag1 || !strings.Contains(string(body4), "缓存失效测试事项") {
		t.Fatalf("expected fresh bootstrap after write, etag=%q", resp4.Header.Get("ETag"))
	}
}

func TestUserCacheBoundToSharedRev(t *testing.T) {
	e := newTestEnv(t)
	ctx := context.Background()
	// Ensure owner row exists, then verify cache is bound to sharedRev.
	_ = e.srv.ownerUser(ctx)
	revBefore := e.srv.sharedRev.Load()
	if _, err := e.srv.cachedUserByID(ctx, store.OwnerUserID); err != nil {
		t.Fatal(err)
	}
	e.srv.userCacheMu.RLock()
	cachedRev := e.srv.userCacheRev
	_, exists := e.srv.userCache[store.OwnerUserID]
	e.srv.userCacheMu.RUnlock()
	if !exists || cachedRev != revBefore {
		t.Fatalf("expected owner cached at rev %d, got exists=%v rev=%d", revBefore, exists, cachedRev)
	}
	e.srv.invalidateUserCache(store.OwnerUserID)
	if e.srv.sharedRev.Load() <= revBefore {
		t.Fatal("expected invalidateUserCache to advance sharedRev")
	}
}

func TestFrameAndPreviewPNGCache(t *testing.T) {
	e := newTestEnv(t)
	e.login(e.password())

	var paired struct {
		Token string `json:"token"`
	}
	e.apiJSON("POST", "/api/v2/devices/pair", map[string]string{"id": "fdev1", "name": "书房屏"}, &paired)
	tok := paired.Token

	// Normal frame fetch populates cache.
	getFrame := func(query, inm string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodGet, "/v1/devices/fdev1/frame"+query, nil)
		req.Header.Set("X-Device-Token", tok)
		if inm != "" {
			req.Header.Set("If-None-Match", inm)
		}
		rec := httptest.NewRecorder()
		e.srv.Handler().ServeHTTP(rec, req)
		return rec
	}

	// First fetch consumes pair's queued ForceRefresh; verify unforced fetch stays canonical.
	r1 := getFrame("", "")
	if r1.Code != http.StatusOK {
		t.Fatalf("frame #1 = %d", r1.Code)
	}
	etag1 := r1.Header().Get("ETag")
	if etag1 == "" {
		t.Fatal("missing frame ETag")
	}
	rCanonical := getFrame("", "")
	if rCanonical.Code != http.StatusOK {
		t.Fatalf("frame canonical = %d", rCanonical.Code)
	}
	decCanon, err := frame.Decode(rCanonical.Body.Bytes())
	if err != nil || decCanon.Flags&frame.FlagForceFull != 0 {
		t.Fatalf("canonical frame should be unforced: err=%v flags=%d", err, decCanon.Flags)
	}
	// Matching ETag returns 304.
	r304 := getFrame("", etag1)
	if r304.Code != http.StatusNotModified {
		t.Fatalf("frame 304 = %d, want 304", r304.Code)
	}

	// force=1 sets FlagForceFull, recomputes valid CRC32, and preserves ETag & unforced cache.
	rForce := getFrame("?force=1", etag1)
	if rForce.Code != http.StatusOK {
		t.Fatalf("frame force=1 = %d, want 200", rForce.Code)
	}
	if rForce.Header().Get("ETag") != etag1 {
		t.Fatalf("force ETag = %q, want %q", rForce.Header().Get("ETag"), etag1)
	}
	decoded, err := frame.Decode(rForce.Body.Bytes())
	if err != nil {
		t.Fatalf("Decode(forced frame) failed (bad CRC?): %v", err)
	}
	if decoded.Flags&frame.FlagForceFull == 0 {
		t.Fatal("expected FlagForceFull set on forced frame")
	}
	// Subsequent unforced fetch still returns exact unforced cached bytes.
	r2 := getFrame("", "")
	if r2.Code != http.StatusOK || !bytes.Equal(rCanonical.Body.Bytes(), r2.Body.Bytes()) {
		t.Fatal("cached canonical frame was corrupted by force=1")
	}

	// Preview PNG caches by scale and supports ETag / 304.
	p1 := e.get("/api/v2/devices/preview.png?theme=desk-split&scale=2")
	png1 := e.readBody(p1)
	pngETag := p1.Header.Get("ETag")
	if p1.StatusCode != http.StatusOK || pngETag == "" || len(png1) < 100 {
		t.Fatalf("preview #1 = %d etag=%q len=%d", p1.StatusCode, pngETag, len(png1))
	}
	pReq, _ := http.NewRequest(http.MethodGet, e.ts.URL+"/api/v2/devices/preview.png?theme=desk-split&scale=2", nil)
	pReq.Header.Set("If-None-Match", pngETag)
	p2, err := e.client.Do(pReq)
	if err != nil {
		t.Fatal(err)
	}
	p2.Body.Close()
	if p2.StatusCode != http.StatusNotModified {
		t.Fatalf("preview 304 = %d, want 304", p2.StatusCode)
	}
}

package webapp

import (
	"bytes"
	"compress/gzip"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// A machine without Node still runs `go test ./...`, so the package must
// answer something useful with no build on disk: the placeholder explains
// how to build, instead of a blank 404.
func TestPlaceholderWithoutBuild(t *testing.T) {
	h := handlerFor(http.FS(FS()))
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", rec.Code)
	}
	if !strings.Contains(rec.Body.String(), "pnpm") {
		t.Fatalf("placeholder does not say how to build: %q", rec.Body.String()[:120])
	}
	if ct := rec.Header().Get("Content-Type"); !strings.HasPrefix(ct, "text/html") {
		t.Fatalf("content type = %q", ct)
	}
}

// testBuild writes a miniature Vite output: a shell, a hashed asset and an
// image, which is all the handler has to tell apart.
func testBuild(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	write := func(name, body string) {
		path := filepath.Join(dir, name)
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	write("index.html", "<!doctype html><title>today</title>")
	write("sw.js", "self.skipWaiting()")
	write("registerSW.js", "/* register */")
	write("assets/index-abc123.js", "console.log(1)")
	write("favicon.png", "png")
	return dir
}

func TestServesBuildAndFallsBackToShell(t *testing.T) {
	dir := testBuild(t)
	if err := os.WriteFile(filepath.Join(dir, "push-sw.js"), []byte("self.addEventListener('push', ()=>{})"), 0o644); err != nil {
		t.Fatal(err)
	}
	h := handlerFor(http.Dir(dir))

	cases := []struct {
		path       string
		code       int
		body       string
		cache      string
		ctype      string
		hasContent bool
	}{
		// Routing is the browser's: a deep link must reach the shell.
		{path: "/app/items/xyz", code: 200, body: "<!doctype html>", cache: "no-cache, no-store, must-revalidate"},
		{path: "/", code: 200, body: "<!doctype html>", cache: "no-cache, no-store, must-revalidate"},
		{path: "/index.html", code: 200, body: "<!doctype html>", cache: "no-cache, no-store, must-revalidate"},
		{path: "/sw.js", code: 200, body: "skipWaiting", cache: "no-cache, no-store, must-revalidate"},
		{path: "/push-sw.js", code: 200, body: "addEventListener", cache: "no-cache, no-store, must-revalidate"},
		{path: "/registerSW.js", code: 200, body: "register", cache: "no-cache, no-store, must-revalidate"},
		// A real file keeps its own identity and may be cached hard.
		{path: "/assets/index-abc123.js", code: 200, body: "console.log(1)", cache: "immutable"},
		// Names with an extension that do not exist are mistakes, not routes.
		{path: "/assets/", code: 404, cache: "no-store", ctype: "text/plain"},
		{path: "/assets/index-gone.js", code: 404, cache: "no-store", ctype: "text/plain"},
		{path: "/favicon.png", code: 200, body: "png"},
	}
	for _, c := range cases {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, c.path, nil))
		if rec.Code != c.code {
			t.Fatalf("%s: status = %d, want %d", c.path, rec.Code, c.code)
		}
		if c.body != "" && !strings.Contains(rec.Body.String(), c.body) {
			t.Fatalf("%s: body = %q, want it to contain %q", c.path, rec.Body.String(), c.body)
		}
		if c.cache != "" && !strings.Contains(rec.Header().Get("Cache-Control"), c.cache) {
			t.Fatalf("%s: cache-control = %q, want %q", c.path, rec.Header().Get("Cache-Control"), c.cache)
		}
		if c.ctype != "" && !strings.HasPrefix(rec.Header().Get("Content-Type"), c.ctype) {
			t.Fatalf("%s: content-type = %q, want prefix %q", c.path, rec.Header().Get("Content-Type"), c.ctype)
		}
	}
}

// A directory request must not list files: that leaks the build's shape and
// is never what the page wants.
func TestDirectoryIsNotListed(t *testing.T) {
	h := handlerFor(http.Dir(testBuild(t)))
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/assets/", nil))
	if strings.Contains(rec.Body.String(), "index-abc123.js") {
		t.Fatalf("directory listing leaked: %q", rec.Body.String())
	}
	if rec.Code != 200 && rec.Code != 404 {
		t.Fatalf("status = %d", rec.Code)
	}
}

// A released app serves the bundle embedded at build time. Reading the working
// directory would let a stale dist/ in whatever folder the process was started
// from answer instead — someone else's build, at our address.
func TestProductionIgnoresTheWorkingDirectory(t *testing.T) {
	dir := testBuild(t)
	write := func(name, body string) {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	write("index.html", "<!doctype html><title>from the working directory</title>")

	// dev=false must not look at distDir. The package's own distDir is the
	// checkout's frontend/web/dist, which may exist; the assertion therefore
	// pins the behaviour through the helper the Handler uses, not the real
	// directory.
	if _, ok := diskBuild(false); ok {
		t.Fatal("production would read the working directory")
	}
	t.Setenv("TODAY_WEB_DIST", dir)
	if _, ok := diskBuild(false); !ok {
		t.Fatal("an explicit TODAY_WEB_DIST should be honoured")
	}
}

func TestIconFromDirDoesNotFallBackWhenExplicitDirIsSet(t *testing.T) {
	dir := testBuild(t)
	if _, _, ok := IconFromDir(dir, "push-sw.js", true); ok {
		t.Fatal("missing file in explicit dir must not fall back to frontend/web/dist or embedded")
	}
	t.Setenv("TODAY_WEB_DIST", dir)
	if _, _, ok := IconFromDir("", "push-sw.js", true); ok {
		t.Fatal("missing file in TODAY_WEB_DIST must not fall back to frontend/web/dist or embedded")
	}
}

func TestStaticAssetsETagAnd304(t *testing.T) {
	dir := testBuild(t)
	if err := os.WriteFile(filepath.Join(dir, "build-id.txt"), []byte("build-42"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "manifest.webmanifest"), []byte(`{"name":"Today"}`), 0o644); err != nil {
		t.Fatal(err)
	}
	h := handlerFor(http.Dir(dir))

	// Cacheable asset returns ETag and honours If-None-Match -> 304.
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/assets/index-abc123.js", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", rec.Code)
	}
	etag := rec.Header().Get("ETag")
	if etag == "" {
		t.Fatal("expected ETag on /assets/index-abc123.js")
	}
	req304 := httptest.NewRequest(http.MethodGet, "/assets/index-abc123.js", nil)
	req304.Header.Set("If-None-Match", "W/"+etag)
	rec304 := httptest.NewRecorder()
	h.ServeHTTP(rec304, req304)
	if rec304.Code != http.StatusNotModified {
		t.Fatalf("304 status = %d, want 304", rec304.Code)
	}
	if rec304.Body.Len() != 0 {
		t.Fatalf("304 body len = %d, want 0", rec304.Body.Len())
	}

	// no-store assets must not emit ETag.
	for _, p := range []string{"/index.html", "/sw.js", "/manifest.webmanifest"} {
		r := httptest.NewRecorder()
		h.ServeHTTP(r, httptest.NewRequest(http.MethodGet, p, nil))
		if got := r.Header().Get("ETag"); got != "" {
			t.Fatalf("%s should not emit ETag, got %q", p, got)
		}
		if cc := r.Header().Get("Cache-Control"); !strings.Contains(cc, "no-store") {
			t.Fatalf("%s Cache-Control = %q, want no-store", p, cc)
		}
	}
}

func TestImmutableAssetPrecompressedGzipCache(t *testing.T) {
	dir := testBuild(t)
	jsBody := "export const x = '" + strings.Repeat("today-", 50) + "';"
	if err := os.WriteFile(filepath.Join(dir, "assets", "bundle-xyz.js"), []byte(jsBody), 0o644); err != nil {
		t.Fatal(err)
	}
	h := handlerForWithPrecompress(http.Dir(dir), true).(*spaHandler)

	for i := 0; i < 2; i++ {
		req := httptest.NewRequest(http.MethodGet, "/assets/bundle-xyz.js", nil)
		req.Header.Set("Accept-Encoding", "gzip")
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("attempt %d status = %d, want 200", i, rec.Code)
		}
		if rec.Header().Get("Content-Encoding") != "gzip" {
			t.Fatalf("attempt %d expected Content-Encoding: gzip", i)
		}
		if rec.Header().Get("Content-Length") == "" {
			t.Fatalf("attempt %d expected Content-Length set", i)
		}
		if !strings.Contains(rec.Header().Get("Cache-Control"), "immutable") {
			t.Fatalf("attempt %d expected immutable Cache-Control", i)
		}
		zr, err := gzip.NewReader(bytes.NewReader(rec.Body.Bytes()))
		if err != nil {
			t.Fatalf("attempt %d gzip reader: %v", i, err)
		}
		decoded, err := io.ReadAll(zr)
		_ = zr.Close()
		if err != nil || string(decoded) != jsBody {
			t.Fatalf("attempt %d decoded mismatch: err=%v", i, err)
		}
	}
	var cachedCount int
	h.gzipCache.Range(func(_, _ any) bool {
		cachedCount++
		return true
	})
	if cachedCount != 1 {
		t.Fatalf("expected 1 entry in gzipCache, got %d", cachedCount)
	}
}

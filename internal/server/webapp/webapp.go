// Package webapp serves the React frontend.
//
// `go test ./...` must run on a machine without Node, and a released .app must
// carry its pages, so the package embeds what it serves:
//
//   - `dist/` holds a committed placeholder that explains how to build;
//   - `build/` is empty in the repository (only .gitkeep is tracked) and holds
//     the real bundle when scripts/build-web.sh runs before a release build.
//
// At run time a local build wins over the embedded copy, so `pnpm -C frontend
// dev` plus `go run .` does not need the Go binary rebuilt:
//
//   - `TODAY_WEB_DIST` names a directory, or
//   - `frontend/web/dist` exists in the working tree.
//
// The desktop app's own bundle is injected by mygo's build, which is a
// different window and does not come through here.
package webapp

import (
	"bytes"
	"compress/gzip"
	"embed"
	"fmt"
	"hash/fnv"
	"io"
	"io/fs"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
)

//go:embed all:dist all:build
var embedded embed.FS

// distDir is where a local build lands, relative to the repository root.
const distDir = "frontend/web/dist"

// Handler serves the bundle: a local build in development, then the bundle
// embedded at release time, then the placeholder.
//
// The disk copy is only consulted in development (or when TODAY_WEB_DIST is
// set explicitly). A released app must serve the pages it was built with: if
// it read the working directory, starting it from a checkout — or from a
// folder with a stale dist/ — would silently serve someone else's build.
func Handler(dev bool) http.Handler {
	return HandlerForDir("", dev)
}

// HandlerForDir is Handler with an explicit web bundle directory override
// (used when TODAY_WEB_DIST is passed via config).
func HandlerForDir(dir string, dev bool) http.Handler {
	if strings.TrimSpace(dir) != "" {
		return handlerForWithPrecompress(http.Dir(dir), !dev)
	}
	if root, ok := diskBuild(dev); ok {
		return handlerForWithPrecompress(root, !dev)
	}
	if bundle := embeddedDir("build"); bundle != nil {
		return handlerForWithPrecompress(http.FS(bundle), !dev)
	}
	return handlerForWithPrecompress(http.FS(FS()), !dev)
}

// diskBuild is the one place that decides whether a directory may answer
// instead of the embedded bundle: an explicit TODAY_WEB_DIST always may, the
// checkout's dist/ only in development.
func diskBuild(dev bool) (http.FileSystem, bool) {
	if dir := os.Getenv("TODAY_WEB_DIST"); dir != "" {
		return http.Dir(dir), true
	}
	if !dev {
		return nil, false
	}
	if info, err := os.Stat(filepath.Join(distDir, "index.html")); err == nil && !info.IsDir() {
		return http.Dir(distDir), true
	}
	return nil, false
}

// Icon returns one of the few images the app serves from its bundle root
// (favicon.ico, favicon.svg, favicon-light.png, favicon-dark.png,
// apple-touch-icon.png).
//
// The login form needs them before there is a session, so it cannot fetch them
// through Handler: that tree sits behind requireSession. Resolving here keeps a
// single source of truth and lets a local build, a release bundle and the
// checked-in placeholder all answer the same way.
//
// The embedded copy wins in a released app for the same reason Handler skips
// the working directory; dev keeps the disk first so a regenerated icon shows
// up without rebuilding.
func Icon(name string, dev bool) ([]byte, string, bool) {
	return IconFromDir("", name, dev)
}

// IconFromDir resolves a root-level bundle asset (icon, service worker script)
// checking an explicit directory override first, then TODAY_WEB_DIST, then
// embedded/dev sources.
func IconFromDir(dir, name string, dev bool) ([]byte, string, bool) {
	if name == "" || strings.ContainsAny(name, `/\\`) || strings.Contains(name, "..") {
		return nil, "", false
	}
	return readAssetFromDir(dir, name, dev)
}

// SplashFromDir resolves splash/<name> from the active bundle using the same
// precedence as IconFromDir. Callers must validate name against a strict allowlist.
func SplashFromDir(dir, name string, dev bool) ([]byte, string, bool) {
	if name == "" || strings.ContainsAny(name, `/\\`) || strings.Contains(name, "..") {
		return nil, "", false
	}
	return readAssetFromDir(dir, "splash/"+name, dev)
}

func readAssetFromDir(dir, rel string, dev bool) ([]byte, string, bool) {
	// When an explicit bundle directory is configured (Config.WebDist or
	// TODAY_WEB_DIST), treat it as authoritative and do not fall back to
	// frontend/web/dist or the embedded placeholder on a missing file.
	if explicit := strings.TrimSpace(dir); explicit != "" {
		body, err := os.ReadFile(filepath.Join(explicit, filepath.FromSlash(rel)))
		if err != nil {
			return nil, "", false
		}
		return body, contentTypeOf(rel), true
	}
	if envDir := strings.TrimSpace(os.Getenv("TODAY_WEB_DIST")); envDir != "" {
		body, err := os.ReadFile(filepath.Join(envDir, filepath.FromSlash(rel)))
		if err != nil {
			return nil, "", false
		}
		return body, contentTypeOf(rel), true
	}
	if !dev {
		if body, ctype, ok := iconFromEmbed(rel); ok {
			return body, ctype, true
		}
	}
	if body, err := os.ReadFile(filepath.Join(distDir, filepath.FromSlash(rel))); err == nil {
		return body, contentTypeOf(rel), true
	}
	if body, ctype, ok := iconFromEmbed(rel); ok {
		return body, ctype, true
	}
	return nil, "", false
}

func iconFromEmbed(name string) ([]byte, string, bool) {
	for _, sub := range []string{"build", "dist"} {
		if body, err := fs.ReadFile(embedded, sub+"/"+name); err == nil {
			return body, contentTypeOf(name), true
		}
	}
	return nil, "", false
}

// handlerFor is Handler with the source settled. Tests point it at a
// miniature build without touching the tree.
func handlerFor(root http.FileSystem) http.Handler {
	return handlerForWithPrecompress(root, true)
}

func handlerForWithPrecompress(root http.FileSystem, precompress bool) http.Handler {
	buildID := ""
	if f, err := root.Open("build-id.txt"); err == nil {
		if b, err := io.ReadAll(io.LimitReader(f, 128)); err == nil {
			buildID = strings.TrimSpace(string(b))
		}
		_ = f.Close()
	}
	return &spaHandler{root: root, buildID: buildID, precompress: precompress}
}

// embeddedDir returns the named directory of the embedded tree, or "" when it
// has no index.html — which is the checked-in state of build/.
func embeddedDir(name string) fs.FS {
	sub, err := fs.Sub(embedded, name)
	if err != nil {
		return nil
	}
	if _, err := fs.Stat(sub, "index.html"); err != nil {
		return nil
	}
	return sub
}

// FS is the placeholder, for tests that do not want a build on disk.
func FS() fs.FS {
	sub, err := fs.Sub(embedded, "dist")
	if err != nil {
		// dist/index.html is committed, so this cannot happen in a sound tree.
		panic("webapp: embedded dist: " + err.Error())
	}
	return sub
}

// spaHandler serves files from root and answers every other path with the
// app's index.html, which is what a single-page app needs on reload.
type spaHandler struct {
	root        http.FileSystem
	buildID     string
	precompress bool
	gzipCache   sync.Map // etag -> gzipped []byte
}

func isPrecompressibleAsset(name string) bool {
	if !strings.HasPrefix(name, "assets/") {
		return false
	}
	switch strings.ToLower(path.Ext(name)) {
	case ".js", ".mjs", ".css", ".svg":
		return true
	}
	return false
}

func acceptsGzipHeader(header string) bool {
	if header == "" {
		return false
	}
	for _, part := range strings.Split(header, ",") {
		segs := strings.Split(strings.TrimSpace(part), ";")
		if !strings.EqualFold(strings.TrimSpace(segs[0]), "gzip") {
			continue
		}
		q := 1.0
		for _, param := range segs[1:] {
			kv := strings.SplitN(strings.TrimSpace(param), "=", 2)
			if len(kv) == 2 && strings.EqualFold(strings.TrimSpace(kv[0]), "q") {
				if parsed, err := strconv.ParseFloat(strings.TrimSpace(kv[1]), 64); err == nil {
					q = parsed
				}
			}
		}
		if q > 0 {
			return true
		}
	}
	return false
}

func (h *spaHandler) loadPrecompressed(etag string, f http.File) ([]byte, error) {
	if v, ok := h.gzipCache.Load(etag); ok {
		return v.([]byte), nil
	}
	raw, err := io.ReadAll(f)
	if err != nil {
		return nil, err
	}
	var buf bytes.Buffer
	gw, err := gzip.NewWriterLevel(&buf, gzip.DefaultCompression)
	if err != nil {
		return nil, err
	}
	if _, err := gw.Write(raw); err != nil {
		_ = gw.Close()
		return nil, err
	}
	if err := gw.Close(); err != nil {
		return nil, err
	}
	out := buf.Bytes()
	actual, _ := h.gzipCache.LoadOrStore(etag, out)
	return actual.([]byte), nil
}

func (h *spaHandler) etagFor(name string, info fs.FileInfo) string {
	sum := fnv.New64a()
	_, _ = io.WriteString(sum, h.buildID)
	_, _ = io.WriteString(sum, "|")
	_, _ = io.WriteString(sum, name)
	_, _ = fmt.Fprintf(sum, "|%d|%d", info.Size(), info.ModTime().UnixNano())
	return fmt.Sprintf(`"%x"`, sum.Sum64())
}

func ifNoneMatchMatches(header, etag string) bool {
	if header == "" || etag == "" {
		return false
	}
	norm := strings.TrimPrefix(etag, "W/")
	for _, part := range strings.Split(header, ",") {
		cand := strings.TrimSpace(part)
		if cand == "*" || cand == etag || strings.TrimPrefix(cand, "W/") == norm {
			return true
		}
	}
	return false
}

const noStoreHeader = "no-cache, no-store, must-revalidate"

func isNoStoreScript(name string) bool {
	switch name {
	case "sw.js", "push-sw.js", "registerSW.js":
		return true
	}
	return false
}

// HasStaticExtension reports whether name ends with a known static asset
// suffix (used to return 404 text/plain instead of an HTML fallback or login redirect).
func HasStaticExtension(name string) bool {
	switch strings.ToLower(path.Ext(name)) {
	case ".js", ".mjs", ".css", ".map", ".json", ".webmanifest",
		".png", ".jpg", ".jpeg", ".gif", ".svg", ".webp", ".ico",
		".woff", ".woff2", ".ttf", ".otf", ".txt", ".xml":
		return true
	}
	return false
}

// IsMissingAsset reports whether urlPath targets /assets/* or a static asset
// extension that does not exist in the active bundle.
func IsMissingAsset(dir string, dev bool, urlPath string) bool {
	name := strings.TrimPrefix(path.Clean("/"+urlPath), "/")
	if name == "" {
		return false
	}
	if name != "assets" && !strings.HasPrefix(name, "assets/") && !HasStaticExtension(name) {
		return false
	}
	var root http.FileSystem
	switch {
	case strings.TrimSpace(dir) != "":
		root = http.Dir(dir)
	case func() bool { _, ok := diskBuild(dev); return ok }():
		root, _ = diskBuild(dev)
	case embeddedDir("build") != nil:
		root = http.FS(embeddedDir("build"))
	default:
		root = http.FS(FS())
	}
	f, err := root.Open(name)
	if err != nil {
		return true
	}
	defer f.Close()
	info, err := f.Stat()
	return err != nil || info.IsDir()
}

// WriteMissingAsset writes the canonical 404 text/plain + no-store response.
func WriteMissingAsset(w http.ResponseWriter) {
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusNotFound)
	_, _ = w.Write([]byte("not found\n"))
}

func writeMissingAsset(w http.ResponseWriter) { WriteMissingAsset(w) }

func (h *spaHandler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	name := strings.TrimPrefix(path.Clean("/"+r.URL.Path), "/")
	if name == "" {
		h.serveIndex(w, r)
		return
	}
	f, err := h.root.Open(name)
	if err != nil {
		if strings.HasPrefix(name, "assets/") || strings.Contains(path.Base(name), ".") {
			writeMissingAsset(w)
			return
		}
		h.serveIndex(w, r)
		return
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil || info.IsDir() {
		if name == "assets" || strings.HasPrefix(name, "assets/") {
			writeMissingAsset(w)
			return
		}
		h.serveIndex(w, r)
		return
	}
	if ctype := contentTypeOf(name); ctype != "" {
		w.Header().Set("Content-Type", ctype)
	}
	// Vite writes content-hashed names under assets/, so those never change
	// meaning; index.html and service worker scripts must never be cached.
	switch {
	case strings.HasPrefix(name, "assets/"):
		w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	case name == "index.html" || name == "manifest.webmanifest" || isNoStoreScript(name):
		w.Header().Set("Cache-Control", noStoreHeader)
	}
	if name != "index.html" && name != "manifest.webmanifest" && !isNoStoreScript(name) {
		etag := h.etagFor(name, info)
		w.Header().Set("ETag", etag)
		if ifNoneMatchMatches(r.Header.Get("If-None-Match"), etag) {
			w.WriteHeader(http.StatusNotModified)
			return
		}
		if h.precompress && isPrecompressibleAsset(name) && acceptsGzipHeader(r.Header.Get("Accept-Encoding")) {
			if gz, err := h.loadPrecompressed(etag, f); err == nil {
				w.Header().Set("Content-Encoding", "gzip")
				w.Header().Add("Vary", "Accept-Encoding")
				w.Header().Set("Content-Length", strconv.Itoa(len(gz)))
				_, _ = w.Write(gz)
				return
			}
		}
	}
	_, _ = io.Copy(w, f)
}

func (h *spaHandler) serveIndex(w http.ResponseWriter, r *http.Request) {
	f, err := h.root.Open("index.html")
	if err != nil {
		http.Error(w, "web build missing: run pnpm --dir frontend build", http.StatusInternalServerError)
		return
	}
	defer f.Close()
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", noStoreHeader)
	_, _ = io.Copy(w, f)
}

func contentTypeOf(name string) string {
	switch strings.ToLower(path.Ext(name)) {
	case ".html":
		return "text/html; charset=utf-8"
	case ".js", ".mjs":
		return "text/javascript; charset=utf-8"
	case ".css":
		return "text/css; charset=utf-8"
	case ".json", ".map":
		return "application/json"
	case ".webmanifest":
		return "application/manifest+json; charset=utf-8"
	case ".svg":
		return "image/svg+xml"
	case ".png":
		return "image/png"
	case ".webp":
		return "image/webp"
	case ".woff2":
		return "font/woff2"
	case ".woff":
		return "font/woff"
	case ".ico":
		return "image/x-icon"
	default:
		return "application/octet-stream"
	}
}

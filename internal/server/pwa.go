package server

import (
	"encoding/json"
	"net/http"
	"strings"

	"today/internal/i18n"
	"today/internal/server/webapp"
)

// BuildVersion and BuildID are overwritten via -ldflags in release/Docker builds.
var (
	BuildVersion = "dev"
	BuildID      = "dev"
)

var swScripts = []string{
	"sw.js",
	"push-sw.js",
	"registerSW.js",
}

func (s *Server) resolveBuildID() string {
	// Prefer build-id.txt shipped alongside the built web bundle so server
	// and Vite client build IDs always agree (preventing infinite reload loops).
	// Never fall back to a per-process random instanceID.
	buildID := BuildID
	if body, _, ok := webapp.IconFromDir(s.cfg.WebDist, "build-id.txt", s.cfg.Dev); ok {
		if fromFile := strings.TrimSpace(string(body)); fromFile != "" {
			buildID = fromFile
		}
	}
	if buildID == "" {
		buildID = "dev"
	}
	return buildID
}

func (s *Server) currentBuildID() string {
	if s.cfg.Dev {
		return s.resolveBuildID()
	}
	s.buildIDOnce.Do(func() {
		s.buildIDVal = s.resolveBuildID()
	})
	return s.buildIDVal
}

func (s *Server) handleVersion(w http.ResponseWriter, _ *http.Request) {
	buildID := s.currentBuildID()
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache, no-store, must-revalidate")
	_ = json.NewEncoder(w).Encode(map[string]string{
		"version":  BuildVersion,
		"build_id": buildID,
	})
}

// handleManifest serves a dynamic Web App Manifest without theme_color or
// orientation lock so iPad landscape adapts naturally and live themes stay accurate.
func (s *Server) handleManifest(w http.ResponseWriter, r *http.Request) {
	style := "slate"
	dark := false
	if r != nil {
		if c, err := r.Cookie("today_ui_style"); err == nil {
			style = strings.TrimSpace(c.Value)
		}
		if c, err := r.Cookie("today_ui_dark"); err == nil && strings.TrimSpace(c.Value) == "1" {
			dark = true
		}
	}
	bg := "#e7e9ee" // Slate light (default)
	if dark || style == "graphite" || style == "obsidian" {
		bg = "#101217" // Graphite dark
	}
	var t *tenantHandle
	if r != nil {
		if u, _, ok := s.authenticateSession(r); ok && u.ID != "" {
			if th, err := s.tenantByUser(r.Context(), u); err == nil {
				t = th
			}
		}
	}
	lang := s.reqLang(r, t)
	manifest := map[string]any{
		"name":             "Today",
		"short_name":       "Today",
		"description":      i18n.Pick(lang, "今日待办与桌面墨水屏看板", "Daily tasks and e-ink desk board"),
		"start_url":        "/",
		"scope":            "/",
		"display":          "standalone",
		"background_color": bg,
		"icons": []map[string]string{
			{
				"src":     "/pwa-192.png",
				"sizes":   "192x192",
				"type":    "image/png",
				"purpose": "any",
			},
			{
				"src":     "/pwa-512.png",
				"sizes":   "512x512",
				"type":    "image/png",
				"purpose": "any",
			},
			{
				"src":     "/pwa-maskable-512.png",
				"sizes":   "512x512",
				"type":    "image/png",
				"purpose": "maskable",
			},
		},
		"shortcuts": []map[string]any{
			{
				"name":       i18n.Pick(lang, "新建事项", "New Task"),
				"short_name": i18n.Pick(lang, "新建", "New"),
				"url":        "/?new=1",
				"icons":      []map[string]string{{"src": "/pwa-192.png", "sizes": "192x192", "type": "image/png"}},
			},
			{
				"name":       i18n.Pick(lang, "收集箱", "Inbox"),
				"short_name": i18n.Pick(lang, "收集箱", "Inbox"),
				"url":        "/inbox",
				"icons":      []map[string]string{{"src": "/pwa-192.png", "sizes": "192x192", "type": "image/png"}},
			},
			{
				"name":       i18n.Pick(lang, "习惯打卡", "Habits"),
				"short_name": i18n.Pick(lang, "打卡", "Habits"),
				"url":        "/habits",
				"icons":      []map[string]string{{"src": "/pwa-192.png", "sizes": "192x192", "type": "image/png"}},
			},
			{
				"name":       i18n.Pick(lang, "日历", "Calendar"),
				"short_name": i18n.Pick(lang, "日历", "Calendar"),
				"url":        "/calendar",
				"icons":      []map[string]string{{"src": "/pwa-192.png", "sizes": "192x192", "type": "image/png"}},
			},
		},
		"share_target": map[string]any{
			"action": "/",
			"method": "GET",
			"params": map[string]string{
				"title": "share_title",
				"text":  "share_text",
				"url":   "share_url",
			},
		},
	}
	w.Header().Set("Content-Type", "application/manifest+json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache, no-store, must-revalidate")
	w.Header().Set("Vary", "Cookie, Accept-Language")
	_ = json.NewEncoder(w).Encode(manifest)
}

// handleSWScript serves service worker scripts without requiring a session cookie
// and strictly disables caching so updates roll out immediately.
func (s *Server) handleSWScript(w http.ResponseWriter, r *http.Request) {
	name := r.URL.Path[1:]
	body, ctype, ok := webapp.IconFromDir(s.cfg.WebDist, name, s.cfg.Dev)
	if !ok {
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		w.WriteHeader(http.StatusNotFound)
		_, _ = w.Write([]byte("not found\n"))
		return
	}
	if ctype == "" {
		ctype = "text/javascript; charset=utf-8"
	}
	w.Header().Set("Content-Type", ctype)
	w.Header().Set("Cache-Control", "no-cache, no-store, must-revalidate")
	_, _ = w.Write(body)
}

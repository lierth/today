package server

import (
	"net/http"
	"regexp"

	"today/internal/server/webapp"
)

var splashNamePattern = regexp.MustCompile(`^(light|dark)-[0-9]{3,4}x[0-9]{3,4}\.png$`)

// loginIcons are the images the inline login page names in its <head>. They
// are served without a session: a browser asks for the favicon before anyone
// has typed the password, and a 302 to /login is not an image.
var loginIcons = []string{
	"favicon.ico",
	"favicon.svg",
	"favicon-light.png",
	"favicon-dark.png",
	"apple-touch-icon.png",
}

// pwaIcons are referenced by /manifest.webmanifest and served without a session
// when present in the built web bundle (not required in the placeholder dist/).
var pwaIcons = []string{
	"pwa-192.png",
	"pwa-512.png",
	"pwa-maskable-512.png",
}

// handleIcon answers one of loginIcons from the same bundle the app serves, so
// the tab icon and the touch icon stay the files resources/gen draws.
func (s *Server) handleIcon(w http.ResponseWriter, r *http.Request) {
	name := r.URL.Path[1:]
	body, ctype, ok := webapp.IconFromDir(s.cfg.WebDist, name, s.cfg.Dev)
	if !ok {
		webapp.WriteMissingAsset(w)
		return
	}
	w.Header().Set("Content-Type", ctype)
	// The name carries no content hash, so revalidate: the files are a few
	// hundred bytes and the browser asks once per visit.
	w.Header().Set("Cache-Control", "public, max-age=3600")
	_, _ = w.Write(body)
}

// handleSplash serves iOS PWA launch images without a session cookie so Safari
// can fetch them while adding the web app to the Home Screen.
func (s *Server) handleSplash(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	if !splashNamePattern.MatchString(name) {
		webapp.WriteMissingAsset(w)
		return
	}
	body, _, ok := webapp.SplashFromDir(s.cfg.WebDist, name, s.cfg.Dev)
	if !ok {
		webapp.WriteMissingAsset(w)
		return
	}
	w.Header().Set("Content-Type", "image/png")
	w.Header().Set("Cache-Control", "public, max-age=86400")
	_, _ = w.Write(body)
}

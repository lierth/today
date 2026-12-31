package server

import (
	"net"
	"net/http"
	"net/url"
	"strings"
)

// remoteHost is RemoteAddr without the port.
func remoteHost(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

func remoteIsLoopback(r *http.Request) bool {
	ip := net.ParseIP(remoteHost(r))
	return ip != nil && ip.IsLoopback()
}

// isLocalRequest is the only place allowed to answer "may I trust this as the
// person at this Mac". A loopback peer with any forwarding header is rejected:
// a local reverse proxy adds those headers, and a proxied visitor is not the
// machine's own browser.
func isLocalRequest(r *http.Request) bool {
	if !remoteIsLoopback(r) {
		return false
	}
	if r.Header.Get("X-Forwarded-For") != "" {
		return false
	}
	if r.Header.Get("X-Forwarded-Host") != "" {
		return false
	}
	if r.Header.Get("Forwarded") != "" {
		return false
	}
	return true
}

// clientIP is the peer address the login limiter counts against. Direct
// X-Forwarded-For headers are ignored so a client cannot rotate fake addresses
// to bypass rate limiting.
func clientIP(r *http.Request) string {
	return remoteHost(r)
}

// checkWriteOrigin is the CSRF guard for every state-changing request.
//
// SameSite=Lax is not enough here. A page on another port of 127.0.0.1 (or on
// the LAN address) is the same site, so the browser sends our cookie with a
// cross-origin POST. Two independent signals are accepted:
//
//   - Sec-Fetch-Site: same-origin (modern browsers, not scriptable).
//   - Origin: exactly this request's scheme and host (or configured TODAY_ORIGIN).
//
// A request with neither header is either a very old browser or a script
// (curl, the tray's own client). It must carry X-Today-Client:1, which no
// browser adds on its own for a cross-site form post; the page's fetch
// wrapper and the host's API client set it.
func checkWriteOrigin(r *http.Request) bool {
	return checkWriteOriginWithAllowed(r, "")
}

func checkWriteOriginWithAllowed(r *http.Request, allowedOrigin string) bool {
	if r.Method == http.MethodGet || r.Method == http.MethodHead ||
		r.Method == http.MethodOptions {
		return true
	}
	// The device protocol is not a browser and carries no cookie: its POSTs
	// are authenticated by the board's own token, so a cross-site form post
	// cannot do anything with them.
	if strings.HasPrefix(r.URL.Path, "/v1/") || strings.HasPrefix(r.URL.Path, "/api/v1/") {
		return true
	}
	// Personal capture endpoint is authenticated strictly by bearer/header token.
	if r.Method == http.MethodPost && r.URL.Path == "/api/v2/capture" {
		return true
	}
	if site := r.Header.Get("Sec-Fetch-Site"); site != "" {
		return site == "same-origin" || site == "none"
	}
	if origin := r.Header.Get("Origin"); origin != "" {
		u, err := url.Parse(origin)
		if err != nil || u.Host == "" {
			return false
		}
		if sameHostPort(u.Host, r.Host) {
			return true
		}
		// Reverse-proxied deployments (Docker/Caddy/Nginx) configure TODAY_ORIGIN.
		if allowedOrigin != "" {
			if a, err := url.Parse(allowedOrigin); err == nil && a.Host != "" &&
				strings.EqualFold(u.Scheme, a.Scheme) && sameHostPort(u.Host, a.Host) {
				return true
			}
		}
		return false
	}
	return r.Header.Get("X-Today-Client") == "1"
}

// sameHostPort compares two Host values, treating a missing port as the
// default for the scheme-less form (scheme default ports differ, so an
// explicit :443 against a bare host is left unequal on purpose: the browser
// sends the scheme default it is actually on).
func sameHostPort(a, b string) bool {
	return strings.EqualFold(strings.TrimSuffix(a, "."), strings.TrimSuffix(b, "."))
}

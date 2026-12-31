package server

import (
	"crypto/tls"
	"fmt"
	"net/http"
	"testing"
	"time"
)

// The limiter counts per peer IP so clients cannot rotate forged forwarding
// headers to bypass rate limiting.
func TestClientIPIgnoresForgedForwardingHeaders(t *testing.T) {
	cases := []struct {
		name    string
		remote  string
		headers map[string]string
		want    string
	}{
		{
			name:   "direct LAN with forged XFF",
			remote: "192.168.1.40:5000",
			headers: map[string]string{
				"X-Forwarded-For": "203.0.113.7",
			},
			want: "192.168.1.40",
		},
		{
			name:   "direct LAN without XFF",
			remote: "192.168.1.40:5000",
			want:   "192.168.1.40",
		},
		{
			name:   "XFF on loopback is ignored",
			remote: "127.0.0.1:5000",
			headers: map[string]string{
				"X-Forwarded-For": "203.0.113.7",
			},
			want: "127.0.0.1",
		},
		{
			name:   "ipv6 loopback",
			remote: "[::1]:5000",
			want:   "::1",
		},
	}
	for _, c := range cases {
		req, err := http.NewRequest(http.MethodPost, "/login", nil)
		if err != nil {
			t.Fatal(err)
		}
		req.RemoteAddr = c.remote
		for k, v := range c.headers {
			req.Header.Set(k, v)
		}
		if got := clientIP(req); got != c.want {
			t.Errorf("%s: got %q, want %q", c.name, got, c.want)
		}
	}
}

// A LAN client cannot escape its bucket by rotating a forged header.
func TestLimiterIgnoresForgedXFFFromLAN(t *testing.T) {
	l := newLoginLimiter()
	now := time.Now()
	for i := range 5 {
		req, _ := http.NewRequest(http.MethodPost, "/login", nil)
		req.RemoteAddr = "192.168.1.40:5000"
		req.Header.Set("X-Forwarded-For", fmt.Sprintf("203.0.113.%d", i+1))
		ip := clientIP(req)
		if ip != "192.168.1.40" {
			t.Fatalf("forged XFF leaked into the bucket key: %q", ip)
		}
		l.fail(ip, now)
	}
	if l.allow("192.168.1.40", now) {
		t.Fatal("rotating XFF must not reset the limit")
	}
}

// Reverse-proxy HTTPS headers and https Origin mark the cookie Secure when not
// running in dev mode; plain LAN HTTP stays non-Secure so local access works.
func TestSecureCookieReverseProxyAndTLS(t *testing.T) {
	s := &Server{}
	plainReq, _ := http.NewRequest(http.MethodGet, "/", nil)
	plainReq.RemoteAddr = "192.168.1.40:5000"
	if s.secureCookie(plainReq) {
		t.Fatal("plain HTTP LAN request must not get a Secure cookie")
	}

	protoReq, _ := http.NewRequest(http.MethodGet, "/", nil)
	protoReq.RemoteAddr = "192.168.1.40:5000"
	protoReq.Header.Set("X-Forwarded-Proto", "https, http")
	if !s.secureCookie(protoReq) {
		t.Fatal("X-Forwarded-Proto: https must mark the cookie Secure in non-dev mode")
	}

	devServer := &Server{cfg: Config{Dev: true, Origin: "https://today.example.com"}}
	if devServer.secureCookie(protoReq) {
		t.Fatal("dev mode must never force Secure cookie")
	}

	originServer := &Server{cfg: Config{Origin: "https://today.example.com"}}
	if !originServer.secureCookie(plainReq) {
		t.Fatal("https Origin must mark the cookie Secure in non-dev mode")
	}

	tlsReq, _ := http.NewRequest(http.MethodGet, "/", nil)
	tlsReq.RemoteAddr = "192.168.1.40:5000"
	tlsReq.TLS = &tlsConnState
	if !s.secureCookie(tlsReq) {
		t.Fatal("real TLS should still mark the cookie Secure")
	}
}

var tlsConnState = tls.ConnectionState{}

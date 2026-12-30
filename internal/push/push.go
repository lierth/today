// Package push implements Web Push (RFC 8292 VAPID ES256 and RFC 8291
// aes128gcm content encryption) using only the Go standard library.
package push

import (
	"bytes"
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/ecdh"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/hkdf"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

const (
	// RecordSize is the RFC 8188 record size used for single-record payloads.
	RecordSize = 4096
	// MaxPayloadBytes is the largest plaintext payload fitting in one 4096-byte
	// record (1-byte delimiter + 16-byte GCM authentication tag).
	MaxPayloadBytes = RecordSize - 1 - 16
	headerLen       = 16 + 4 + 1 + 65 // salt + rs + idlen + as_pub (86 bytes)
	defaultTTL      = 24 * 60 * 60
)

// ErrSubscriptionGone indicates the push service returned 404 or 410 and the
// subscription should be disabled.
var ErrSubscriptionGone = errors.New("push: subscription gone")

// KeyPair holds a P-256 VAPID key pair encoded as base64url (no padding).
type KeyPair struct {
	PublicKey  string
	PrivateKey string
}

// GenerateVAPIDKeys creates a fresh P-256 VAPID key pair.
func GenerateVAPIDKeys() (KeyPair, error) {
	priv, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return KeyPair{}, fmt.Errorf("push: generate key: %w", err)
	}
	ecdhPriv, err := priv.ECDH()
	if err != nil {
		return KeyPair{}, fmt.Errorf("push: ecdh key: %w", err)
	}
	return KeyPair{
		PublicKey:  base64.RawURLEncoding.EncodeToString(ecdhPriv.PublicKey().Bytes()),
		PrivateKey: base64.RawURLEncoding.EncodeToString(ecdhPriv.Bytes()),
	}, nil
}

// ParseKeyPair validates and decodes a stored VAPID key pair.
func ParseKeyPair(kp KeyPair) (*ecdsa.PrivateKey, []byte, error) {
	privBytes, err := decodeB64URL(kp.PrivateKey)
	if err != nil || len(privBytes) != 32 {
		return nil, nil, errors.New("push: invalid vapid private key")
	}
	pubBytes, err := decodeB64URL(kp.PublicKey)
	if err != nil || len(pubBytes) != 65 || pubBytes[0] != 0x04 {
		return nil, nil, errors.New("push: invalid vapid public key")
	}
	ecdhPriv, err := ecdh.P256().NewPrivateKey(privBytes)
	if err != nil {
		return nil, nil, fmt.Errorf("push: parse vapid private key: %w", err)
	}
	if !bytes.Equal(ecdhPriv.PublicKey().Bytes(), pubBytes) {
		return nil, nil, errors.New("push: vapid key pair mismatch")
	}
	ecdsaPriv, err := ecdsa.ParseRawPrivateKey(elliptic.P256(), privBytes)
	if err != nil {
		return nil, nil, fmt.Errorf("push: parse ecdsa private key: %w", err)
	}
	return ecdsaPriv, pubBytes, nil
}

// Subscription carries the browser's push endpoint and ECDH/auth secrets.
type Subscription struct {
	Endpoint string
	P256DH   string
	Auth     string
}

// Notification is the JSON payload expected by push-sw.js.
type Notification struct {
	Title string `json:"title"`
	Body  string `json:"body"`
	Tag   string `json:"tag,omitempty"`
	URL   string `json:"url,omitempty"`
	Badge *int   `json:"badge,omitempty"`
}

// NotificationTag builds a deterministic "<scope>-<hash8>" tag from a
// scope and target path or item identifier. URL-like targets have ephemeral
// signature/tracking query parameters stripped before hashing so retries of
// the same resource fold without colliding across distinct items.
func NotificationTag(scope, target string) string {
	s := sanitizeScope(scope)
	norm := normalizeTagTarget(target)
	sum := sha256.Sum256([]byte(norm))
	return fmt.Sprintf("%s-%x", s, sum[:4])
}

func sanitizeScope(scope string) string {
	scope = strings.ToLower(strings.TrimSpace(scope))
	var b strings.Builder
	for i := 0; i < len(scope); i++ {
		c := scope[i]
		if (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '_' || c == '-' {
			b.WriteByte(c)
		}
	}
	if b.Len() == 0 {
		return "reminder"
	}
	return b.String()
}

func normalizeTagTarget(raw string) string {
	t := strings.TrimSpace(raw)
	if !strings.HasPrefix(t, "/") && !strings.Contains(t, "://") {
		return t
	}
	u, err := url.Parse(t)
	if err != nil {
		return t
	}
	q := u.Query()
	for k := range q {
		lk := strings.ToLower(k)
		switch lk {
		case "sig", "signature", "token", "auth", "hmac", "exp", "expires", "ts", "timestamp":
			q.Del(k)
		default:
			if strings.HasPrefix(lk, "x-amz-") || strings.HasPrefix(lk, "utm_") {
				q.Del(k)
			}
		}
	}
	var b strings.Builder
	b.WriteString(u.Path)
	if encoded := q.Encode(); encoded != "" {
		b.WriteByte('?')
		b.WriteString(encoded)
	}
	if u.Fragment != "" {
		b.WriteByte('#')
		b.WriteString(u.Fragment)
	}
	return b.String()
}

// CleanBody trims notification preview noise by removing blank lines and
// standalone unclickable http(s) URL lines, and stripping the first content
// line when it duplicates title.
func CleanBody(title, body string) string {
	if body == "" {
		return ""
	}
	trimmedTitle := strings.TrimSpace(title)
	normalized := strings.ReplaceAll(strings.ReplaceAll(body, "\r\n", "\n"), "\r", "\n")
	rawLines := strings.Split(normalized, "\n")
	lines := make([]string, 0, len(rawLines))
	for _, raw := range rawLines {
		line := strings.TrimSpace(raw)
		if line == "" || isStandaloneURL(line) {
			continue
		}
		lines = append(lines, line)
	}
	if len(lines) > 0 && trimmedTitle != "" && lines[0] == trimmedTitle {
		lines = lines[1:]
	}
	return strings.Join(lines, "\n")
}

func isStandaloneURL(line string) bool {
	lower := strings.ToLower(line)
	if !strings.HasPrefix(lower, "http://") && !strings.HasPrefix(lower, "https://") {
		return false
	}
	return !strings.ContainsAny(line, " \t\r\n")
}

// SafeURL ensures a notification click URL is a clean same-origin path
// (starting with a single "/"), falling back to "/" otherwise so push-sw.js
// never discards or rewrites an unsafe target.
func SafeURL(raw string) string {
	t := strings.TrimSpace(raw)
	if t == "" || !strings.HasPrefix(t, "/") || strings.HasPrefix(t, "//") {
		return "/"
	}
	if strings.ContainsRune(t, '\\') {
		return "/"
	}
	for _, r := range t {
		if r <= 0x1f || r == 0x7f {
			return "/"
		}
	}
	u, err := url.Parse(t)
	if err != nil || u.Scheme != "" || u.Host != "" || !strings.HasPrefix(u.Path, "/") {
		return "/"
	}
	var b strings.Builder
	b.WriteString(u.Path)
	if u.RawQuery != "" {
		b.WriteByte('?')
		b.WriteString(u.RawQuery)
	}
	if u.Fragment != "" {
		b.WriteByte('#')
		b.WriteString(u.Fragment)
	}
	return b.String()
}

// Sender dispatches encrypted Web Push messages.
type Sender struct {
	Keys      KeyPair
	Subject   string // mailto:... or https://...
	HTTP      *http.Client
	Now       func() time.Time
	AllowHTTP bool // test-only: allow http:// endpoints (e.g. httptest.Server)
}

// Send encrypts and POSTs a single notification to sub.
func (s *Sender) Send(ctx context.Context, sub Subscription, payload []byte) error {
	endpoint, err := validateEndpoint(sub.Endpoint, s.AllowHTTP)
	if err != nil {
		return err
	}
	priv, pubBytes, err := ParseKeyPair(s.Keys)
	if err != nil {
		return err
	}
	uaPub, auth, err := decodeSubscriptionKeys(sub.P256DH, sub.Auth)
	if err != nil {
		return err
	}
	body, err := Encrypt(uaPub, auth, payload)
	if err != nil {
		return err
	}
	now := time.Now()
	if s.Now != nil {
		now = s.Now()
	}
	aud := endpoint.Scheme + "://" + endpoint.Host
	jwt, err := SignVAPIDJWT(priv, aud, s.Subject, now.Add(12*time.Hour))
	if err != nil {
		return err
	}
	pubB64 := base64.RawURLEncoding.EncodeToString(pubBytes)

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint.String(), bytes.NewReader(body))
	if err != nil {
		return fmt.Errorf("push: build request: %w", err)
	}
	req.Header.Set("Content-Type", "application/octet-stream")
	req.Header.Set("Content-Encoding", "aes128gcm")
	req.Header.Set("TTL", fmt.Sprintf("%d", defaultTTL))
	req.Header.Set("Authorization", "vapid t="+jwt+", k="+pubB64)

	client := s.HTTP
	if client == nil {
		client = &http.Client{Timeout: 10 * time.Second}
	}
	resp, err := client.Do(req)
	if err != nil {
		return fmt.Errorf("push: send: %w", err)
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))

	switch {
	case resp.StatusCode >= 200 && resp.StatusCode < 300:
		return nil
	case resp.StatusCode == http.StatusNotFound || resp.StatusCode == http.StatusGone:
		return fmt.Errorf("%w: status %d", ErrSubscriptionGone, resp.StatusCode)
	default:
		return fmt.Errorf("push: remote status %d", resp.StatusCode)
	}
}

// SendJSON normalizes, marshals, and sends n.
func (s *Sender) SendJSON(ctx context.Context, sub Subscription, n Notification) error {
	n.Body = CleanBody(n.Title, n.Body)
	n.URL = SafeURL(n.URL)
	if strings.TrimSpace(n.Tag) == "" {
		n.Tag = NotificationTag("reminder", n.URL)
	}
	payload, err := json.Marshal(n)
	if err != nil {
		return fmt.Errorf("push: encode payload: %w", err)
	}
	return s.Send(ctx, sub, payload)
}

// SignVAPIDJWT creates an ES256 JWT per RFC 8292 with raw r||s signature bytes.
func SignVAPIDJWT(priv *ecdsa.PrivateKey, aud, sub string, exp time.Time) (string, error) {
	if aud == "" {
		return "", errors.New("push: empty jwt audience")
	}
	if sub == "" {
		sub = "mailto:admin@localhost"
	}
	headerJSON := []byte(`{"typ":"JWT","alg":"ES256"}`)
	claimsJSON, err := json.Marshal(struct {
		Aud string `json:"aud"`
		Exp int64  `json:"exp"`
		Sub string `json:"sub"`
	}{
		Aud: aud,
		Exp: exp.Unix(),
		Sub: sub,
	})
	if err != nil {
		return "", err
	}
	unsigned := base64.RawURLEncoding.EncodeToString(headerJSON) + "." + base64.RawURLEncoding.EncodeToString(claimsJSON)
	hash := sha256.Sum256([]byte(unsigned))
	r, s, err := ecdsa.Sign(rand.Reader, priv, hash[:])
	if err != nil {
		return "", fmt.Errorf("push: sign jwt: %w", err)
	}
	sig := make([]byte, 64)
	r.FillBytes(sig[:32])
	s.FillBytes(sig[32:])
	return unsigned + "." + base64.RawURLEncoding.EncodeToString(sig), nil
}

// Encrypt encodes payload using RFC 8291 (aes128gcm content coding, RFC 8188).
func Encrypt(uaPubBytes, authSecret, payload []byte) ([]byte, error) {
	asPriv, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		return nil, fmt.Errorf("push: generate ephemeral key: %w", err)
	}
	salt := make([]byte, 16)
	if _, err := rand.Read(salt); err != nil {
		return nil, fmt.Errorf("push: generate salt: %w", err)
	}
	return encryptWithParams(uaPubBytes, authSecret, payload, asPriv, salt)
}

func encryptWithParams(uaPubBytes, authSecret, payload []byte, asPriv *ecdh.PrivateKey, salt []byte) ([]byte, error) {
	if len(payload) > MaxPayloadBytes {
		return nil, fmt.Errorf("push: payload too large (%d > %d)", len(payload), MaxPayloadBytes)
	}
	if len(salt) != 16 {
		return nil, errors.New("push: salt must be 16 bytes")
	}
	if len(authSecret) < 16 {
		return nil, errors.New("push: auth secret too short")
	}
	uaPub, err := ecdh.P256().NewPublicKey(uaPubBytes)
	if err != nil {
		return nil, fmt.Errorf("push: invalid subscriber public key: %w", err)
	}
	asPubBytes := asPriv.PublicKey().Bytes()

	cek, nonce, err := deriveKeyAndNonce(asPriv, uaPub, uaPubBytes, asPubBytes, authSecret, salt)
	if err != nil {
		return nil, err
	}

	block, err := aes.NewCipher(cek)
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	// RFC 8188 final record delimiter is 0x02 with no trailing zero padding.
	plaintext := make([]byte, len(payload)+1)
	copy(plaintext, payload)
	plaintext[len(payload)] = 0x02

	ciphertext := gcm.Seal(nil, nonce, plaintext, nil)

	out := make([]byte, headerLen+len(ciphertext))
	copy(out[0:16], salt)
	binary.BigEndian.PutUint32(out[16:20], RecordSize)
	out[20] = byte(len(asPubBytes))
	copy(out[21:headerLen], asPubBytes)
	copy(out[headerLen:], ciphertext)
	return out, nil
}

func deriveKeyAndNonce(senderPriv *ecdh.PrivateKey, peerPub *ecdh.PublicKey, uaPubBytes, asPubBytes, authSecret, salt []byte) (cek, nonce []byte, err error) {
	shared, err := senderPriv.ECDH(peerPub)
	if err != nil {
		return nil, nil, fmt.Errorf("push: ecdh: %w", err)
	}
	keyInfo := make([]byte, 0, len("WebPush: info\x00")+len(uaPubBytes)+len(asPubBytes))
	keyInfo = append(keyInfo, "WebPush: info\x00"...)
	keyInfo = append(keyInfo, uaPubBytes...)
	keyInfo = append(keyInfo, asPubBytes...)

	ikm, err := hkdf.Key(sha256.New, shared, authSecret, string(keyInfo), 32)
	if err != nil {
		return nil, nil, fmt.Errorf("push: hkdf ikm: %w", err)
	}
	cek, err = hkdf.Key(sha256.New, ikm, salt, "Content-Encoding: aes128gcm\x00", 16)
	if err != nil {
		return nil, nil, fmt.Errorf("push: hkdf cek: %w", err)
	}
	nonce, err = hkdf.Key(sha256.New, ikm, salt, "Content-Encoding: nonce\x00", 12)
	if err != nil {
		return nil, nil, fmt.Errorf("push: hkdf nonce: %w", err)
	}
	return cek, nonce, nil
}

// ValidateSubscription checks that endpoint/keys are well-formed before saving.
func ValidateSubscription(endpoint, p256dh, auth string, allowHTTP bool) error {
	if _, err := validateEndpoint(endpoint, allowHTTP); err != nil {
		return err
	}
	if _, _, err := decodeSubscriptionKeys(p256dh, auth); err != nil {
		return err
	}
	return nil
}

func validateEndpoint(raw string, allowHTTP bool) (*url.URL, error) {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || u.Host == "" {
		return nil, errors.New("推送地址格式无效")
	}
	if u.Scheme != "https" && !(allowHTTP && u.Scheme == "http") {
		return nil, errors.New("推送地址必须是 https")
	}
	return u, nil
}

func decodeSubscriptionKeys(p256dh, auth string) (uaPub, authSecret []byte, err error) {
	uaPub, err = decodeB64URL(p256dh)
	if err != nil || len(uaPub) != 65 || uaPub[0] != 0x04 {
		return nil, nil, errors.New("推送公钥格式无效")
	}
	if _, err := ecdh.P256().NewPublicKey(uaPub); err != nil {
		return nil, nil, errors.New("推送公钥无效")
	}
	authSecret, err = decodeB64URL(auth)
	if err != nil || len(authSecret) < 16 {
		return nil, nil, errors.New("推送密钥格式无效")
	}
	return uaPub, authSecret, nil
}

// decodeB64URL accepts both unpadded and standard-padded base64url strings
// because browsers occasionally include trailing '='.
func decodeB64URL(s string) ([]byte, error) {
	s = strings.TrimSpace(s)
	s = strings.TrimRight(s, "=")
	return base64.RawURLEncoding.DecodeString(s)
}

// SubjectFromOrigin picks a valid RFC 8292 VAPID subject claim.
func SubjectFromOrigin(origin string) string {
	origin = strings.TrimSpace(origin)
	if u, err := url.Parse(origin); err == nil && (u.Scheme == "https" || u.Scheme == "mailto") && (u.Host != "" || u.Opaque != "") {
		return origin
	}
	return "mailto:admin@localhost"
}

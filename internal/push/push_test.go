package push

import (
	"bytes"
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/ecdh"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"io"
	"math/big"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func decryptAES128GCM(uaPriv *ecdh.PrivateKey, authSecret, body []byte) ([]byte, error) {
	if len(body) < headerLen+17 {
		return nil, errors.New("body too short")
	}
	salt := body[0:16]
	rs := binary.BigEndian.Uint32(body[16:20])
	if rs != RecordSize {
		return nil, errors.New("unexpected record size")
	}
	idLen := int(body[20])
	if idLen != 65 {
		return nil, errors.New("unexpected key id len")
	}
	asPubBytes := body[21:headerLen]
	asPub, err := ecdh.P256().NewPublicKey(asPubBytes)
	if err != nil {
		return nil, err
	}
	cek, nonce, err := deriveKeyAndNonce(uaPriv, asPub, uaPriv.PublicKey().Bytes(), asPubBytes, authSecret, salt)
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
	plain, err := gcm.Open(nil, nonce, body[headerLen:], nil)
	if err != nil {
		return nil, err
	}
	if len(plain) == 0 || plain[len(plain)-1] != 0x02 {
		return nil, errors.New("missing 0x02 record delimiter")
	}
	return plain[:len(plain)-1], nil
}

func TestVAPIDGenerateParseAndJWTSign(t *testing.T) {
	kp, err := GenerateVAPIDKeys()
	if err != nil {
		t.Fatal(err)
	}
	priv, pubBytes, err := ParseKeyPair(kp)
	if err != nil {
		t.Fatal(err)
	}
	if len(pubBytes) != 65 || pubBytes[0] != 0x04 {
		t.Fatalf("unexpected pub len %d", len(pubBytes))
	}

	// Mismatched pair must be rejected.
	other, err := GenerateVAPIDKeys()
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := ParseKeyPair(KeyPair{PublicKey: kp.PublicKey, PrivateKey: other.PrivateKey}); err == nil {
		t.Fatal("expected mismatch error")
	}

	// Sign and verify JWT using raw IEEE P1363 signature (r||s).
	exp := time.Unix(1800000000, 0)
	jwt, err := SignVAPIDJWT(priv, "https://push.example.com", "https://today.example.com", exp)
	if err != nil {
		t.Fatal(err)
	}
	parts := strings.Split(jwt, ".")
	if len(parts) != 3 {
		t.Fatalf("jwt parts = %d", len(parts))
	}
	sig, err := base64.RawURLEncoding.DecodeString(parts[2])
	if err != nil || len(sig) != 64 {
		t.Fatalf("sig len = %d err = %v", len(sig), err)
	}
	r := new(big.Int).SetBytes(sig[:32])
	s := new(big.Int).SetBytes(sig[32:])
	hash := sha256.Sum256([]byte(parts[0] + "." + parts[1]))
	if !ecdsa.Verify(&priv.PublicKey, hash[:], r, s) {
		t.Fatal("JWT ES256 signature failed verification")
	}
	claimsBytes, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		t.Fatal(err)
	}
	var claims struct {
		Aud string `json:"aud"`
		Exp int64  `json:"exp"`
		Sub string `json:"sub"`
	}
	if err := json.Unmarshal(claimsBytes, &claims); err != nil {
		t.Fatal(err)
	}
	if claims.Aud != "https://push.example.com" || claims.Sub != "https://today.example.com" || claims.Exp != exp.Unix() {
		t.Fatalf("unexpected claims: %+v", claims)
	}
	_ = elliptic.P256()
}

func TestEncryptDecryptRoundTrip(t *testing.T) {
	uaPriv, err := ecdh.P256().GenerateKey(bytes.NewReader(bytes.Repeat([]byte{0x42}, 64)))
	if err != nil {
		t.Fatal(err)
	}
	auth := bytes.Repeat([]byte{0xAB}, 16)
	want := []byte(`{"title":"站会","body":"10:00 开始","tag":"reminder-1"}`)

	body, err := Encrypt(uaPriv.PublicKey().Bytes(), auth, want)
	if err != nil {
		t.Fatal(err)
	}
	got, err := decryptAES128GCM(uaPriv, auth, body)
	if err != nil {
		t.Fatalf("decrypt: %v", err)
	}
	if !bytes.Equal(got, want) {
		t.Fatalf("got %q, want %q", got, want)
	}
}

// TestRFC8291AppendixA verifies exact byte-for-byte compliance with RFC 8291 Appendix A.
func TestRFC8291AppendixA(t *testing.T) {
	mustB64 := func(s string) []byte {
		b, err := base64.RawURLEncoding.DecodeString(s)
		if err != nil {
			t.Fatal(err)
		}
		return b
	}
	uaPub := mustB64("BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4")
	auth := mustB64("BTBZMqHH6r4Tts7J_aSIgg")
	asPrivBytes := mustB64("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw")
	salt := mustB64("DGv6ra1nlYgDCS1FRnbzlw")
	plaintext := []byte("When I grow up, I want to be a watermelon")
	want := mustB64("DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN")

	asPriv, err := ecdh.P256().NewPrivateKey(asPrivBytes)
	if err != nil {
		t.Fatal(err)
	}
	got, err := encryptWithParams(uaPub, auth, plaintext, asPriv, salt)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(got, want) {
		t.Fatalf("RFC 8291 vector mismatch:\n got: %x\nwant: %x", got, want)
	}
}

func TestEncryptRejectsOversizePayload(t *testing.T) {
	uaPriv, err := ecdh.P256().GenerateKey(bytes.NewReader(bytes.Repeat([]byte{0x11}, 64)))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := Encrypt(uaPriv.PublicKey().Bytes(), bytes.Repeat([]byte{1}, 16), make([]byte, MaxPayloadBytes+1)); err == nil {
		t.Fatal("expected oversize payload error")
	}
}

func TestSenderHTTPAndGoneStatus(t *testing.T) {
	kp, err := GenerateVAPIDKeys()
	if err != nil {
		t.Fatal(err)
	}
	uaPriv, err := ecdh.P256().GenerateKey(bytes.NewReader(bytes.Repeat([]byte{0x77}, 64)))
	if err != nil {
		t.Fatal(err)
	}
	auth := bytes.Repeat([]byte{0x33}, 16)
	sub := Subscription{
		P256DH: base64.RawURLEncoding.EncodeToString(uaPriv.PublicKey().Bytes()),
		Auth:   base64.RawURLEncoding.EncodeToString(auth),
	}

	var statusCode = http.StatusCreated
	var gotEncoding, gotAuth string
	var gotBody []byte
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotEncoding = r.Header.Get("Content-Encoding")
		gotAuth = r.Header.Get("Authorization")
		gotBody, _ = io.ReadAll(r.Body)
		w.WriteHeader(statusCode)
	}))
	defer ts.Close()
	sub.Endpoint = ts.URL + "/push/abc"

	// Non-HTTPS endpoint must be rejected when AllowHTTP is false.
	strict := &Sender{Keys: kp, Subject: "https://today.example.com", HTTP: ts.Client()}
	if err := strict.SendJSON(context.Background(), sub, Notification{Title: "Hi"}); err == nil {
		t.Fatal("expected https requirement error")
	}

	sender := &Sender{Keys: kp, Subject: "https://today.example.com", HTTP: ts.Client(), AllowHTTP: true}
	if err := sender.SendJSON(context.Background(), sub, Notification{Title: "提醒", Body: "测试", Tag: "t1"}); err != nil {
		t.Fatalf("SendJSON: %v", err)
	}
	if gotEncoding != "aes128gcm" {
		t.Fatalf("Content-Encoding = %q", gotEncoding)
	}
	if !strings.HasPrefix(gotAuth, "vapid t=") || !strings.Contains(gotAuth, ", k="+kp.PublicKey) {
		t.Fatalf("Authorization = %q", gotAuth)
	}
	plain, err := decryptAES128GCM(uaPriv, auth, gotBody)
	if err != nil {
		t.Fatalf("decrypt sent payload: %v", err)
	}
	var note Notification
	if err := json.Unmarshal(plain, &note); err != nil {
		t.Fatal(err)
	}
	if note.Title != "提醒" || note.Tag != "t1" {
		t.Fatalf("decoded note = %+v", note)
	}

	for _, code := range []int{http.StatusNotFound, http.StatusGone} {
		statusCode = code
		err := sender.SendJSON(context.Background(), sub, Notification{Title: "x"})
		if !errors.Is(err, ErrSubscriptionGone) {
			t.Fatalf("status %d: err = %v, want ErrSubscriptionGone", code, err)
		}
	}
}

func TestNotificationTag(t *testing.T) {
	tagA := NotificationTag("reminder", "item-1")
	tagA2 := NotificationTag("reminder", "item-1")
	tagB := NotificationTag("reminder", "item-2")
	if tagA != tagA2 {
		t.Fatalf("same item produced different tags: %q vs %q", tagA, tagA2)
	}
	if tagA == tagB {
		t.Fatalf("distinct items shared tag %q", tagA)
	}
	if !strings.HasPrefix(tagA, "reminder-") || len(tagA) != len("reminder-")+8 {
		t.Fatalf("unexpected tag format: %q", tagA)
	}

	// Signature and tracking query params must not change the tag.
	u1 := NotificationTag("reminder", "/?item=abc&sig=111&utm_source=x&exp=1")
	u2 := NotificationTag("reminder", "/?item=abc&sig=222&token=zzz&expires=9")
	u3 := NotificationTag("reminder", "/?item=xyz")
	if u1 != u2 {
		t.Fatalf("signed variants produced different tags: %q vs %q", u1, u2)
	}
	if u1 == u3 {
		t.Fatalf("distinct paths shared tag %q", u1)
	}

	// Empty scope falls back cleanly.
	if got := NotificationTag("", "abc"); !strings.HasPrefix(got, "reminder-") || len(got) != len("reminder-")+8 {
		t.Fatalf("empty scope tag = %q", got)
	}
}

func TestCleanBody(t *testing.T) {
	cases := []struct {
		name  string
		title string
		body  string
		want  string
	}{
		{
			name:  "strip duplicate first line and standalone url",
			title: "吃药",
			body:  "吃药\r\nhttps://example.com/a?b=1\r\n到点提醒：1月2日 15:04",
			want:  "到点提醒：1月2日 15:04",
		},
		{
			name:  "strip leading url then duplicate title",
			title: "吃药",
			body:  "http://example.com\n  吃药  \n记得饭后吃",
			want:  "记得饭后吃",
		},
		{
			name:  "keep inline url and non-leading title match",
			title: "吃药",
			body:  "详情见 https://example.com\n吃药",
			want:  "详情见 https://example.com\n吃药",
		},
		{
			name:  "only duplicate title becomes empty",
			title: "买牛奶",
			body:  "买牛奶",
			want:  "",
		},
	}
	for _, tc := range cases {
		if got := CleanBody(tc.title, tc.body); got != tc.want {
			t.Errorf("%s: CleanBody() = %q, want %q", tc.name, got, tc.want)
		}
	}
}

func TestSafeURL(t *testing.T) {
	cases := []struct {
		in   string
		want string
	}{
		{"/", "/"},
		{"/?item=abc-123", "/?item=abc-123"},
		{"/settings?tab=devices", "/settings?tab=devices"},
		{"/settings#devices", "/settings#devices"},
		{"", "/"},
		{"https://evil.example/phish", "/"},
		{"//evil.example/phish", "/"},
		{"javascript:alert(1)", "/"},
		{"/bad\\path", "/"},
		{"/bad\nheader", "/"},
	}
	for _, tc := range cases {
		if got := SafeURL(tc.in); got != tc.want {
			t.Errorf("SafeURL(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}
}

func TestSendJSONNormalizesNotification(t *testing.T) {
	kp, err := GenerateVAPIDKeys()
	if err != nil {
		t.Fatal(err)
	}
	uaPriv, err := ecdh.P256().GenerateKey(bytes.NewReader(bytes.Repeat([]byte{0x52}, 64)))
	if err != nil {
		t.Fatal(err)
	}
	auth := bytes.Repeat([]byte{0x22}, 16)
	var gotBody []byte
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotBody, _ = io.ReadAll(r.Body)
		w.WriteHeader(http.StatusCreated)
	}))
	defer ts.Close()

	sender := &Sender{Keys: kp, Subject: "https://today.example.com", HTTP: ts.Client(), AllowHTTP: true}
	sub := Subscription{
		Endpoint: ts.URL + "/push/norm",
		P256DH:   base64.RawURLEncoding.EncodeToString(uaPriv.PublicKey().Bytes()),
		Auth:     base64.RawURLEncoding.EncodeToString(auth),
	}
	if err := sender.SendJSON(context.Background(), sub, Notification{
		Title: "站会",
		Body:  "站会\nhttps://example.com/meet\n10:00 开始",
		URL:   "https://evil.example/redirect",
	}); err != nil {
		t.Fatal(err)
	}
	plain, err := decryptAES128GCM(uaPriv, auth, gotBody)
	if err != nil {
		t.Fatal(err)
	}
	var note Notification
	if err := json.Unmarshal(plain, &note); err != nil {
		t.Fatal(err)
	}
	if note.Body != "10:00 开始" {
		t.Fatalf("normalized body = %q, want %q", note.Body, "10:00 开始")
	}
	if note.URL != "/" {
		t.Fatalf("normalized url = %q, want /", note.URL)
	}
	if !strings.HasPrefix(note.Tag, "reminder-") || len(note.Tag) != len("reminder-")+8 {
		t.Fatalf("auto tag = %q", note.Tag)
	}
}

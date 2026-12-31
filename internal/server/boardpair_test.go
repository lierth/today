package server

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"today/internal/boardlink"
)

type boardRoundTrip func(*http.Request) (*http.Response, error)

func (f boardRoundTrip) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestBoardPairingRequiresCodeBeforeCreatingDevice(t *testing.T) {
	e := newTestEnv(t)
	ctx := context.Background()
	const id = "today-aabbccddeeff"
	const ticket = "0123456789abcdef0123456789abcdef"
	e.srv.boardScan = func(context.Context) ([]boardlink.Board, error) {
		return []boardlink.Board{{ID: id, Name: "显示屏 · ddeeff", Pairable: true, Address: "192.168.1.50", LocalIP: "192.168.1.10"}}, nil
	}
	if _, err := e.srv.DiscoverBoards(ctx); err != nil {
		t.Fatal(err)
	}
	commits := 0
	verifiedID := id
	var issuedToken string
	e.srv.boardHTTP = &http.Client{Transport: boardRoundTrip(func(r *http.Request) (*http.Response, error) {
		var body map[string]string
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Fatal(err)
		}
		if r.URL.Host != "192.168.1.50:8789" || body["id"] != id {
			t.Fatal("request reached another board")
		}
		status := http.StatusOK
		response := `{"id":"` + verifiedID + `","ticket":"` + ticket + `"}`
		switch r.URL.Path {
		case "/pair/verify":
			if body["code"] != "123456" {
				status = http.StatusForbidden
			}
		case "/pair":
			commits++
			issuedToken = body["token"]
			if body["ticket"] != ticket || !strings.HasPrefix(body["server"], "http://") {
				t.Fatal("pairing proof or server was lost")
			}
			stored, err := e.st.Device(ctx, id)
			if err != nil || stored.TokenHash != tokenHash(issuedToken) {
				t.Fatal("board was given a token the Mac cannot authorize")
			}
			response = `{"id":"` + id + `","paired":true}`
		default:
			t.Fatalf("unexpected request %s", r.URL.Path)
		}
		return &http.Response{StatusCode: status, Body: io.NopCloser(strings.NewReader(response)), Header: http.Header{}}, nil
	})}
	if _, err := e.srv.PairBoard(ctx, id, "000000", "书房"); err == nil {
		t.Fatal("wrong code accepted")
	}
	if devices, _ := e.st.Devices(ctx); len(devices) != 0 || commits != 0 {
		t.Fatal("wrong code created a phantom device")
	}
	verifiedID = "today-000000000000"
	if _, err := e.srv.PairBoard(ctx, id, "123456", "书房"); err == nil {
		t.Fatal("a cached address that now belongs to another display was accepted")
	}
	if devices, _ := e.st.Devices(ctx); len(devices) != 0 || commits != 0 {
		t.Fatal("wrong display identity wrote pairing credentials")
	}
	verifiedID = id
	paired, err := e.srv.PairBoard(ctx, id, "123456", "书房")
	if err != nil || paired.ID != id || paired.Name != "书房" {
		t.Fatalf("pair: %v, %v", paired, err)
	}
	request := httptest.NewRequest("GET", "/v1/devices/"+id+"/frame", nil)
	request.Header.Set("X-Device-Token", issuedToken)
	if _, ok := e.srv.authorizeDevice(request, id); !ok {
		t.Fatal("paired display cannot authenticate")
	}
	request.Header.Set("X-Device-Token", "another-display-token")
	if _, ok := e.srv.authorizeDevice(request, id); ok {
		t.Fatal("another display's token was accepted")
	}
	if _, err := e.srv.PairBoard(ctx, id, "123456", ""); err == nil {
		t.Fatal("a consumed discovery entry was reused")
	}
	if _, err := e.srv.DiscoverBoards(ctx); err != nil {
		t.Fatal(err)
	}
	previousToken := issuedToken
	repaired, err := e.srv.PairBoard(ctx, id, "123456", "")
	if err != nil || repaired.Name != "书房" || !repaired.CreatedAt.Equal(paired.CreatedAt) {
		t.Fatalf("same hardware should keep its name and history: %v", err)
	}
	if devices, _ := e.st.Devices(ctx); len(devices) != 1 {
		t.Fatal("one display became multiple devices")
	}
	request.Header.Set("X-Device-Token", previousToken)
	if _, ok := e.srv.authorizeDevice(request, id); ok {
		t.Fatal("re-pairing restored the previous token")
	}
}

func TestNormalizeLocalHostname(t *testing.T) {
	for _, test := range []struct {
		input string
		want  string
	}{
		{input: "MacBook-Pro", want: "macbook-pro.local"},
		{input: "MacBook-Pro.local.", want: "macbook-pro.local"},
		{input: "bad_name", want: ""},
		{input: "host.example.com", want: ""},
	} {
		if got := normalizeLocalHostname(test.input); got != test.want {
			t.Errorf("normalizeLocalHostname(%q) = %q, want %q", test.input, got, test.want)
		}
	}
}

func TestPairBoardPrefersConfiguredOrigin(t *testing.T) {
	e := newTestEnv(t)
	e.srv.cfg.Origin = "https://today.example.com/"
	ctx := context.Background()
	const id = "today-112233445566"
	const ticket = "abcdef0123456789abcdef0123456789"
	e.srv.boardScan = func(context.Context) ([]boardlink.Board, error) {
		return []boardlink.Board{{ID: id, Name: "书房", Pairable: true, Address: "192.168.1.60", LocalIP: "192.168.1.10"}}, nil
	}
	if _, err := e.srv.DiscoverBoards(ctx); err != nil {
		t.Fatal(err)
	}
	var gotServer string
	e.srv.boardHTTP = &http.Client{Transport: boardRoundTrip(func(r *http.Request) (*http.Response, error) {
		var body map[string]string
		_ = json.NewDecoder(r.Body).Decode(&body)
		switch r.URL.Path {
		case "/pair/verify":
			return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(`{"id":"` + id + `","ticket":"` + ticket + `"}`)), Header: http.Header{}}, nil
		case "/pair":
			gotServer = body["server"]
			return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(`{"id":"` + id + `","paired":true}`)), Header: http.Header{}}, nil
		default:
			t.Fatalf("unexpected %s", r.URL.Path)
			return nil, nil
		}
	})}
	if _, err := e.srv.PairBoard(ctx, id, "123456", "书房"); err != nil {
		t.Fatal(err)
	}
	if gotServer != "https://today.example.com" {
		t.Fatalf("board server = %q, want https://today.example.com", gotServer)
	}
}

func TestPublicBaseAndDevicePairRotate(t *testing.T) {
	e := newTestEnv(t)
	e.login(e.password())

	// 1) Non-loopback Host + X-Forwarded-Proto wins when Origin is empty.
	req := httptest.NewRequest(http.MethodGet, "http://today.home:8080/api/v2/devices/setup", nil)
	req.Host = "today.home:8080"
	req.Header.Set("X-Forwarded-Proto", "https, http")
	if got := e.srv.publicBase(req); got != "https://today.home:8080" {
		t.Fatalf("publicBase(forwarded) = %q", got)
	}
	// 2) Loopback Host falls back to lanBase().
	loopReq := httptest.NewRequest(http.MethodGet, "http://127.0.0.1:18680/api/v2/devices/setup", nil)
	loopReq.Host = "127.0.0.1:18680"
	if got := e.srv.publicBase(loopReq); got != e.srv.lanBase() {
		t.Fatalf("publicBase(loopback) = %q, want %q", got, e.srv.lanBase())
	}
	// 3) TODAY_ORIGIN always wins over Host.
	e.srv.cfg.Origin = "https://public.today.example/"
	if got := e.srv.publicBase(req); got != "https://public.today.example" {
		t.Fatalf("publicBase(origin) = %q", got)
	}

	// apiDeviceSetup returns publicBase(r).
	var setup map[string]any
	e.apiJSON("GET", "/api/v2/devices/setup", nil, &setup)
	if setup["server_url"] != "https://public.today.example" {
		t.Fatalf("setup server_url = %v", setup["server_url"])
	}

	// apiDevicePair without code and empty ID auto-generates board-xxxxxx.
	var autoRes struct {
		Device struct {
			ID string `json:"id"`
		} `json:"device"`
		Token     string `json:"token"`
		ServerURL string `json:"server_url"`
	}
	e.apiJSON("POST", "/api/v2/devices/pair", map[string]any{"name": "自动"}, &autoRes)
	if !strings.HasPrefix(autoRes.Device.ID, "board-") || len(autoRes.Device.ID) != len("board-")+6 {
		t.Fatalf("auto id = %q", autoRes.Device.ID)
	}
	if autoRes.ServerURL != "https://public.today.example" || autoRes.Token == "" {
		t.Fatalf("auto pair resp = %+v", autoRes)
	}

	// rotate=true atomically creates then rotates token without error.
	var first, second struct {
		Device struct {
			ID   string `json:"id"`
			Name string `json:"name"`
		} `json:"device"`
		Token     string `json:"token"`
		ServerURL string `json:"server_url"`
	}
	e.apiJSON("POST", "/api/v2/devices/pair", map[string]any{"id": " DESK-1 ", "name": "书桌", "rotate": true}, &first)
	if first.Device.ID != "desk-1" || first.ServerURL != "https://public.today.example" || first.Token == "" {
		t.Fatalf("first rotate = %+v", first)
	}
	e.apiJSON("POST", "/api/v2/devices/pair", map[string]any{"id": "desk-1", "rotate": true}, &second)
	if second.Device.Name != "书桌" || second.Token == "" || second.Token == first.Token {
		t.Fatalf("second rotate = %+v (first token %q)", second, first.Token)
	}
	// Old token rejected, new token accepted.
	oldReq := httptest.NewRequest(http.MethodGet, "/v1/devices/desk-1/frame", nil)
	oldReq.Header.Set("X-Device-Token", first.Token)
	if _, ok := e.srv.authorizeDevice(oldReq, "desk-1"); ok {
		t.Fatal("old token remained valid after rotate")
	}
	newReq := httptest.NewRequest(http.MethodGet, "/v1/devices/desk-1/frame", nil)
	newReq.Header.Set("X-Device-Token", second.Token)
	if _, ok := e.srv.authorizeDevice(newReq, "desk-1"); !ok {
		t.Fatal("rotated token rejected")
	}
	// Invalid ID refused.
	bad := e.apiCall("POST", "/api/v2/devices/pair", map[string]any{"id": "bad.id", "rotate": true})
	_ = e.readBody(bad)
	if bad.StatusCode != http.StatusBadRequest {
		t.Fatalf("invalid id status = %d, want 400", bad.StatusCode)
	}
}

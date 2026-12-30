package boardlink

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"
)

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestVerifyAndCommitAndErrorMappings(t *testing.T) {
	const id = "today-aabbccddeeff"
	const ticket = "0123456789abcdef0123456789abcdef"
	board := Board{ID: id, Name: "显示屏 · ddeeff", Pairable: true, Address: "192.168.1.50", LocalIP: "192.168.1.10"}

	claim := NewClaim()
	if len(claim) != 32 {
		t.Fatalf("NewClaim len = %d, want 32", len(claim))
	}

	var status int
	var respBody string
	client := &http.Client{Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
		var body map[string]string
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Fatal(err)
		}
		if r.URL.Host != "192.168.1.50:8789" {
			t.Fatalf("unexpected host %s", r.URL.Host)
		}
		return &http.Response{
			StatusCode: status,
			Body:       io.NopCloser(strings.NewReader(respBody)),
			Header:     http.Header{},
		}, nil
	})}

	// Verify status error mappings.
	for _, tc := range []struct {
		code int
		want string
	}{
		{http.StatusForbidden, "配对码不正确"},
		{http.StatusConflict, "配对已关闭"},
		{http.StatusTooManyRequests, "尝试过于频繁"},
		{http.StatusLocked, "另一轮配对"},
		{http.StatusInternalServerError, "未能保存配对信息"},
	} {
		status = tc.code
		respBody = `{}`
		if _, err := Verify(context.Background(), client, board, id, "123456", claim); err == nil || !strings.Contains(err.Error(), tc.want) {
			t.Fatalf("status %d err = %v, want %q", tc.code, err, tc.want)
		}
	}

	// Mismatched identity or invalid ticket rejected.
	status = http.StatusOK
	respBody = `{"id":"today-000000000000","ticket":"` + ticket + `"}`
	if _, err := Verify(context.Background(), client, board, id, "123456", claim); err == nil {
		t.Fatal("expected mismatched id error")
	}
	respBody = `{"id":"` + id + `","ticket":"short"}`
	if _, err := Verify(context.Background(), client, board, id, "123456", claim); err == nil {
		t.Fatal("expected invalid ticket error")
	}

	// Valid verify + commit.
	respBody = `{"id":"` + id + `","ticket":"` + ticket + `"}`
	reply, err := Verify(context.Background(), client, board, id, "123456", claim)
	if err != nil || reply.Ticket != ticket {
		t.Fatalf("Verify = %+v err=%v", reply, err)
	}
	respBody = `{"id":"` + id + `","paired":false}`
	if _, err := Commit(context.Background(), client, board, id, ticket, claim, "https://today.example.com", "tok123456789012345678901234"); err == nil {
		t.Fatal("expected unpaired rejection")
	}
	respBody = `{"id":"` + id + `","paired":true}`
	if _, err := Commit(context.Background(), client, board, id, ticket, claim, "https://today.example.com", "tok123456789012345678901234"); err != nil {
		t.Fatalf("Commit failed: %v", err)
	}
}

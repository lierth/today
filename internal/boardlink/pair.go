package boardlink

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"regexp"
	"time"
)

var (
	// PairCodePattern matches the 6-digit pairing code shown on the display.
	PairCodePattern = regexp.MustCompile(`^[0-9]{6}$`)
	// PairTicketPattern matches the 32-hex-char ticket returned by /pair/verify.
	PairTicketPattern = regexp.MustCompile(`^[0-9a-f]{32}$`)
)

// Reply is the JSON response returned by a display's pairing endpoints.
type Reply struct {
	ID     string `json:"id"`
	Ticket string `json:"ticket"`
	Paired bool   `json:"paired"`
}

// NewClaim returns a 32-char random claimant identifier accepted by the board.
func NewClaim() string {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		return ""
	}
	return hex.EncodeToString(b[:])
}

// NewPairHTTPClient builds an HTTP client bound to localIP (when valid) with
// strict timeouts and redirects disabled. Call the returned cleanup when done.
func NewPairHTTPClient(localIP string) (*http.Client, func()) {
	dialer := &net.Dialer{Timeout: 4 * time.Second}
	if ip := net.ParseIP(localIP); ip != nil {
		dialer.LocalAddr = &net.TCPAddr{IP: ip}
	}
	transport := &http.Transport{DialContext: dialer.DialContext}
	client := &http.Client{
		Timeout:   5 * time.Second,
		Transport: transport,
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
	return client, transport.CloseIdleConnections
}

// Verify proves that the caller can read the current 6-digit code shown on
// board and returns a short-lived ticket claimed by claim.
func Verify(ctx context.Context, client *http.Client, board Board, id, code, claim string) (Reply, error) {
	reply, err := postPair(ctx, client, board, "/pair/verify", map[string]string{
		"id":    id,
		"code":  code,
		"claim": claim,
	})
	if err != nil {
		return Reply{}, err
	}
	if reply.ID != id || !PairTicketPattern.MatchString(reply.Ticket) {
		return Reply{}, errors.New("显示屏返回的身份无效，请重新搜索")
	}
	return reply, nil
}

// Commit writes the server origin and permanent device token to board using the
// ticket returned by Verify.
func Commit(ctx context.Context, client *http.Client, board Board, id, ticket, claim, serverURL, token string) (Reply, error) {
	reply, err := postPair(ctx, client, board, "/pair", map[string]string{
		"id":     id,
		"ticket": ticket,
		"claim":  claim,
		"server": serverURL,
		"token":  token,
	})
	if err != nil {
		return Reply{}, err
	}
	if reply.ID != id || !reply.Paired {
		return Reply{}, errors.New("显示屏尚未确认配对，请重试")
	}
	return reply, nil
}

func postPair(ctx context.Context, client *http.Client, board Board, path string, payload map[string]string) (Reply, error) {
	if client == nil {
		var cleanup func()
		client, cleanup = NewPairHTTPClient(board.LocalIP)
		defer cleanup()
	}
	body, err := json.Marshal(payload)
	if err != nil {
		return Reply{}, err
	}
	target := "http://" + net.JoinHostPort(board.Address, fmt.Sprint(Port)) + path
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, target, bytes.NewReader(body))
	if err != nil {
		return Reply{}, err
	}
	request.Header.Set("Content-Type", "application/json")
	response, err := client.Do(request)
	if err != nil {
		return Reply{}, errors.New("无法连接显示屏，请确认仍在同一局域网后重试")
	}
	defer response.Body.Close()
	switch response.StatusCode {
	case http.StatusForbidden:
		return Reply{}, errors.New("配对码不正确或已过期，请查看板子屏幕")
	case http.StatusConflict:
		return Reply{}, errors.New("配对已关闭，请按住板子的 BOOT 键 3 秒重新打开")
	case http.StatusTooManyRequests:
		return Reply{}, errors.New("尝试过于频繁，请等 30 秒后重试")
	case http.StatusLocked:
		return Reply{}, errors.New("显示屏正在处理另一轮配对，请等 30 秒后重试")
	case http.StatusOK:
	default:
		return Reply{}, errors.New("显示屏未能保存配对信息，请重试")
	}
	var result Reply
	if err := json.NewDecoder(io.LimitReader(response.Body, 1024)).Decode(&result); err != nil {
		return Reply{}, errors.New("显示屏返回的配对结果无效")
	}
	return result, nil
}

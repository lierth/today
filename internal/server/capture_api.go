package server

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"time"
)

const (
	captureTokenPrefix = "tdc_"
	captureMaxBody     = 4096
)

func hashCaptureToken(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

func (s *Server) captureEndpoint(r *http.Request) string {
	origin := s.publicOrigin(r)
	if origin == "" {
		return "/api/v2/capture"
	}
	return origin + "/api/v2/capture"
}

func (s *Server) apiCaptureTokenGet(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	t := s.tenantFor(r)
	hash, _ := t.st.Setting(ctx, "capture_token_hash")
	prefix, _ := t.st.Setting(ctx, "capture_token_prefix")
	createdAt, _ := t.st.Setting(ctx, "capture_token_created_at")
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, map[string]any{
		"configured": hash != "",
		"prefix":     prefix,
		"created_at": createdAt,
		"endpoint":   s.captureEndpoint(r),
	})
}

func (s *Server) apiCaptureTokenCreate(w http.ResponseWriter, r *http.Request) {
	var rawBytes [32]byte
	if _, err := rand.Read(rawBytes[:]); err != nil {
		writeAPIError(w, http.StatusInternalServerError, "生成速记令牌失败")
		return
	}
	raw := captureTokenPrefix + base64.RawURLEncoding.EncodeToString(rawBytes[:])
	hash := hashCaptureToken(raw)
	prefix := raw[:10] + "..."
	createdAt := s.clock().UTC().Format(time.RFC3339)

	t := s.tenantFor(r)
	if err := t.st.PutSettings(r.Context(), map[string]string{
		"capture_token_hash":       hash,
		"capture_token_prefix":     prefix,
		"capture_token_created_at": createdAt,
	}); err != nil {
		writeAPIError(w, http.StatusInternalServerError, "保存速记令牌失败")
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, map[string]any{
		"token":      raw,
		"prefix":     prefix,
		"created_at": createdAt,
		"endpoint":   s.captureEndpoint(r),
	})
}

func (s *Server) apiCaptureTokenDelete(w http.ResponseWriter, r *http.Request) {
	t := s.tenantFor(r)
	if err := t.st.PutSettings(r.Context(), map[string]string{
		"capture_token_hash":       "",
		"capture_token_prefix":     "",
		"capture_token_created_at": "",
	}); err != nil {
		writeAPIError(w, http.StatusInternalServerError, "吊销速记令牌失败")
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func extractCaptureToken(r *http.Request) string {
	if auth := strings.TrimSpace(r.Header.Get("Authorization")); auth != "" {
		if len(auth) > 7 && strings.EqualFold(auth[:7], "Bearer ") {
			return strings.TrimSpace(auth[7:])
		}
	}
	return strings.TrimSpace(r.Header.Get("X-Today-Token"))
}

func (s *Server) tenantByCaptureToken(ctx context.Context, tokenHash string) *tenantHandle {
	want := []byte(tokenHash)
	var matched *tenantHandle
	for _, t := range s.activeTenants(ctx) {
		stored, err := t.st.Setting(ctx, "capture_token_hash")
		if err != nil || len(stored) != len(want) {
			continue
		}
		if subtle.ConstantTimeCompare([]byte(stored), want) == 1 {
			matched = t
		}
	}
	return matched
}

// apiCapture creates a task from an external Shortcut/Siri request authenticated
// solely by a per-user personal capture token (exempt from browser CSRF checks).
func (s *Server) apiCapture(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	token := extractCaptureToken(r)
	if !strings.HasPrefix(token, captureTokenPrefix) || len(token) < 20 {
		writeAPIError(w, http.StatusUnauthorized, "缺少或无效的速记令牌")
		return
	}
	tenant := s.tenantByCaptureToken(r.Context(), hashCaptureToken(token))
	if tenant == nil {
		writeAPIError(w, http.StatusUnauthorized, "速记令牌无效或已吊销")
		return
	}

	rawBody, err := io.ReadAll(http.MaxBytesReader(w, r.Body, captureMaxBody))
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, "请求内容过大或读取失败")
		return
	}
	trimmed := bytes.TrimSpace(rawBody)
	if len(trimmed) == 0 {
		writeAPIError(w, http.StatusBadRequest, "请输入要记录的内容")
		return
	}

	var (
		text  string
		inbox bool
	)
	ct := strings.ToLower(r.Header.Get("Content-Type"))
	if strings.Contains(ct, "text/plain") || (trimmed[0] != '{') {
		text = strings.TrimSpace(string(trimmed))
	} else {
		var body struct {
			Text  string `json:"text"`
			Inbox bool   `json:"inbox"`
		}
		if err := json.Unmarshal(trimmed, &body); err != nil {
			writeAPIError(w, http.StatusBadRequest, "速记内容格式无效")
			return
		}
		text = strings.TrimSpace(body.Text)
		inbox = body.Inbox
	}
	if text == "" {
		writeAPIError(w, http.StatusBadRequest, "请输入要记录的内容")
		return
	}

	item, err := tenant.svc.CreateItem(r.Context(), ItemInput{
		Raw:   text,
		Inbox: inbox,
	})
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, s.explain(err, "没能添加这条事项"))
		return
	}

	msg := "已添加：" + item.Title
	if item.Inbox {
		msg = "已添加到收集箱：" + item.Title
	} else if item.DateLocal != "" {
		msg = "已添加到 " + item.DateLocal + "：" + item.Title
	}
	writeJSON(w, http.StatusCreated, map[string]any{
		"ok":      true,
		"id":      item.ID,
		"title":   item.Title,
		"date":    item.DateLocal,
		"inbox":   item.Inbox,
		"message": msg,
	})
}

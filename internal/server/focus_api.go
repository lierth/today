package server

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"today/internal/store"
)

const (
	focusModeCountdown  = "countdown"
	focusModeStopwatch  = "stopwatch"
	focusDefaultSeconds = 1500
	focusMaxSeconds     = 14400
	focusMaxTitleRunes  = 80
)

// FocusSession is the active pomodoro or stopwatch state synced across clients and boards.
type FocusSession struct {
	ItemID      string `json:"item_id,omitempty"`
	Title       string `json:"title"`
	Mode        string `json:"mode"` // "countdown" | "stopwatch"
	DurationSec int    `json:"duration_sec,omitempty"`
	StartedAt   string `json:"started_at"`
	EndsAt      string `json:"ends_at,omitempty"`
}

func (s *Server) loadFocusSession(ctx context.Context, st *store.Store, now time.Time) *FocusSession {
	raw, err := st.Setting(ctx, "focus_session")
	if err != nil || strings.TrimSpace(raw) == "" {
		return nil
	}
	var fs FocusSession
	if err := json.Unmarshal([]byte(raw), &fs); err != nil {
		return nil
	}
	fs.Title = strings.TrimSpace(fs.Title)
	if fs.Title == "" {
		return nil
	}
	if fs.Mode != focusModeCountdown && fs.Mode != focusModeStopwatch {
		return nil
	}
	if fs.Mode == focusModeCountdown && fs.EndsAt != "" {
		endsAt, err := time.Parse(time.RFC3339, fs.EndsAt)
		if err != nil || !now.Before(endsAt) {
			return nil
		}
	}
	return &fs
}

func (s *Server) apiFocusGet(w http.ResponseWriter, r *http.Request) {
	t := s.tenantFor(r)
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, map[string]any{
		"focus": s.loadFocusSession(r.Context(), t.st, s.clock()),
	})
}

func (s *Server) apiFocusStart(w http.ResponseWriter, r *http.Request) {
	var body struct {
		ItemID      string `json:"item_id"`
		Title       string `json:"title"`
		Mode        string `json:"mode"`
		DurationSec int    `json:"duration_sec"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	title := strings.TrimSpace(body.Title)
	if title == "" {
		writeAPIError(w, http.StatusBadRequest, "请填写专注标题")
		return
	}
	if utf8.RuneCountInString(title) > focusMaxTitleRunes {
		rs := []rune(title)
		title = string(rs[:focusMaxTitleRunes])
	}
	mode := strings.ToLower(strings.TrimSpace(body.Mode))
	if mode == "" {
		mode = focusModeCountdown
	}
	if mode != focusModeCountdown && mode != focusModeStopwatch {
		writeAPIError(w, http.StatusBadRequest, "专注模式无效")
		return
	}

	now := s.clock().UTC()
	fs := FocusSession{
		ItemID:    strings.TrimSpace(body.ItemID),
		Title:     title,
		Mode:      mode,
		StartedAt: now.Format(time.RFC3339),
	}
	if mode == focusModeCountdown {
		dur := body.DurationSec
		if dur == 0 {
			dur = focusDefaultSeconds
		}
		if dur < 1 || dur > focusMaxSeconds {
			writeAPIError(w, http.StatusBadRequest, "倒计时时长须在 1–14400 秒之间")
			return
		}
		fs.DurationSec = dur
		fs.EndsAt = now.Add(time.Duration(dur) * time.Second).Format(time.RFC3339)
	}

	encoded, err := json.Marshal(fs)
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "保存专注状态失败")
		return
	}
	t := s.tenantFor(r)
	if err := t.st.PutSettings(r.Context(), map[string]string{
		"focus_session": string(encoded),
	}); err != nil {
		writeAPIError(w, http.StatusInternalServerError, "保存专注状态失败")
		return
	}
	s.ForceFullRefresh()
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, map[string]any{"focus": fs})
}

func (s *Server) apiFocusStop(w http.ResponseWriter, r *http.Request) {
	t := s.tenantFor(r)
	if err := t.st.PutSettings(r.Context(), map[string]string{
		"focus_session": "",
	}); err != nil {
		writeAPIError(w, http.StatusInternalServerError, "结束专注失败")
		return
	}
	s.ForceFullRefresh()
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

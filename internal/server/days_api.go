package server

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"today/internal/push"
	"today/internal/store"
)

func (s *Server) registerDaysAPI(m *http.ServeMux) {
	m.HandleFunc("GET /api/v2/days", s.requireSession(s.apiDaysList))
	m.HandleFunc("POST /api/v2/days", s.requireSession(s.apiDaysCreate))
	m.HandleFunc("PATCH /api/v2/days/{id}", s.requireSession(s.apiDaysUpdate))
	m.HandleFunc("DELETE /api/v2/days/{id}", s.requireSession(s.apiDaysDelete))
	m.HandleFunc("GET /api/v2/days/{id}/history", s.requireSession(s.apiDaysHistoryList))
	m.HandleFunc("POST /api/v2/days/{id}/reset", s.requireSession(s.apiDaysReset))
	m.HandleFunc("POST /api/v2/days/{id}/complete", s.requireSession(s.apiDaysComplete))
	m.HandleFunc("DELETE /api/v2/days/{id}/history/{logId}", s.requireSession(s.apiDaysHistoryDelete))
}

func (s *Server) localTodayKeyFor(ctx context.Context, st *store.Store) (string, *time.Location) {
	loc := time.Local
	if st != nil {
		if raw, err := st.Setting(ctx, "timezone"); err == nil && strings.TrimSpace(raw) != "" {
			if l, err := time.LoadLocation(strings.TrimSpace(raw)); err == nil {
				loc = l
			}
		}
	}
	return s.clock().In(loc).Format("2006-01-02"), loc
}

func (s *Server) apiDaysList(w http.ResponseWriter, r *http.Request) {
	payload, err := s.buildDaysPayload(r.Context(), s.tenantFor(r))
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, s.explain(err, "日子列表读取失败"))
		return
	}
	writeJSON(w, http.StatusOK, payload)
}

func (s *Server) apiDaysCreate(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Title            string `json:"title"`
		Kind             string `json:"kind"`
		TargetDate       string `json:"target_date"`
		RepeatRule       string `json:"repeat_rule"`
		Icon             string `json:"icon"`
		Color            string `json:"color"`
		Pinned           bool   `json:"pinned"`
		RemindDaysBefore *int   `json:"remind_days_before"`
		Done             bool   `json:"done"`
		Notes            string `json:"notes"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	remind := -1
	if body.RemindDaysBefore != nil {
		remind = *body.RemindDaysBefore
	}
	t := s.tenantFor(r)
	todayKey, _ := s.localTodayKeyFor(r.Context(), t.st)
	created, err := t.st.CreateDayEvent(r.Context(), store.DayEvent{
		Title:            body.Title,
		Kind:             store.DayKind(strings.TrimSpace(body.Kind)),
		TargetDate:       body.TargetDate,
		RepeatRule:       store.DayRepeat(strings.TrimSpace(body.RepeatRule)),
		Icon:             body.Icon,
		Color:            body.Color,
		Pinned:           body.Pinned,
		RemindDaysBefore: remind,
		Done:             body.Done,
		Notes:            body.Notes,
	}, todayKey)
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, s.explain(err, "创建失败"))
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"event": created})
}

func (s *Server) apiDaysUpdate(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	if id == "" {
		writeAPIError(w, http.StatusBadRequest, "缺少事件编号")
		return
	}
	var body struct {
		Title            *string `json:"title"`
		Kind             *string `json:"kind"`
		TargetDate       *string `json:"target_date"`
		RepeatRule       *string `json:"repeat_rule"`
		Icon             *string `json:"icon"`
		Color            *string `json:"color"`
		Pinned           *bool   `json:"pinned"`
		RemindDaysBefore *int    `json:"remind_days_before"`
		Done             *bool   `json:"done"`
		Notes            *string `json:"notes"`
		SortOrder        *int    `json:"sort_order"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	patch := store.DayEventPatch{
		Title:            body.Title,
		TargetDate:       body.TargetDate,
		Icon:             body.Icon,
		Color:            body.Color,
		Pinned:           body.Pinned,
		RemindDaysBefore: body.RemindDaysBefore,
		Done:             body.Done,
		Notes:            body.Notes,
		SortOrder:        body.SortOrder,
	}
	if body.Kind != nil {
		k := store.DayKind(strings.TrimSpace(*body.Kind))
		patch.Kind = &k
	}
	if body.RepeatRule != nil {
		rep := store.DayRepeat(strings.TrimSpace(*body.RepeatRule))
		patch.RepeatRule = &rep
	}
	t := s.tenantFor(r)
	todayKey, _ := s.localTodayKeyFor(r.Context(), t.st)
	updated, err := t.st.UpdateDayEvent(r.Context(), id, patch, todayKey)
	if errors.Is(err, store.ErrNotFound) {
		writeAPIError(w, http.StatusNotFound, "事件不存在")
		return
	}
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, s.explain(err, "更新失败"))
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"event": updated})
}

func (s *Server) apiDaysDelete(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	if id == "" {
		writeAPIError(w, http.StatusBadRequest, "缺少事件编号")
		return
	}
	if err := s.tenantFor(r).st.DeleteDayEvent(r.Context(), id); errors.Is(err, store.ErrNotFound) {
		writeAPIError(w, http.StatusNotFound, "事件不存在")
		return
	} else if err != nil {
		writeAPIError(w, http.StatusInternalServerError, s.explain(err, "删除失败"))
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) apiDaysHistoryList(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	if id == "" {
		writeAPIError(w, http.StatusBadRequest, "缺少事件编号")
		return
	}
	logs, err := s.tenantFor(r).st.ListDayEventLogs(r.Context(), id)
	if errors.Is(err, sql.ErrNoRows) || errors.Is(err, store.ErrNotFound) {
		writeAPIError(w, http.StatusNotFound, "事件不存在")
		return
	}
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "历史记录读取失败")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"logs": logs})
}

func (s *Server) apiDaysReset(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	if id == "" {
		writeAPIError(w, http.StatusBadRequest, "缺少事件编号")
		return
	}
	var body struct {
		Date string `json:"date"`
		Note string `json:"note"`
	}
	if r.ContentLength != 0 && !decodeJSON(w, r, &body) {
		return
	}
	t := s.tenantFor(r)
	todayKey, _ := s.localTodayKeyFor(r.Context(), t.st)
	ev, logEntry, err := t.st.ResetCountupEvent(r.Context(), id, body.Date, body.Note, todayKey)
	if errors.Is(err, store.ErrNotFound) || errors.Is(err, sql.ErrNoRows) {
		writeAPIError(w, http.StatusNotFound, "事件不存在")
		return
	}
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, cleanDayErr(err, "重新开始失败"))
		return
	}
	s.ForceFullRefresh()
	writeJSON(w, http.StatusOK, map[string]any{"event": ev, "log": logEntry})
}

func (s *Server) apiDaysComplete(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	if id == "" {
		writeAPIError(w, http.StatusBadRequest, "缺少事件编号")
		return
	}
	var body struct {
		Date string `json:"date"`
		Note string `json:"note"`
	}
	if r.ContentLength != 0 && !decodeJSON(w, r, &body) {
		return
	}
	t := s.tenantFor(r)
	todayKey, _ := s.localTodayKeyFor(r.Context(), t.st)
	ev, logEntry, err := t.st.CompleteRecurringDayEvent(r.Context(), id, body.Date, body.Note, todayKey)
	if errors.Is(err, store.ErrNotFound) || errors.Is(err, sql.ErrNoRows) {
		writeAPIError(w, http.StatusNotFound, "事件不存在")
		return
	}
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, cleanDayErr(err, "完成本轮失败"))
		return
	}
	s.ForceFullRefresh()
	writeJSON(w, http.StatusOK, map[string]any{"event": ev, "log": logEntry})
}

func (s *Server) apiDaysHistoryDelete(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	logID := strings.TrimSpace(r.PathValue("logId"))
	if id == "" || logID == "" {
		writeAPIError(w, http.StatusBadRequest, "缺少参数")
		return
	}
	err := s.tenantFor(r).st.DeleteDayEventLog(r.Context(), id, logID)
	if errors.Is(err, sql.ErrNoRows) || errors.Is(err, store.ErrNotFound) {
		writeAPIError(w, http.StatusNotFound, "历史记录不存在")
		return
	}
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "删除历史记录失败")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func cleanDayErr(err error, fallback string) string {
	msg := strings.TrimSpace(err.Error())
	if msg == "" || strings.Contains(msg, "store:") || strings.Contains(msg, "sql:") {
		return fallback
	}
	return msg
}

// dispatchDueDayReminders sends Web Push notifications once per day at/after 09:00
// local time for countdown events within their remind_days_before window.
func (s *Server) dispatchDueDayReminders(ctx context.Context) {
	for _, t := range s.activeTenants(ctx) {
		todayKey, loc := s.localTodayKeyFor(ctx, t.st)
		if s.clock().In(loc).Hour() < 9 {
			continue
		}
		due, err := t.st.DueDayReminders(ctx, todayKey)
		if err != nil || len(due) == 0 {
			continue
		}
		subs, err := t.st.EnabledPushSubscriptions(ctx, "reminder", "")
		if err != nil || len(subs) == 0 {
			continue
		}
		for _, ev := range due {
			bodyText := "就是今天"
			if ev.DaysDelta > 0 {
				bodyText = fmt.Sprintf("还有 %d 天（%s）", ev.DaysDelta, ev.NextDate)
			}
			sent, gone := s.sendToSubsFor(ctx, t.st, subs, push.Notification{
				Title: ev.Title,
				Body:  bodyText,
				Tag:   push.NotificationTag("day", ev.ID+":"+todayKey),
				URL:   "/days",
			})
			if sent > 0 || gone > 0 {
				_ = t.st.MarkDayReminderSent(ctx, ev.ID, ev.NextDate+":"+todayKey)
			}
		}
	}
}

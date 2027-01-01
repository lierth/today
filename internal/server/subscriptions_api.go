package server

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strings"

	"today/internal/i18n"
	"today/internal/push"
	"today/internal/store"
)

func (s *Server) registerSubscriptionsAPI(m *http.ServeMux) {
	m.HandleFunc("GET /api/v2/subscriptions", s.requireSession(s.apiSubscriptionsList))
	m.HandleFunc("POST /api/v2/subscriptions", s.requireSession(s.apiSubscriptionsCreate))
	m.HandleFunc("PATCH /api/v2/subscriptions/{id}", s.requireSession(s.apiSubscriptionsUpdate))
	m.HandleFunc("POST /api/v2/subscriptions/{id}/renew", s.requireSession(s.apiSubscriptionsRenew))
	m.HandleFunc("GET /api/v2/subscriptions/{id}/history", s.requireSession(s.apiSubscriptionsHistoryList))
	m.HandleFunc("DELETE /api/v2/subscriptions/{id}/history/{logId}", s.requireSession(s.apiSubscriptionsHistoryDelete))
	m.HandleFunc("DELETE /api/v2/subscriptions/{id}", s.requireSession(s.apiSubscriptionsDelete))
}

func (s *Server) buildSubscriptionsPayload(ctx context.Context, t *tenantHandle) (map[string]any, error) {
	todayKey, _ := s.localTodayKeyFor(ctx, t.st)
	subs, summary, err := t.st.ListSubscriptions(ctx, todayKey)
	if err != nil {
		return nil, err
	}
	if subs == nil {
		subs = []store.Subscription{}
	}
	fx := store.CurrencyRates()
	return map[string]any{
		"today":         todayKey,
		"subscriptions": subs,
		"summary":       summary,
		"fx_rates":      fx.Rates,
		"fx_updated_at": fx.UpdatedAt,
		"fx_source":     fx.Source,
	}, nil
}

func (s *Server) apiSubscriptionsList(w http.ResponseWriter, r *http.Request) {
	payload, err := s.buildSubscriptionsPayload(r.Context(), s.tenantFor(r))
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, s.explain(err, "订阅列表读取失败"))
		return
	}
	writeJSON(w, http.StatusOK, payload)
}

func (s *Server) apiSubscriptionsCreate(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Name             string `json:"name"`
		AmountCents      int64  `json:"amount_cents"`
		Currency         string `json:"currency"`
		Cycle            string `json:"cycle"`
		NextDate         string `json:"next_date"`
		AutoRenew        *bool  `json:"auto_renew"`
		RemindDaysBefore *int   `json:"remind_days_before"`
		Status           string `json:"status"`
		Category         string `json:"category"`
		Icon             string `json:"icon"`
		ManageURL        string `json:"manage_url"`
		Notes            string `json:"notes"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	autoRenew := true
	if body.AutoRenew != nil {
		autoRenew = *body.AutoRenew
	}
	remind := 3
	if body.RemindDaysBefore != nil {
		remind = *body.RemindDaysBefore
	}
	t := s.tenantFor(r)
	todayKey, _ := s.localTodayKeyFor(r.Context(), t.st)
	sub, err := t.st.CreateSubscription(r.Context(), store.Subscription{
		Name:             body.Name,
		AmountCents:      body.AmountCents,
		Currency:         store.SubCurrency(body.Currency),
		Cycle:            store.SubCycle(body.Cycle),
		NextDate:         body.NextDate,
		AutoRenew:        autoRenew,
		RemindDaysBefore: remind,
		Status:           store.SubStatus(body.Status),
		Category:         store.SubCategory(body.Category),
		Icon:             body.Icon,
		ManageURL:        body.ManageURL,
		Notes:            body.Notes,
	}, todayKey)
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, s.explain(err, "添加订阅失败"))
		return
	}
	s.ForceFullRefresh()
	writeJSON(w, http.StatusCreated, map[string]any{"subscription": sub})
}

func (s *Server) apiSubscriptionsUpdate(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	var body struct {
		Name             *string `json:"name"`
		AmountCents      *int64  `json:"amount_cents"`
		Currency         *string `json:"currency"`
		Cycle            *string `json:"cycle"`
		NextDate         *string `json:"next_date"`
		AutoRenew        *bool   `json:"auto_renew"`
		RemindDaysBefore *int    `json:"remind_days_before"`
		Status           *string `json:"status"`
		Category         *string `json:"category"`
		Icon             *string `json:"icon"`
		ManageURL        *string `json:"manage_url"`
		Notes            *string `json:"notes"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	t := s.tenantFor(r)
	todayKey, _ := s.localTodayKeyFor(r.Context(), t.st)
	sub, err := t.st.UpdateSubscription(r.Context(), id, store.SubscriptionPatch{
		Name:             body.Name,
		AmountCents:      body.AmountCents,
		Currency:         body.Currency,
		Cycle:            body.Cycle,
		NextDate:         body.NextDate,
		AutoRenew:        body.AutoRenew,
		RemindDaysBefore: body.RemindDaysBefore,
		Status:           body.Status,
		Category:         body.Category,
		Icon:             body.Icon,
		ManageURL:        body.ManageURL,
		Notes:            body.Notes,
	}, todayKey)
	if errors.Is(err, store.ErrNotFound) {
		writeAPIError(w, http.StatusNotFound, "这条订阅不存在")
		return
	}
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, s.explain(err, "更新订阅失败"))
		return
	}
	s.ForceFullRefresh()
	writeJSON(w, http.StatusOK, map[string]any{"subscription": sub})
}

func (s *Server) apiSubscriptionsRenew(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	var opts store.SubRenewOptions
	if r.ContentLength != 0 && !decodeJSON(w, r, &opts) {
		return
	}
	t := s.tenantFor(r)
	todayKey, _ := s.localTodayKeyFor(r.Context(), t.st)
	sub, logEntry, err := t.st.RenewSubscriptionWithOptions(r.Context(), id, opts, todayKey)
	if errors.Is(err, store.ErrNotFound) {
		writeAPIError(w, http.StatusNotFound, "这条订阅不存在")
		return
	}
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, cleanDayErr(err, "续费更新失败"))
		return
	}
	s.ForceFullRefresh()
	writeJSON(w, http.StatusOK, map[string]any{"subscription": sub, "log": logEntry})
}

func (s *Server) apiSubscriptionsHistoryList(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	if id == "" {
		writeAPIError(w, http.StatusBadRequest, "缺少订阅编号")
		return
	}
	logs, err := s.tenantFor(r).st.ListSubscriptionLogs(r.Context(), id)
	if errors.Is(err, store.ErrNotFound) {
		writeAPIError(w, http.StatusNotFound, "这条订阅不存在")
		return
	}
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "续费历史读取失败")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"logs": logs})
}

func (s *Server) apiSubscriptionsHistoryDelete(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	logID := strings.TrimSpace(r.PathValue("logId"))
	if id == "" || logID == "" {
		writeAPIError(w, http.StatusBadRequest, "缺少参数")
		return
	}
	err := s.tenantFor(r).st.DeleteSubscriptionLog(r.Context(), id, logID)
	if errors.Is(err, store.ErrNotFound) {
		writeAPIError(w, http.StatusNotFound, "续费记录不存在")
		return
	}
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "删除续费记录失败")
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) apiSubscriptionsDelete(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	err := s.tenantFor(r).st.DeleteSubscription(r.Context(), id)
	if errors.Is(err, store.ErrNotFound) {
		writeAPIError(w, http.StatusNotFound, "这条订阅不存在")
		return
	}
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, s.explain(err, "删除订阅失败"))
		return
	}
	s.ForceFullRefresh()
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func cycleUnitLabel(cycle store.SubCycle, lang string) string {
	if lang == i18n.LangEN {
		switch cycle {
		case store.SubCycleWeekly:
			return "/wk"
		case store.SubCycleMonthly:
			return "/mo"
		case store.SubCycleQuarterly:
			return "/qtr"
		case store.SubCycleSemiannual:
			return "/6mo"
		case store.SubCycleYearly:
			return "/yr"
		default:
			return ""
		}
	}
	switch cycle {
	case store.SubCycleWeekly:
		return "/周"
	case store.SubCycleMonthly:
		return "/月"
	case store.SubCycleQuarterly:
		return "/季"
	case store.SubCycleSemiannual:
		return "/半年"
	case store.SubCycleYearly:
		return "/年"
	default:
		return ""
	}
}

func formatSubscriptionPushBody(sub store.Subscription, lang string) string {
	amt := store.FormatSubscriptionAmount(sub.AmountCents, sub.Currency) + cycleUnitLabel(sub.Cycle, lang)
	if lang == i18n.LangEN {
		mode := "renews manually"
		if sub.AutoRenew && sub.Cycle != store.SubCycleOnce {
			mode = "auto-renews"
		}
		switch {
		case sub.DaysDelta == 0:
			return fmt.Sprintf("Due today (%s) · %s", mode, amt)
		case sub.DaysDelta > 0:
			return fmt.Sprintf("%s in %dd · %s", mode, sub.DaysDelta, amt)
		default:
			return fmt.Sprintf("Overdue %dd (%s) · %s", -sub.DaysDelta, mode, amt)
		}
	}
	mode := "手动续费"
	if sub.AutoRenew && sub.Cycle != store.SubCycleOnce {
		mode = "自动续费"
	}
	switch {
	case sub.DaysDelta == 0:
		return fmt.Sprintf("今天%s · %s", mode, amt)
	case sub.DaysDelta > 0:
		return fmt.Sprintf("%d 天后%s · %s", sub.DaysDelta, mode, amt)
	default:
		return fmt.Sprintf("已逾期 %d 天（%s）· %s", -sub.DaysDelta, mode, amt)
	}
}

// dispatchDueSubscriptionReminders sends localized Web Push alerts once per day
// at/after 09:00 local time for active subscriptions inside their reminder window.
func (s *Server) dispatchDueSubscriptionReminders(ctx context.Context) {
	for _, t := range s.activeTenants(ctx) {
		todayKey, loc := s.localTodayKeyFor(ctx, t.st)
		if s.clock().In(loc).Hour() < 9 {
			continue
		}
		due, err := t.st.DueSubscriptionReminders(ctx, todayKey)
		if err != nil || len(due) == 0 {
			continue
		}
		subs, err := t.st.EnabledPushSubscriptions(ctx, "reminder", "")
		if err != nil || len(subs) == 0 {
			continue
		}
		lang := i18n.LangZH
		if raw, err := t.st.Setting(ctx, "language"); err == nil {
			lang = i18n.Resolve(raw, "")
		}
		for _, item := range due {
			sent, gone := s.sendToSubsFor(ctx, t.st, subs, push.Notification{
				Title: item.Name,
				Body:  formatSubscriptionPushBody(item, lang),
				Tag:   push.NotificationTag("sub", item.ID+":"+todayKey),
				URL:   "/subscriptions",
			})
			if sent > 0 || gone > 0 {
				_ = t.st.MarkSubscriptionReminderSent(ctx, item.ID, item.EffectiveDate+":"+todayKey)
			}
		}
	}
}

func pickFrameSubscriptionRenewal(subs []store.Subscription) *store.Subscription {
	var best *store.Subscription
	for i := range subs {
		sub := &subs[i]
		if sub.Status != store.SubStatusActive || sub.RemindDaysBefore < 0 {
			continue
		}
		if sub.DaysDelta < 0 || sub.DaysDelta > 3 {
			continue
		}
		if best == nil || sub.DaysDelta < best.DaysDelta {
			best = sub
		}
	}
	return best
}

func formatFrameSubscriptionLang(sub *store.Subscription, lang string) string {
	if sub == nil {
		return ""
	}
	name := strings.TrimSpace(sub.Name)
	if r := []rune(name); len(r) > 8 {
		name = string(r[:8])
	}
	if lang == i18n.LangEN {
		if sub.DaysDelta == 0 {
			return "Today · " + name
		}
		return fmt.Sprintf("%s in %dd", name, sub.DaysDelta)
	}
	if sub.DaysDelta == 0 {
		return "今天·" + name + "续费"
	}
	return fmt.Sprintf("%d天后·%s续费", sub.DaysDelta, name)
}

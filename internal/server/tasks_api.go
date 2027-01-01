package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"today/internal/frame"
	"today/internal/push"
	"today/internal/store"
)

func (s *Server) registerTasksAPI(m *http.ServeMux) {
	m.HandleFunc("GET /api/v2/inbox", s.requireSession(s.apiInbox))
	m.HandleFunc("GET /api/v2/matrix", s.requireSession(s.apiMatrix))
	m.HandleFunc("GET /api/v2/calendar", s.requireSession(s.apiCalendar))
	m.HandleFunc("GET /api/v2/calendar/almanac", s.requireSession(s.apiCalendarAlmanac))

	m.HandleFunc("GET /api/v2/tags", s.requireSession(s.apiTagsList))
	m.HandleFunc("POST /api/v2/tags", s.requireSession(s.apiTagSave))
	m.HandleFunc("PATCH /api/v2/tags/{id}", s.requireSession(s.apiTagSave))
	m.HandleFunc("DELETE /api/v2/tags/{id}", s.requireSession(s.apiTagDelete))

	m.HandleFunc("POST /api/v2/items/{id}/subtasks", s.requireSession(s.apiSubtaskCreate))
	m.HandleFunc("PATCH /api/v2/items/{id}/subtasks/{sid}", s.requireSession(s.apiSubtaskPatch))
	m.HandleFunc("DELETE /api/v2/items/{id}/subtasks/{sid}", s.requireSession(s.apiSubtaskDelete))

	m.HandleFunc("POST /api/v2/devices/{id}/theme", s.requireSession(s.apiDeviceThemeV2))

	m.HandleFunc("GET /api/v2/push/config", s.requireSession(s.apiPushConfig))
	m.HandleFunc("GET /api/v2/push/subscriptions", s.requireSession(s.apiPushList))
	m.HandleFunc("POST /api/v2/push/subscriptions", s.requireSession(s.apiPushSubscribe))
	m.HandleFunc("PATCH /api/v2/push/subscriptions/{id}", s.requireSession(s.apiPushPatch))
	m.HandleFunc("DELETE /api/v2/push/subscriptions/{id}", s.requireSession(s.apiPushDelete))
	m.HandleFunc("POST /api/v2/push/test", s.requireSession(s.apiPushTest))

	m.HandleFunc("GET /api/v2/capture/token", s.requireSession(s.apiCaptureTokenGet))
	m.HandleFunc("POST /api/v2/capture/token", s.requireSession(s.apiCaptureTokenCreate))
	m.HandleFunc("DELETE /api/v2/capture/token", s.requireSession(s.apiCaptureTokenDelete))
	m.HandleFunc("POST /api/v2/capture", s.apiCapture)

	m.HandleFunc("GET /api/v2/focus", s.requireSession(s.apiFocusGet))
	m.HandleFunc("POST /api/v2/focus/start", s.requireSession(s.apiFocusStart))
	m.HandleFunc("POST /api/v2/focus/stop", s.requireSession(s.apiFocusStop))
}

func parseReminderTime(raw string) (time.Time, error) {
	t, err := time.Parse(time.RFC3339Nano, raw)
	if err != nil {
		t, err = time.Parse(time.RFC3339, raw)
	}
	if err != nil {
		return time.Time{}, errors.New("提醒时间格式无效，请使用 RFC3339 格式")
	}
	return t, nil
}

func (s *Server) apiInbox(w http.ResponseWriter, r *http.Request) {
	items, err := s.tenantFor(r).st.InboxItems(r.Context())
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "收集箱读取失败")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) apiMatrix(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	includeDone := q.Get("include_done") == "1" || strings.EqualFold(q.Get("include_done"), "true")
	categoryID := strings.TrimSpace(q.Get("category_id"))
	matrix, err := s.tenantFor(r).st.MatrixItems(r.Context(), includeDone, categoryID)
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "四象限读取失败")
		return
	}
	writeJSON(w, http.StatusOK, matrix)
}

func (s *Server) apiCalendar(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	startStr := strings.TrimSpace(q.Get("start"))
	endStr := strings.TrimSpace(q.Get("end"))
	start, err1 := time.Parse(store.DateLayout, startStr)
	end, err2 := time.Parse(store.DateLayout, endStr)
	if err1 != nil || err2 != nil {
		writeAPIError(w, http.StatusBadRequest, "请提供正确的起止日期（YYYY-MM-DD）")
		return
	}
	if end.Before(start) {
		writeAPIError(w, http.StatusBadRequest, "结束日期不能早于开始日期")
		return
	}
	if end.Sub(start) > 93*24*time.Hour {
		writeAPIError(w, http.StatusBadRequest, "日历查询范围不能超过 93 天")
		return
	}
	items, err := s.tenantFor(r).st.CalendarItems(r.Context(), startStr, endStr)
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "日历读取失败")
		return
	}
	byDate := make(map[string][]store.Item)
	for _, it := range items {
		byDate[it.DateLocal] = append(byDate[it.DateLocal], it)
	}
	type dayBucket struct {
		Date        string       `json:"date"`
		Lunar       string       `json:"lunar"`
		LunarLabel  string       `json:"lunar_label"`
		LunarDay    string       `json:"lunar_day"`
		SolarTerm   string       `json:"solar_term"`
		Festival    string       `json:"festival"`
		HolidayName string       `json:"holiday_name"`
		HolidayKind string       `json:"holiday_kind"`
		Items       []store.Item `json:"items"`
	}
	days := make([]dayBucket, 0, int(end.Sub(start)/(24*time.Hour))+1)
	for d := start; !d.After(end); d = d.AddDate(0, 0, 1) {
		key := d.Format(store.DateLayout)
		list := byDate[key]
		if list == nil {
			list = []store.Item{}
		}
		meta := frame.CalendarMetaFor(d)
		lunar := meta.SolarTerm
		if lunar == "" {
			lunar = meta.Festival
		}
		if lunar == "" {
			lunar = meta.LunarDay
		}
		days = append(days, dayBucket{
			Date:        key,
			Lunar:       lunar,
			LunarLabel:  meta.LunarLabel,
			LunarDay:    meta.LunarDay,
			SolarTerm:   meta.SolarTerm,
			Festival:    meta.Festival,
			HolidayName: meta.HolidayName,
			HolidayKind: meta.HolidayKind,
			Items:       list,
		})
	}
	resp := map[string]any{"days": days}
	_, loc := s.localTodayKeyFor(r.Context(), s.tenantFor(r).st)
	if nh := frame.NextHolidayBreak(s.now().In(loc)); nh != nil {
		resp["next_holiday"] = nh
	}
	writeJSON(w, http.StatusOK, resp)
}

func (s *Server) apiCalendarAlmanac(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	yearStr := strings.TrimSpace(q.Get("year"))
	span := strings.TrimSpace(q.Get("span"))
	_, loc := s.localTodayKeyFor(r.Context(), s.tenantFor(r).st)
	localNow := s.now().In(loc)
	var year int
	if yearStr == "" {
		year = localNow.Year()
	} else {
		n, err := strconv.Atoi(yearStr)
		if span == "3y" {
			if err != nil || n < 1902 || n > 2099 {
				writeAPIError(w, http.StatusBadRequest, "年份须为 1902 到 2099 之间的整数")
				return
			}
		} else if err != nil || n < 1901 || n > 2100 {
			writeAPIError(w, http.StatusBadRequest, "年份须为 1901 到 2100 之间的整数")
			return
		}
		year = n
	}
	w.Header().Set("Cache-Control", "private, max-age=3600")
	resp := map[string]any{
		"year": year,
	}
	if span == "3y" {
		resp["span"] = "3y"
		resp["from"] = fmt.Sprintf("%04d-01-01", year-1)
		resp["to"] = fmt.Sprintf("%04d-12-31", year+1)
		resp["events"] = frame.RangeAlmanacEvents(year-1, year+1)
	} else {
		resp["from"] = fmt.Sprintf("%04d-12-15", year-1)
		resp["to"] = fmt.Sprintf("%04d-12-31", year)
		resp["events"] = frame.YearAlmanacEvents(year)
	}
	if nh := frame.NextHolidayBreak(localNow); nh != nil {
		resp["next_holiday"] = nh
	}
	writeJSON(w, http.StatusOK, resp)
}

func (s *Server) apiTagsList(w http.ResponseWriter, r *http.Request) {
	tags, err := s.tenantFor(r).st.Tags(r.Context())
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "标签读取失败")
		return
	}
	writeJSON(w, http.StatusOK, tags)
}

func (s *Server) apiTagSave(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Name  string `json:"name"`
		Color string `json:"color"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	id := r.PathValue("id")
	tag, err := s.tenantFor(r).st.SaveTag(r.Context(), id, body.Name, body.Color)
	if errors.Is(err, store.ErrNotFound) {
		writeAPIError(w, http.StatusNotFound, "标签不存在")
		return
	}
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, s.explain(err, "标签保存失败"))
		return
	}
	code := http.StatusOK
	if id == "" {
		code = http.StatusCreated
	}
	writeJSON(w, code, tag)
}

func (s *Server) apiTagDelete(w http.ResponseWriter, r *http.Request) {
	err := s.tenantFor(r).st.DeleteTag(r.Context(), r.PathValue("id"))
	if errors.Is(err, store.ErrNotFound) {
		writeAPIError(w, http.StatusNotFound, "标签不存在")
		return
	}
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "标签删除失败")
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) apiSubtaskCreate(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Title     string `json:"title"`
		SortOrder int    `json:"sort_order"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	sub, err := s.tenantFor(r).st.CreateSubtask(r.Context(), r.PathValue("id"), body.Title, body.SortOrder)
	if errors.Is(err, store.ErrNotFound) {
		writeAPIError(w, http.StatusNotFound, "这条事项不在了")
		return
	}
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, s.explain(err, "子任务创建失败"))
		return
	}
	writeJSON(w, http.StatusCreated, sub)
}

func (s *Server) apiSubtaskPatch(w http.ResponseWriter, r *http.Request) {
	var body store.SubtaskPatch
	if !decodeJSON(w, r, &body) {
		return
	}
	sub, err := s.tenantFor(r).st.UpdateSubtask(r.Context(), r.PathValue("id"), r.PathValue("sid"), body)
	if errors.Is(err, store.ErrNotFound) {
		writeAPIError(w, http.StatusNotFound, "子任务不存在")
		return
	}
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, s.explain(err, "子任务保存失败"))
		return
	}
	writeJSON(w, http.StatusOK, sub)
}

func (s *Server) apiSubtaskDelete(w http.ResponseWriter, r *http.Request) {
	err := s.tenantFor(r).st.DeleteSubtask(r.Context(), r.PathValue("id"), r.PathValue("sid"))
	if errors.Is(err, store.ErrNotFound) {
		writeAPIError(w, http.StatusNotFound, "子任务不存在")
		return
	}
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "子任务删除失败")
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) apiDeviceThemeV2(w http.ResponseWriter, r *http.Request) {
	s.handleSetDeviceThemeFor(w, r, s.tenantFor(r).st, r.PathValue("id"))
}

func (s *Server) apiDeviceThemeV1(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	_, t, ok := s.authorizeDeviceTenant(r, id)
	if !ok {
		http.NotFound(w, r)
		return
	}
	s.handleSetDeviceThemeFor(w, r, t.st, id)
}

func (s *Server) handleSetDeviceThemeFor(w http.ResponseWriter, r *http.Request, st *store.Store, id string) {
	var body struct {
		Theme string `json:"theme"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	theme := strings.TrimSpace(body.Theme)
	if !store.IsValidBoardTheme(theme) {
		writeAPIError(w, http.StatusBadRequest, "不支持的墨水屏主题")
		return
	}
	if err := st.SetDeviceTheme(r.Context(), id, theme); errors.Is(err, store.ErrNotFound) {
		writeAPIError(w, http.StatusNotFound, "找不到这台设备")
		return
	} else if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "保存设备主题失败")
		return
	}
	s.ForceRefresh(id)
	st.BumpRev()
	writeJSON(w, http.StatusOK, map[string]string{
		"id":    id,
		"theme": theme,
	})
}

// ensureVAPIDKeys lazily generates and persists a VAPID key pair in a
// concurrency-safe way.
func (s *Server) ensureVAPIDKeys(ctx context.Context) (push.KeyPair, error) {
	s.vapidMu.Lock()
	defer s.vapidMu.Unlock()

	pub, err := s.st.Setting(ctx, "vapid_public_key")
	if err != nil {
		return push.KeyPair{}, err
	}
	priv, err := s.st.Setting(ctx, "vapid_private_key")
	if err != nil {
		return push.KeyPair{}, err
	}
	if pub != "" && priv != "" {
		kp := push.KeyPair{PublicKey: pub, PrivateKey: priv}
		if _, _, err := push.ParseKeyPair(kp); err == nil {
			return kp, nil
		}
	}
	kp, err := push.GenerateVAPIDKeys()
	if err != nil {
		return push.KeyPair{}, err
	}
	if err := s.st.PutSettings(ctx, map[string]string{
		"vapid_public_key":  kp.PublicKey,
		"vapid_private_key": kp.PrivateKey,
	}); err != nil {
		return push.KeyPair{}, err
	}
	return kp, nil
}

func (s *Server) getPushSender(ctx context.Context) (*push.Sender, error) {
	if s.pushSender != nil {
		return s.pushSender, nil
	}
	kp, err := s.ensureVAPIDKeys(ctx)
	if err != nil {
		return nil, err
	}
	return &push.Sender{
		Keys:    kp,
		Subject: push.SubjectFromOrigin(s.cfg.Origin),
		HTTP:    s.outbound,
		Now:     func() time.Time { return s.clock() },
	}, nil
}

func (s *Server) apiPushConfig(w http.ResponseWriter, r *http.Request) {
	kp, err := s.ensureVAPIDKeys(r.Context())
	if err != nil {
		s.log.Printf("push: vapid keys: %v", err)
		writeAPIError(w, http.StatusInternalServerError, "无法初始化推送密钥")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"supported":  true,
		"public_key": kp.PublicKey,
	})
}

func (s *Server) apiPushList(w http.ResponseWriter, r *http.Request) {
	subs, err := s.tenantFor(r).st.PushSubscriptions(r.Context())
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "订阅列表读取失败")
		return
	}
	out := make([]store.PushSubscriptionSummary, 0, len(subs))
	for _, sub := range subs {
		out = append(out, sub.Summary())
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) apiPushSubscribe(w http.ResponseWriter, r *http.Request) {
	type keysObj struct {
		P256DH string `json:"p256dh"`
		Auth   string `json:"auth"`
	}
	type subObj struct {
		Endpoint string  `json:"endpoint"`
		Keys     keysObj `json:"keys"`
	}
	var body struct {
		Endpoint     string  `json:"endpoint"`
		Keys         keysObj `json:"keys"`
		Subscription *subObj `json:"subscription"`
		DeviceName   string  `json:"device_name"`
		Scopes       []string `json:"scopes"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	endpoint := body.Endpoint
	p256dh := body.Keys.P256DH
	auth := body.Keys.Auth
	if body.Subscription != nil {
		if endpoint == "" {
			endpoint = body.Subscription.Endpoint
		}
		if p256dh == "" {
			p256dh = body.Subscription.Keys.P256DH
		}
		if auth == "" {
			auth = body.Subscription.Keys.Auth
		}
	}
	allowHTTP := s.pushSender != nil && s.pushSender.AllowHTTP
	if err := push.ValidateSubscription(endpoint, p256dh, auth, allowHTTP); err != nil {
		writeAPIError(w, http.StatusBadRequest, s.explain(err, "推送订阅参数无效"))
		return
	}
	saved, err := s.tenantFor(r).st.UpsertPushSubscription(r.Context(), store.PushSubscription{
		Endpoint:   endpoint,
		P256DH:     p256dh,
		Auth:       auth,
		DeviceName: body.DeviceName,
		Scopes:     body.Scopes,
	})
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, s.explain(err, "保存推送订阅失败"))
		return
	}
	writeJSON(w, http.StatusCreated, saved.Summary())
}

func (s *Server) apiPushPatch(w http.ResponseWriter, r *http.Request) {
	var body struct {
		DeviceName *string   `json:"device_name"`
		Scopes     *[]string `json:"scopes"`
		Enabled    *bool     `json:"enabled"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	sub, err := s.tenantFor(r).st.UpdatePushSubscription(r.Context(), r.PathValue("id"), store.PushSubPatch{
		DeviceName: body.DeviceName,
		Scopes:     body.Scopes,
		Enabled:    body.Enabled,
	})
	if errors.Is(err, store.ErrNotFound) {
		writeAPIError(w, http.StatusNotFound, "推送订阅不存在")
		return
	}
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "更新推送订阅失败")
		return
	}
	writeJSON(w, http.StatusOK, sub.Summary())
}

func (s *Server) apiPushDelete(w http.ResponseWriter, r *http.Request) {
	err := s.tenantFor(r).st.DeletePushSubscription(r.Context(), r.PathValue("id"))
	if errors.Is(err, store.ErrNotFound) {
		writeAPIError(w, http.StatusNotFound, "推送订阅不存在")
		return
	}
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "删除推送订阅失败")
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) apiPushTest(w http.ResponseWriter, r *http.Request) {
	var body struct {
		EndpointHash string `json:"endpoint_hash"`
	}
	if r.ContentLength > 0 && !decodeJSON(w, r, &body) {
		return
	}
	ctx := r.Context()
	t := s.tenantFor(r)
	subs, err := t.st.EnabledPushSubscriptions(ctx, "", strings.TrimSpace(body.EndpointHash))
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "读取订阅失败")
		return
	}
	if len(subs) == 0 {
		writeAPIError(w, http.StatusNotFound, "没有可用的推送订阅")
		return
	}
	sender, err := s.getPushSender(ctx)
	if err != nil {
		s.log.Printf("push: sender: %v", err)
		writeAPIError(w, http.StatusInternalServerError, "推送服务未就绪")
		return
	}
	sent, failed, gone := 0, 0, 0
	badge := s.pushBadgeCount(ctx, t.st)
	for _, sub := range subs {
		err := sender.SendJSON(ctx, push.Subscription{
			Endpoint: sub.Endpoint,
			P256DH:   sub.P256DH,
			Auth:     sub.Auth,
		}, push.Notification{
			Title: "Today 测试通知",
			Body:  "推送通道已连通",
			Tag:   push.NotificationTag("test", sub.EndpointHash),
			URL:   "/",
			Badge: badge,
		})
		if err == nil {
			sent++
			continue
		}
		if errors.Is(err, push.ErrSubscriptionGone) {
			gone++
			_ = t.st.DisablePushSubscription(ctx, sub.ID, "订阅已失效")
			continue
		}
		failed++
		s.log.Printf("push: test %s failed: %v", sub.EndpointHash, err)
	}
	writeJSON(w, http.StatusOK, map[string]int{
		"sent":   sent,
		"failed": failed,
		"gone":   gone,
	})
}

func (s *Server) reminderLoop(ctx context.Context) {
	t := time.NewTicker(30 * time.Second)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			s.dispatchAllPushAlerts(ctx)
		}
	}
}

func (s *Server) dispatchAllPushAlerts(ctx context.Context) {
	s.dispatchDueReminders(ctx)
	s.dispatchDueDayReminders(ctx)
	s.dispatchDueSubscriptionReminders(ctx)
	s.dispatchOverdueSummary(ctx)
	s.dispatchDeviceAlerts(ctx)
}

func (s *Server) sendToSubs(ctx context.Context, subs []store.PushSubscription, note push.Notification) (sent, gone int) {
	return s.sendToSubsFor(ctx, s.st, subs, note)
}

func (s *Server) pushBadgeCount(ctx context.Context, st *store.Store) *int {
	todayKey, _ := s.localTodayKeyFor(ctx, st)
	counts, err := st.ComputeSidebarCounts(ctx, todayKey)
	if err != nil {
		return nil
	}
	n := counts.Today
	if mode, _ := st.Setting(ctx, "badge_mode"); mode == "today_inbox" {
		n += counts.Inbox
	}
	if n < 0 {
		n = 0
	}
	return &n
}

func (s *Server) sendToSubsFor(ctx context.Context, st *store.Store, subs []store.PushSubscription, note push.Notification) (sent, gone int) {
	sender, err := s.getPushSender(ctx)
	if err != nil {
		s.log.Printf("push: sender: %v", err)
		return 0, 0
	}
	if note.Badge == nil {
		note.Badge = s.pushBadgeCount(ctx, st)
	}
	for i := range subs {
		if !subs[i].Enabled {
			continue
		}
		err := sender.SendJSON(ctx, push.Subscription{
			Endpoint: subs[i].Endpoint,
			P256DH:   subs[i].P256DH,
			Auth:     subs[i].Auth,
		}, note)
		if err == nil {
			sent++
			continue
		}
		if errors.Is(err, push.ErrSubscriptionGone) {
			gone++
			subs[i].Enabled = false
			_ = st.DisablePushSubscription(ctx, subs[i].ID, "订阅已失效")
			continue
		}
		s.log.Printf("push: tag=%s -> %s failed: %v", note.Tag, subs[i].EndpointHash, err)
	}
	return sent, gone
}

// dispatchDueReminders checks for due item reminders across all active users.
func (s *Server) dispatchDueReminders(ctx context.Context) {
	now := s.clock()
	for _, t := range s.activeTenants(ctx) {
		items, err := t.st.DueReminders(ctx, now, 50)
		if err != nil || len(items) == 0 {
			continue
		}
		subs, err := t.st.EnabledPushSubscriptions(ctx, "reminder", "")
		if err != nil || len(subs) == 0 {
			continue
		}
		_, loc := s.localTodayKeyFor(ctx, t.st)
		for _, it := range items {
			if it.ReminderAt == nil {
				continue
			}
			activeBefore := 0
			for i := range subs {
				if subs[i].Enabled {
					activeBefore++
				}
			}
			bodyText := "到点提醒：" + it.ReminderAt.In(loc).Format("1月2日 15:04")
			targetURL := "/"
			if it.ID != "" {
				targetURL = "/?item=" + url.QueryEscape(it.ID)
			}
			sent, gone := s.sendToSubsFor(ctx, t.st, subs, push.Notification{
				Title: it.Title,
				Body:  bodyText,
				Tag:   push.NotificationTag("reminder", it.ID),
				URL:   targetURL,
			})
			if sent > 0 || (activeBefore > 0 && gone == activeBefore) {
				if err := t.st.MarkReminderSent(ctx, it.ID, *it.ReminderAt, now); err != nil {
					s.log.Printf("push: mark sent %s: %v", it.ID, err)
				}
			}
		}
	}
}

// dispatchOverdueSummary sends one daily overdue digest to scope="overdue"
// subscribers across every active tenant, deduplicated per tenant by local date.
func (s *Server) dispatchOverdueSummary(ctx context.Context) {
	for _, t := range s.activeTenants(ctx) {
		today, loc := s.localTodayKeyFor(ctx, t.st)
		lastDate, _ := t.st.Setting(ctx, "push_overdue_last_date")
		if lastDate == today {
			continue
		}
		overdue, err := t.st.Unfinished(ctx, today, loc)
		if err != nil || len(overdue) == 0 {
			continue
		}
		subs, err := t.st.EnabledPushSubscriptions(ctx, "overdue", "")
		if err != nil || len(subs) == 0 {
			continue
		}
		activeBefore := len(subs)
		body := overdue[0].Title
		if len(overdue) > 1 {
			body = body + " 等共 " + strconvItoa(len(overdue)) + " 项未完成"
		}
		sent, gone := s.sendToSubsFor(ctx, t.st, subs, push.Notification{
			Title: "逾期事项提醒",
			Body:  body,
			Tag:   push.NotificationTag("overdue", today),
			URL:   "/",
		})
		if sent > 0 || (activeBefore > 0 && gone == activeBefore) {
			_ = t.st.PutSettings(ctx, map[string]string{"push_overdue_last_date": today})
		}
	}
}

// dispatchDeviceAlerts notifies scope="device" subscribers across every active
// tenant when one of their active boards goes offline or drops to <=15% battery.
func (s *Server) dispatchDeviceAlerts(ctx context.Context) {
	now := s.clock()
	for _, t := range s.activeTenants(ctx) {
		devices, err := t.st.Devices(ctx)
		if err != nil || len(devices) == 0 {
			continue
		}
		subs, err := t.st.EnabledPushSubscriptions(ctx, "device", "")
		if err != nil || len(subs) == 0 {
			continue
		}
		rawState, _ := t.st.Setting(ctx, "push_device_alert_state")
		state := map[string]bool{}
		if rawState != "" {
			_ = json.Unmarshal([]byte(rawState), &state)
		}
		changed := false

		for _, d := range devices {
			if d.RevokedAt != nil {
				continue
			}
			label := d.Name
			if label == "" {
				label = d.ID
			}

			// Offline alert.
			offlineKey := d.ID + ":offline"
			isOffline := d.LastSeenAt != nil && now.Sub(*d.LastSeenAt) > OnlineWindow
			if isOffline && !state[offlineKey] {
				sent, gone := s.sendToSubsFor(ctx, t.st, subs, push.Notification{
					Title: "设备离线：" + label,
					Body:  "超过 3 分钟未收到心跳，请检查电源或网络",
					Tag:   push.NotificationTag("device", d.ID+":offline"),
					URL:   "/settings?tab=devices",
				})
				if sent > 0 || gone > 0 {
					state[offlineKey] = true
					changed = true
				}
			} else if !isOffline && state[offlineKey] {
				delete(state, offlineKey)
				changed = true
			}

			// Low battery alert (<=15%; clear once >=25%).
			lowBatKey := d.ID + ":low_battery"
			pct := batteryPercent(d.BatteryMV)
			if pct >= 0 && pct <= 15 && !state[lowBatKey] {
				sent, gone := s.sendToSubsFor(ctx, t.st, subs, push.Notification{
					Title: "设备低电量：" + label,
					Body:  "当前电量 " + strconvItoa(pct) + "%，请及时充电",
					Tag:   push.NotificationTag("device", d.ID+":low-battery"),
					URL:   "/settings?tab=devices",
				})
				if sent > 0 || gone > 0 {
					state[lowBatKey] = true
					changed = true
				}
			} else if pct >= 25 && state[lowBatKey] {
				delete(state, lowBatKey)
				changed = true
			}
		}

		if changed {
			if b, err := json.Marshal(state); err == nil {
				_ = t.st.PutSettings(ctx, map[string]string{"push_device_alert_state": string(b)})
			}
		}
	}
}

func strconvItoa(n int) string {
	return strconv.Itoa(n)
}

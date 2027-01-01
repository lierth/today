package server

import (
	"bytes"
	"compress/gzip"
	"context"
	"fmt"
	"hash/fnv"
	"io"
	"net/http"
	"strings"
	"sync"
	"time"

	"today/internal/i18n"
	"today/internal/store"
)

func (s *Server) buildTodayPayload(ctx context.Context, t *tenantHandle, hint Hint) (map[string]any, error) {
	view, err := t.svc.Today(ctx, hint)
	if err != nil {
		return nil, err
	}
	type carried struct {
		store.Item
		DayLabel string `json:"day_label"`
	}
	rows := make([]carried, 0, len(view.Carried))
	for _, c := range view.Carried {
		rows = append(rows, carried{Item: c.Item, DayLabel: c.DayLabel})
	}
	items := view.Items
	if items == nil {
		items = []store.Item{}
	}
	return map[string]any{
		"day": map[string]any{
			"key": view.Day.Key, "label": view.Day.Label, "weekday": view.Day.Weekday,
			"lunar": view.Day.Lunar.Label,
		},
		"items":       items,
		"total":       view.Total,
		"done":        view.Done,
		"carried":     rows,
		"auto_carry":  view.AutoCarry,
		"board_limit": view.BoardLimit,
		"weather":     view.WeatherLine,
		"preview_id":  view.PreviewID,
	}, nil
}

func (s *Server) buildHabitsPayload(ctx context.Context, t *tenantHandle, includeArchived bool) (map[string]any, error) {
	todayKey, _ := s.localTodayKeyFor(ctx, t.st)
	groups, err := t.st.ListHabitGroups(ctx)
	if err != nil {
		return nil, err
	}
	habits, err := t.st.ListHabits(ctx, todayKey, includeArchived)
	if err != nil {
		return nil, err
	}
	timers, err := t.st.ListActiveHabitTimers(ctx)
	if err != nil {
		return nil, err
	}
	if groups == nil {
		groups = []store.HabitGroup{}
	}
	if habits == nil {
		habits = []store.Habit{}
	}
	if timers == nil {
		timers = []store.HabitTimer{}
	}
	return map[string]any{
		"today":         todayKey,
		"groups":        groups,
		"habits":        habits,
		"active_timers": timers,
	}, nil
}

func (s *Server) buildDaysPayload(ctx context.Context, t *tenantHandle) (map[string]any, error) {
	todayKey, _ := s.localTodayKeyFor(ctx, t.st)
	events, err := t.st.ListDayEvents(ctx, todayKey)
	if err != nil {
		return nil, err
	}
	if events == nil {
		events = []store.DayEvent{}
	}
	return map[string]any{
		"today":  todayKey,
		"events": events,
	}, nil
}

func (s *Server) buildDevicesPayload(ctx context.Context, t *tenantHandle) (map[string]any, error) {
	devices, err := t.svc.Devices(ctx)
	if err != nil {
		return nil, err
	}
	if devices == nil {
		devices = []DeviceView{}
	}
	return map[string]any{"devices": devices}, nil
}

func (s *Server) buildSettingsPayload(ctx context.Context, t *tenantHandle) (map[string]any, error) {
	st, err := t.svc.Settings(ctx)
	if err != nil {
		return nil, err
	}
	normalizeUIStyleSettings(st)
	zone := displayTimezone(st["timezone"])
	proxySummary := ""
	dataNote := ""
	if t.user.Role == store.RoleAdmin {
		proxySummary = s.proxySettingsSummary(ctx)
		dataNote = s.cfg.Paths.DataNote
	}
	return map[string]any{
		"settings":      st,
		"zones":         zoneChoices(zone),
		"proxy_summary": proxySummary,
		"weather":       t.svc.WeatherStatus(ctx),
		"data_note":     dataNote,
	}, nil
}

func (s *Server) buildAccountPayload(ctx context.Context, t *tenantHandle) (map[string]any, error) {
	st, err := t.svc.RawSettings(ctx)
	if err != nil {
		return nil, err
	}
	return map[string]any{
		"user_id":      t.user.ID,
		"username":     t.user.Username,
		"display_name": t.user.DisplayName,
		"role":         t.user.Role,
		"is_admin":     t.user.Role == store.RoleAdmin,
		"theme":        themeValue(st["theme"]),
		"language":     i18n.Normalize(st["language"]),
		"has_password": t.user.PasswordHash != "",
	}, nil
}

// reqLang resolves the effective UI language ("zh" or "en") using:
// logged-in explicit setting > today_lang cookie > Accept-Language > "zh".
func (s *Server) reqLang(r *http.Request, t *tenantHandle) string {
	setting := ""
	if t != nil && t.st != nil {
		if r != nil {
			if raw, err := t.st.Setting(r.Context(), "language"); err == nil {
				norm := i18n.Normalize(raw)
				if norm == i18n.LangZH || norm == i18n.LangEN {
					setting = norm
				}
			}
		} else if raw, err := t.st.Setting(context.Background(), "language"); err == nil {
			norm := i18n.Normalize(raw)
			if norm == i18n.LangZH || norm == i18n.LangEN {
				setting = norm
			}
		}
	}
	if setting == "" && r != nil {
		if c, err := r.Cookie("today_lang"); err == nil {
			norm := i18n.Normalize(c.Value)
			if norm == i18n.LangZH || norm == i18n.LangEN {
				setting = norm
			}
		}
	}
	accept := ""
	if r != nil {
		accept = r.Header.Get("Accept-Language")
	}
	return i18n.Resolve(setting, accept)
}

// apiBootstrap aggregates the 9 initial page-load payloads concurrently over
// the read-only WAL pool in a single HTTP round trip.
func (s *Server) apiBootstrap(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	t := s.tenantFor(r)
	hint := apiHint(r)
	todayKey, _ := s.localTodayKeyFor(ctx, t.st)

	var (
		todayData    map[string]any
		countsData   store.SidebarCounts
		categories   []store.Category
		tags         []store.Tag
		habitsData   map[string]any
		daysData     map[string]any
		subsData     map[string]any
		devicesData  map[string]any
		settingsData map[string]any
		accountData  map[string]any
		focusData    *FocusSession

		errMu    sync.Mutex
		firstErr string
		wg       sync.WaitGroup
	)
	recordErr := func(msg string) {
		errMu.Lock()
		if firstErr == "" {
			firstErr = msg
		}
		errMu.Unlock()
	}

	wg.Add(11)
	go func() {
		defer wg.Done()
		var err error
		if subsData, err = s.buildSubscriptionsPayload(ctx, t); err != nil {
			recordErr("订阅列表读取失败")
		}
	}()
	go func() {
		defer wg.Done()
		focusData = s.loadFocusSession(ctx, t.st, s.clock())
	}()
	go func() {
		defer wg.Done()
		var err error
		if todayData, err = s.buildTodayPayload(ctx, t, hint); err != nil {
			recordErr("今日数据读取失败")
		}
	}()
	go func() {
		defer wg.Done()
		var err error
		if countsData, err = t.st.ComputeSidebarCounts(ctx, todayKey); err != nil {
			recordErr("计数读取失败")
		}
	}()
	go func() {
		defer wg.Done()
		var err error
		if categories, err = t.st.Categories(ctx); err != nil {
			recordErr("分类读取失败")
		} else if categories == nil {
			categories = []store.Category{}
		}
	}()
	go func() {
		defer wg.Done()
		var err error
		if tags, err = t.st.Tags(ctx); err != nil {
			recordErr("标签读取失败")
		} else if tags == nil {
			tags = []store.Tag{}
		}
	}()
	go func() {
		defer wg.Done()
		var err error
		if habitsData, err = s.buildHabitsPayload(ctx, t, false); err != nil {
			recordErr("习惯列表读取失败")
		}
	}()
	go func() {
		defer wg.Done()
		var err error
		if daysData, err = s.buildDaysPayload(ctx, t); err != nil {
			recordErr("日子列表读取失败")
		}
	}()
	go func() {
		defer wg.Done()
		var err error
		if devicesData, err = s.buildDevicesPayload(ctx, t); err != nil {
			recordErr("设备列表读取失败")
		}
	}()
	go func() {
		defer wg.Done()
		var err error
		if settingsData, err = s.buildSettingsPayload(ctx, t); err != nil {
			recordErr("设置读取失败")
		}
	}()
	go func() {
		defer wg.Done()
		var err error
		if accountData, err = s.buildAccountPayload(ctx, t); err != nil {
			recordErr("账号信息读取失败")
		}
	}()
	wg.Wait()

	if firstErr != "" {
		writeAPIError(w, http.StatusInternalServerError, firstErr)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"today":      todayData,
		"counts":     countsData,
		"categories": categories,
		"tags":       tags,
		"habits":     habitsData,
		"days":          daysData,
		"subscriptions": subsData,
		"devices":       devicesData,
		"settings":   settingsData,
		"account":    accountData,
		"focus":      focusData,
	})
}

func etagEligiblePath(p string) bool {
	switch p {
	case "/api/v2/bootstrap",
		"/api/v2/today",
		"/api/v2/counts",
		"/api/v2/categories",
		"/api/v2/tags",
		"/api/v2/habits",
		"/api/v2/days",
		"/api/v2/subscriptions",
		"/api/v2/timeline",
		"/api/v2/settings",
		"/api/v2/inbox",
		"/api/v2/upcoming",
		"/api/v2/matrix",
		"/api/v2/calendar",
		"/api/v2/stats",
		"/api/v2/history",
		"/api/v2/trash",
		"/api/v2/account":
		return true
	}
	return false
}

func (s *Server) computeAPIETag(r *http.Request, t *tenantHandle) string {
	h := fnv.New64a()
	todayKey, _ := s.localTodayKeyFor(r.Context(), t.st)
	var weatherStamp uint64
	if s.weather != nil {
		weatherStamp = s.weather.Stamp()
	}
	_, _ = fmt.Fprintf(h, "%s|%d|%d|%d|%d|%d|%s|%s|",
		t.user.ID,
		t.user.TokenVersion,
		t.user.UpdatedAt.UnixNano(),
		t.st.Rev(),
		s.sharedRev.Load(),
		weatherStamp,
		todayKey,
		s.reqLang(r, t),
	)
	_, _ = io.WriteString(h, r.URL.RequestURI())
	return fmt.Sprintf(`W/"%x"`, h.Sum64())
}

func apiIfNoneMatch(header, etag string) bool {
	if header == "" || etag == "" {
		return false
	}
	norm := strings.TrimPrefix(etag, "W/")
	for _, part := range strings.Split(header, ",") {
		cand := strings.TrimSpace(part)
		if cand == "*" || cand == etag || strings.TrimPrefix(cand, "W/") == norm {
			return true
		}
	}
	return false
}

const (
	apiCacheMaxEntries = 64
	apiCacheMaxBytes   = 512 * 1024
)

type apiCacheEntry struct {
	raw       []byte
	gz        []byte
	ct        string
	createdAt time.Time
}

type apiCacheRecorder struct {
	http.ResponseWriter
	buf       bytes.Buffer
	status    int
	wroteHead bool
	overflow  bool
	handlerCE string
}

func newAPICacheRecorder(w http.ResponseWriter) *apiCacheRecorder {
	return &apiCacheRecorder{
		ResponseWriter: w,
		status:         http.StatusOK,
	}
}

func (r *apiCacheRecorder) WriteHeader(code int) {
	if !r.wroteHead {
		r.status = code
		r.wroteHead = true
		r.handlerCE = r.Header().Get("Content-Encoding")
	}
	r.ResponseWriter.WriteHeader(code)
}

func (r *apiCacheRecorder) Write(p []byte) (int, error) {
	if !r.wroteHead {
		r.status = http.StatusOK
		r.wroteHead = true
		r.handlerCE = r.Header().Get("Content-Encoding")
	}
	if !r.overflow {
		if r.buf.Len()+len(p) <= apiCacheMaxBytes {
			_, _ = r.buf.Write(p)
		} else {
			r.overflow = true
			r.buf.Reset()
		}
	}
	return r.ResponseWriter.Write(p)
}

func (s *Server) getAPICache(etag string) (apiCacheEntry, bool) {
	s.apiCacheMu.RLock()
	entry, ok := s.apiCache[etag]
	s.apiCacheMu.RUnlock()
	return entry, ok
}

func (s *Server) putAPICache(etag string, rec *apiCacheRecorder) {
	if rec == nil || rec.overflow || rec.status != http.StatusOK || rec.buf.Len() == 0 {
		return
	}
	if rec.handlerCE != "" {
		return
	}
	ct := rec.Header().Get("Content-Type")
	if ct != "" && !isCompressibleContentType(ct) {
		return
	}
	raw := append([]byte(nil), rec.buf.Bytes()...)
	var gzBytes []byte
	if len(raw) >= gzipMinBytes {
		var gzBuf bytes.Buffer
		gw := gzipWriterPool.Get().(*gzip.Writer)
		gw.Reset(&gzBuf)
		_, err1 := gw.Write(raw)
		err2 := gw.Close()
		gzipWriterPool.Put(gw)
		if err1 == nil && err2 == nil && gzBuf.Len() < len(raw) {
			gzBytes = gzBuf.Bytes()
		}
	}
	entry := apiCacheEntry{
		raw:       raw,
		gz:        gzBytes,
		ct:        ct,
		createdAt: time.Now(),
	}
	s.apiCacheMu.Lock()
	if s.apiCache == nil {
		s.apiCache = make(map[string]apiCacheEntry, apiCacheMaxEntries)
	}
	if _, exists := s.apiCache[etag]; !exists && len(s.apiCache) >= apiCacheMaxEntries {
		var oldestKey string
		var oldestAt time.Time
		first := true
		for k, v := range s.apiCache {
			if first || v.createdAt.Before(oldestAt) {
				oldestKey = k
				oldestAt = v.createdAt
				first = false
			}
		}
		if oldestKey != "" {
			delete(s.apiCache, oldestKey)
		}
	}
	s.apiCache[etag] = entry
	s.apiCacheMu.Unlock()
}

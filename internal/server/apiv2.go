package server

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"today/internal/store"
)

// The /api/v2 JSON API is the React page's whole world: every rule lives in
// Service, this file only translates between JSON and Go values.
//
// The rules of the road:
//   - every route needs a session cookie (these are the person's own rows);
//   - every write must pass checkWriteOrigin, like the HTML forms;
//   - errors are {"error": "..."} with a Chinese message the UI can show
//     as-is, never an internal error string.

// apiError is the one shape every failure takes.
type apiError struct {
	Error string `json:"error"`
}

// explain turns an internal error into a sentence the page may show.
//
// The API never returns an internal error string: those carry
// paths, SQL and driver messages, and this API answers any remote visitor with
// the password as readily as it answers the Mac. Anything the person can act
// on is already phrased as Chinese text and passes through; the rest is
// logged and replaced.
func (s *Server) explain(err error, fallback string) string {
	if err == nil {
		return fallback
	}
	msg := err.Error()
	if isUserFacing(msg) {
		return msg
	}
	if s.log != nil {
		s.log.Printf("api: %v", err)
	}
	return fallback
}

// isUserFacing reports whether an error is a sentence written for the person
// rather than something a library produced.
//
// The rule is deliberately narrow: a message we wrote contains Han characters
// and no colon-prefixed package name ("store:", "sql:", "http:"). That keeps a
// driver error from slipping through just because it happens to start with a
// capital letter.
func isUserFacing(msg string) bool {
	if msg == "" || strings.Contains(msg, ":") {
		return false
	}
	for _, r := range msg {
		if r >= 0x4E00 && r <= 0x9FFF {
			return true
		}
	}
	return false
}

func writeAPIError(w http.ResponseWriter, code int, msg string) {
	writeJSON(w, code, apiError{Error: msg})
}

// decodeJSON reads one JSON body and rejects anything else, so a form post
// cannot slip through the JSON routes by accident.
func decodeJSON(w http.ResponseWriter, r *http.Request, dst any) bool {
	if ct := r.Header.Get("Content-Type"); !strings.HasPrefix(ct, "application/json") {
		writeAPIError(w, http.StatusUnsupportedMediaType, "请用 JSON 提交")
		return false
	}
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20))
	if err := dec.Decode(dst); err != nil {
		writeAPIError(w, http.StatusBadRequest, "请求内容看不懂")
		return false
	}
	return true
}

func (s *Server) routesV2() {
	m := s.mux
	s.registerOrganizeAPI(m)
	s.registerTasksAPI(m)
	s.registerDaysAPI(m)
	s.registerSubscriptionsAPI(m)
	s.registerTimelineAPI(m)
	s.registerHabitsAPI(m)
	s.registerManageAPI(m)
	s.registerUpdateAPI(m)
	s.registerAdminAPI(m)
	m.HandleFunc("POST /api/v2/auth/token", s.handleAuthToken)
	m.HandleFunc("POST /api/v2/auth/handoff", s.requireSession(s.handleCreateHandoff))
	m.HandleFunc("GET /api/v2/day", s.requireSession(s.apiDay))
	m.HandleFunc("GET /api/v2/today", s.requireSession(s.apiToday))
	m.HandleFunc("GET /api/v2/bootstrap", s.requireSession(s.apiBootstrap))
	m.HandleFunc("GET /api/v2/items", s.requireSession(s.apiItems))
	m.HandleFunc("POST /api/v2/items", s.requireSession(s.apiItemCreate))
	m.HandleFunc("GET /api/v2/items/{id}", s.requireSession(s.apiItemGet))
	m.HandleFunc("PATCH /api/v2/items/{id}", s.requireSession(s.apiItemPatch))
	m.HandleFunc("DELETE /api/v2/items/{id}", s.requireSession(s.apiItemDelete))
	m.HandleFunc("POST /api/v2/items/{id}/restore", s.requireSession(s.apiItemRestore))
	m.HandleFunc("POST /api/v2/items/{id}/status", s.requireSession(s.apiItemStatus))
	m.HandleFunc("POST /api/v2/items/carry", s.requireSession(s.apiCarry))
	m.HandleFunc("POST /api/v2/items/uncarry", s.requireSession(s.apiUncarry))
	m.HandleFunc("POST /api/v2/items/reorder", s.requireSession(s.apiReorder))
	m.HandleFunc("POST /api/v2/parse", s.requireSession(s.apiParse))
	m.HandleFunc("GET /api/v2/upcoming", s.requireSession(s.apiUpcoming))
	m.HandleFunc("GET /api/v2/history", s.requireSession(s.apiHistory))
	m.HandleFunc("GET /api/v2/search", s.requireSession(s.apiSearch))
	m.HandleFunc("GET /api/v2/stats", s.requireSession(s.apiStats))
	m.HandleFunc("GET /api/v2/counts", s.requireSession(s.apiCounts))
	m.HandleFunc("GET /api/v2/devices", s.requireSession(s.apiDevices))
	m.HandleFunc("POST /api/v2/devices/{id}/refresh", s.requireSession(s.apiDeviceRefresh))
	m.HandleFunc("POST /api/v2/devices/{id}/preview-sound", s.requireSession(s.apiDevicePreviewSound))
	m.HandleFunc("GET /api/v2/settings", s.requireSession(s.apiSettingsGet))
	m.HandleFunc("PATCH /api/v2/settings", s.requireSession(s.apiSettingsPatch))
	m.HandleFunc("GET /api/v2/weather", s.requireSession(s.apiWeather))
	m.HandleFunc("GET /api/v2/account", s.requireSession(s.apiAccountGet))
	m.HandleFunc("PATCH /api/v2/account", s.requireSession(s.apiAccountPatch))
	m.HandleFunc("GET /api/v2/account/export", s.requireSession(s.apiAccountExport))
	m.HandleFunc("POST /api/v2/account/logout", s.requireSession(s.apiLogout))
	m.HandleFunc("POST /api/v2/account/password", s.requireSession(s.apiPassword))
	m.HandleFunc("POST /api/v2/account/logout-all", s.requireSession(s.apiLogoutAll))
	m.HandleFunc("PUT /api/v2/account/theme", s.requireSession(s.apiTheme))

	// Moving the listener, backups, restoring the database, minting a device
	// token and flashing firmware used to be form posts here. They are gone
	// from HTTP on purpose: the browser cannot prove it is the person at the
	// Mac, and a remote visitor with the password could otherwise restore an
	// old database or push an image onto every board. The app's mygo bindings
	// call the same Server methods directly.

	// Anything else under the API prefix is a 404 in JSON, not the SPA: a
	// fetch that guesses a route must not receive a page of HTML.
	for _, method := range []string{"GET", "POST", "PUT", "PATCH", "DELETE"} {
		m.HandleFunc(method+" /api/v2/", s.requireSession(s.apiNotFound))
	}
}

// webWritableSettings is an explicit allowlist of safe business settings that
// the web app and Mac remote mode may update via PATCH /api/v2/settings.
// Sensitive/host-only keys (auth_*, vapid_private_key, open_at_login, proxy_*,
// update_*, backup_icloud, localnet_*, firmware_*, push_*) remain strictly refused.
var webWritableSettings = map[string]bool{
	"theme":                true,
	"language":             true,
	"color_blind":          true,
	"ui_style":             true,
	"ui_style_light":       true,
	"ui_style_dark":        true,
	"board_theme":          true,
	"timezone":             true,
	"weather_city":         true,
	"weather_api_key":      true,
	"amap_weather_key":     true,
	"weather_amap_enabled": true,
	"weather_api_enabled":  true,
	"weather_ip_fallback":  true,
	"auto_carry":           true,
	"night_off":            true,
	"night_start":          true,
	"night_end":            true,
	"sound_volume":         true,
	"sound_keys":           true,
	"sound_alarm":          true,
	"alarm_lead_minutes":   true,
	"backup_keep_days":     true,
	"trash_keep_days":      true,
	"badge_mode":           true,
}

// webWritable reports whether a browser may write this setting.
func webWritable(key string) bool { return webWritableSettings[key] }

// apiNotFound answers an unknown /api/v2 path in the shape every other API
// failure takes.
func (s *Server) apiNotFound(w http.ResponseWriter, r *http.Request) {
	writeAPIError(w, http.StatusNotFound, "没有这个接口")
}

// apiHint turns a request into what the rules need to know about the caller.
func apiHint(r *http.Request) Hint {
	return Hint{IP: clientIP(r)}
}

// apiDayPayload is the header block every page starts with.
type apiDayPayload struct {
	Key      string `json:"key"`
	Label    string `json:"label"`
	Weekday  string `json:"weekday"`
	Lunar    string `json:"lunar"`
	LunarTag string `json:"lunar_tag"`
	Progress string `json:"progress"`
	Total    int    `json:"total"`
	Done     int    `json:"done"`
	Weather  string `json:"weather"`
}

func (s *Server) apiDay(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	view, err := s.tenantFor(r).svc.Today(ctx, apiHint(r))
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "数据库读取失败")
		return
	}
	day, _, err := s.tenantFor(r).svc.day(ctx)
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "时区读取失败")
		return
	}
	writeJSON(w, http.StatusOK, apiDayPayload{
		Key: day.Key, Label: day.Label, Weekday: day.Weekday,
		Lunar: day.Lunar.Label, LunarTag: day.Lunar.Tag,
		Progress: progressText(view.Done, view.Total), Total: view.Total, Done: view.Done,
		Weather: view.WeatherLine,
	})
}

// apiToday is the Today page in one response: the day, its rows, the
// leftovers waiting to be carried, and the boards worth previewing.
func (s *Server) apiToday(w http.ResponseWriter, r *http.Request) {
	payload, err := s.buildTodayPayload(r.Context(), s.tenantFor(r), apiHint(r))
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "数据库读取失败")
		return
	}
	writeJSON(w, http.StatusOK, payload)
}

// apiItems lists rows: ?view=today (default) is the day, ?view=all is the
// management list, ?view=done folds the finished ones in.
func (s *Server) apiItems(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	switch r.URL.Query().Get("view") {
	case "all":
		items, err := s.tenantFor(r).svc.AllItems(ctx, 0)
		if err != nil {
			writeAPIError(w, http.StatusInternalServerError, "数据库读取失败")
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"items": items})
	default:
		view, err := s.tenantFor(r).svc.Today(ctx, apiHint(r))
		if err != nil {
			writeAPIError(w, http.StatusInternalServerError, "数据库读取失败")
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"items": view.Items, "total": view.Total, "done": view.Done,
			"day": view.Day.Key,
		})
	}
}

// apiItemBody is the JSON a create or a patch carries. Pointers on the patch
// keep "absent" and "clear" different.
type apiItemBody struct {
	CategoryID  *string   `json:"category_id"`
	Title       *string   `json:"title"`
	Description *string   `json:"description"`
	Date        *string   `json:"date"`
	Time        *string   `json:"time"`
	RRule       *string   `json:"rrule"`
	Raw         *string   `json:"raw"`
	Parsed      *bool     `json:"parsed"`
	Status      *string   `json:"status"`
	Pinned      *bool     `json:"pinned"`
	AllDay      *bool     `json:"all_day"`
	SeriesScope *string   `json:"series_scope"`
	Priority    *int      `json:"priority"`
	Urgent      *bool     `json:"urgent"`
	Important   *bool     `json:"important"`
	Inbox       *bool     `json:"inbox"`
	ReminderAt  *string   `json:"reminder_at"`
	Tags        *[]string `json:"tags"`
}

func deref(p *string) string {
	if p == nil {
		return ""
	}
	return *p
}

func derefBool(p *bool) bool {
	return p != nil && *p
}

func derefInt(p *int) int {
	if p == nil {
		return 0
	}
	return *p
}

func (s *Server) apiItemCreate(w http.ResponseWriter, r *http.Request) {
	var body apiItemBody
	if !decodeJSON(w, r, &body) {
		return
	}
	in := ItemInput{
		CategoryID:  deref(body.CategoryID),
		Title:       deref(body.Title),
		Description: deref(body.Description),
		Date:        deref(body.Date),
		Time:        deref(body.Time),
		RRule:       deref(body.RRule),
		Raw:         deref(body.Raw),
		Parsed:      derefBool(body.Parsed),
		Priority:    derefInt(body.Priority),
		Urgent:      derefBool(body.Urgent),
		Important:   derefBool(body.Important),
		Inbox:       derefBool(body.Inbox),
		ReminderAt:  deref(body.ReminderAt),
	}
	if body.Tags != nil {
		in.Tags = *body.Tags
	}
	item, err := s.tenantFor(r).svc.CreateItem(r.Context(), in)
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, s.explain(err, "没能添加这条事项"))
		return
	}
	writeJSON(w, http.StatusCreated, item)
}

func (s *Server) apiItemGet(w http.ResponseWriter, r *http.Request) {
	item, err := s.tenantFor(r).svc.Item(r.Context(), r.PathValue("id"))
	if errors.Is(err, store.ErrNotFound) {
		writeAPIError(w, http.StatusNotFound, "这条事项不在了")
		return
	}
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "数据库读取失败")
		return
	}
	writeJSON(w, http.StatusOK, item)
}

func (s *Server) apiItemPatch(w http.ResponseWriter, r *http.Request) {
	var body apiItemBody
	if !decodeJSON(w, r, &body) {
		return
	}
	p := store.Patch{
		CategoryID: body.CategoryID,
		Title:      body.Title, Description: body.Description,
		Status: body.Status, Pinned: body.Pinned, AllDay: body.AllDay,
		RRule: body.RRule, Priority: body.Priority, Urgent: body.Urgent,
		Important: body.Important, Inbox: body.Inbox, TagIDs: body.Tags,
	}
	if body.ReminderAt != nil {
		rem := strings.TrimSpace(*body.ReminderAt)
		if rem != "" {
			t, err := parseReminderTime(rem)
			if err != nil {
				writeAPIError(w, http.StatusBadRequest, err.Error())
				return
			}
			rem = t.Format(time.RFC3339Nano)
		}
		p.ReminderAt = &rem
	}
	id := r.PathValue("id")
	before, err := s.tenantFor(r).svc.Item(r.Context(), id)
	if errors.Is(err, store.ErrNotFound) {
		writeAPIError(w, http.StatusNotFound, "这条事项不在了")
		return
	}
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "数据库读取失败")
		return
	}
	var previousClock string
	if body.Date != nil || body.Time != nil {
		day, loc, err := s.tenantFor(r).svc.day(r.Context())
		if err != nil {
			writeAPIError(w, http.StatusInternalServerError, "时区读取失败")
			return
		}
		previousClock = clockOf(before, loc)
		// A missing field stays unchanged. An explicit empty time means all day.
		date, clock := before.DateLocal, previousClock
		targetInbox := before.Inbox
		if body.Inbox != nil {
			targetInbox = *body.Inbox
		}
		if body.Date != nil {
			date = *body.Date
			if date == "" && !targetInbox {
				date = day.Key
			}
		}
		if body.Time != nil {
			clock = *body.Time
		}
		starts := ""
		allDay := clock == ""
		if date == "" && targetInbox {
			allDay = true
			starts = ""
		} else if allDay {
			if _, err := time.Parse(store.DateLayout, date); err != nil {
				writeAPIError(w, http.StatusBadRequest, "请填写正确的日期")
				return
			}
			if (body.RRule == nil && before.RRule != "") || deref(body.RRule) != "" {
				writeAPIError(w, http.StatusBadRequest, "请为重复事项选择时间")
				return
			}
		} else {
			t, err := parseLocalTime(date, clock, loc)
			if err != nil {
				writeAPIError(w, http.StatusBadRequest, err.Error())
				return
			}
			starts = t.Format(time.RFC3339)
		}
		p.StartsAt, p.DateLocal, p.AllDay = &starts, &date, &allDay
	}
	item, err := s.tenantFor(r).svc.PatchItem(r.Context(), id, p)
	if errors.Is(err, store.ErrNotFound) {
		writeAPIError(w, http.StatusNotFound, "这条事项不在了")
		return
	}
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, s.explain(err, "没能保存这条事项"))
		return
	}
	out := map[string]any{"item": item}
	if p.Status != nil && before.Status != item.Status {
		// A tick: the UI shows a toast and posts the old status back.
		out["undo"] = undoOf(http.MethodPost, "/api/v2/items/"+item.ID+"/status",
			map[string]string{"status": before.Status})
	} else {
		// A pin or a move: hand back the few fields that changed, so the
		// same PATCH can undo itself without the toast reconstructing it.
		back := map[string]any{}
		if p.Pinned != nil && *p.Pinned != before.Pinned {
			back["pinned"] = before.Pinned
		}
		if p.DateLocal != nil && item.DateLocal != before.DateLocal && before.RRule == "" && item.RRule == "" {
			back["date"] = before.DateLocal
			back["time"] = previousClock
		}
		if len(back) > 0 {
			out["undo"] = undoOf(http.MethodPatch, "/api/v2/items/"+item.ID, back)
		}
	}
	writeJSON(w, http.StatusOK, out)
}

// undoOf is the shape every undo takes: the method, the path, and the body to
// send. The page never invents a URL, it replays what it was handed.
func undoOf(method, path string, body any) map[string]any {
	out := map[string]any{"method": method, "path": path}
	if body != nil {
		out["body"] = body
	}
	return out
}

// clockOf renders an item's start as the wall clock the drawer edits
// ("10:30"), or "" when it has no time. The day's own zone is the one the
// person sees, so the undo restores the same "10:30" they were looking at.
func clockOf(it store.Item, loc *time.Location) string {
	if it.StartsAt == nil || loc == nil {
		return ""
	}
	return it.StartsAt.In(loc).Format("15:04")
}

func (s *Server) apiItemDelete(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if err := s.tenantFor(r).svc.Delete(r.Context(), id); errors.Is(err, store.ErrNotFound) {
		writeAPIError(w, http.StatusNotFound, "这条事项不在了")
		return
	} else if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "删除失败")
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{
		"undo": "/api/v2/items/" + id + "/restore",
	})
}

func (s *Server) apiItemRestore(w http.ResponseWriter, r *http.Request) {
	item, err := s.tenantFor(r).svc.Restore(r.Context(), r.PathValue("id"))
	if errors.Is(err, store.ErrNotFound) {
		writeAPIError(w, http.StatusNotFound, "这条事项不在了")
		return
	}
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "恢复失败")
		return
	}
	writeJSON(w, http.StatusOK, item)
}

func (s *Server) apiItemStatus(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Status string `json:"status"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	switch body.Status {
	case store.StatusOpen, store.StatusDone, store.StatusCancelled:
	default:
		writeAPIError(w, http.StatusBadRequest, "状态只能是 open、done 或 cancelled")
		return
	}
	item, err := s.tenantFor(r).svc.SetStatus(r.Context(), r.PathValue("id"), body.Status)
	if errors.Is(err, store.ErrNotFound) {
		writeAPIError(w, http.StatusNotFound, "这条事项不在了")
		return
	}
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "保存失败")
		return
	}
	writeJSON(w, http.StatusOK, item)
}

func (s *Server) apiCarry(w http.ResponseWriter, r *http.Request) {
	var body struct {
		IDs []string `json:"ids"`
		All bool     `json:"all"`
	}
	if r.ContentLength > 0 && !decodeJSON(w, r, &body) {
		return
	}
	res, err := s.tenantFor(r).svc.Carry(r.Context(), body.IDs, body.All)
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "顺延失败")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"moved": res.Moved, "skipped": res.Skipped,
		"undo": map[string]string{"method": "POST", "path": "/api/v2/items/uncarry"},
	})
}

func (s *Server) apiUncarry(w http.ResponseWriter, r *http.Request) {
	var body struct {
		IDs []string `json:"ids"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	n, err := s.tenantFor(r).svc.Uncarry(r.Context(), body.IDs)
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "撤销失败")
		return
	}
	writeJSON(w, http.StatusOK, map[string]int{"moved": n})
}

func (s *Server) apiReorder(w http.ResponseWriter, r *http.Request) {
	var body struct {
		IDs []string `json:"ids"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	if len(body.IDs) == 0 {
		writeAPIError(w, http.StatusBadRequest, "没有要排序的事项")
		return
	}
	if err := s.tenantFor(r).svc.Reorder(r.Context(), body.IDs); err != nil {
		writeAPIError(w, http.StatusInternalServerError, "排序失败")
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"result": "ok"})
}

func (s *Server) apiParse(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Raw string `json:"raw"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	got, err := s.tenantFor(r).svc.Parse(r.Context(), body.Raw)
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "时区读取失败")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"title": got.Title, "date": got.Date, "time": got.Time, "rrule": got.RRule,
		"category": got.Category, "priority": got.Priority,
		"important": got.Important, "urgent": got.Urgent,
		"tags": quickAddTags(got),
	})
}

// quickAddTag is one recognised fragment, already phrased for the strip.
type quickAddTag struct {
	Kind  string `json:"kind"` // date | time | repeat | category | priority
	Label string `json:"label"`
	// Text is the slice of the draft the chip stands for, so the × can delete
	// exactly that: "10:30" and spoken Chinese half-past-ten parse to the same moment, so the old
	// date or time field cannot restore the original wording.
	Text string `json:"text"`
}

// quickAddTags phrases the parser's output the way the chip strip shows it.
// The UI can delete a chip by dropping the field it names.
func quickAddTags(q QuickAdd) []quickAddTag {
	out := make([]quickAddTag, 0, len(q.Fragments))
	text := make(map[string]string, len(q.Fragments))
	for _, f := range q.Fragments {
		if _, seen := text[f.Kind]; !seen {
			text[f.Kind] = f.Text
		}
	}
	if q.Date != "" {
		label := q.Date
		if t, err := parseDateLabel(q.Date); err == nil {
			label = t
		}
		out = append(out, quickAddTag{Kind: "date", Label: label, Text: text["date"]})
	}
	if q.Time != "" {
		out = append(out, quickAddTag{Kind: "time", Label: q.Time, Text: text["time"]})
	}
	if q.RRule != "" {
		out = append(out, quickAddTag{Kind: "repeat", Label: rruleLabel(q.RRule), Text: text["repeat"]})
	}
	if q.Category != "" {
		out = append(out, quickAddTag{Kind: "category", Label: "#" + q.Category, Text: text["category"]})
	}
	for _, f := range q.Fragments {
		if f.Kind == "priority" {
			out = append(out, quickAddTag{Kind: "priority", Label: f.Text, Text: f.Text})
		}
	}
	return out
}

func (s *Server) apiUpcoming(w http.ResponseWriter, r *http.Request) {
	groups, err := s.tenantFor(r).svc.Upcoming(r.Context())
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "数据库读取失败")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"groups": groups})
}

func (s *Server) apiHistory(w http.ResponseWriter, r *http.Request) {
	view, err := s.tenantFor(r).svc.History(r.Context())
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "数据库读取失败")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"groups": view.Groups, "past": view.Past,
		"done_this_week": view.DoneThisWeek, "done_last_week": view.DoneLastWeek,
	})
}

func (s *Server) apiSearch(w http.ResponseWriter, r *http.Request) {
	params := r.URL.Query()
	filter := store.SearchFilter{
		Text:       strings.TrimSpace(params.Get("q")),
		CategoryID: params.Get("category"),
		Status:     params.Get("status"),
		TagID:      strings.TrimSpace(params.Get("tag")),
	}
	if filter.Status != "" && filter.Status != store.StatusOpen && filter.Status != store.StatusDone && filter.Status != store.StatusCancelled {
		writeAPIError(w, http.StatusBadRequest, "无效的事项状态")
		return
	}
	if raw := params.Get("offset"); raw != "" {
		offset, err := strconv.Atoi(raw)
		if err != nil || offset < 0 {
			writeAPIError(w, http.StatusBadRequest, "无效的搜索位置")
			return
		}
		filter.Offset = offset
	}
	groups, more, err := s.tenantFor(r).svc.Search(r.Context(), filter)
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "搜索失败")
		return
	}
	if groups == nil {
		groups = []Group{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"groups": groups, "query": filter.Text, "more": more})
}

func (s *Server) apiDevices(w http.ResponseWriter, r *http.Request) {
	payload, err := s.buildDevicesPayload(r.Context(), s.tenantFor(r))
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "数据库读取失败")
		return
	}
	writeJSON(w, http.StatusOK, payload)
}

func (s *Server) apiDeviceRefresh(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	if id == "" {
		writeAPIError(w, http.StatusBadRequest, "缺少设备 id")
		return
	}
	t := s.tenantFor(r)
	if _, err := t.st.Device(r.Context(), id); errors.Is(err, store.ErrNotFound) {
		writeAPIError(w, http.StatusNotFound, "找不到这台设备")
		return
	} else if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "设备读取失败")
		return
	}
	t.svc.RefreshDevice(id)
	writeJSON(w, http.StatusOK, map[string]string{"result": "queued"})
}

func (s *Server) apiDevicePreviewSound(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	if id == "" {
		writeAPIError(w, http.StatusBadRequest, "缺少设备 id")
		return
	}
	t := s.tenantFor(r)
	if _, err := t.st.Device(r.Context(), id); errors.Is(err, store.ErrNotFound) {
		writeAPIError(w, http.StatusNotFound, "找不到这台设备")
		return
	} else if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "设备读取失败")
		return
	}
	s.RequestPreview(id)
	t.svc.RefreshDevice(id)
	writeJSON(w, http.StatusOK, map[string]string{"result": "queued"})
}

func (s *Server) apiStats(w http.ResponseWriter, r *http.Request) {
	t := s.tenantFor(r)
	todayKey, _ := s.localTodayKeyFor(r.Context(), t.st)
	rangeKind := r.URL.Query().Get("range")
	anchor := r.URL.Query().Get("anchor")
	payload, err := t.st.ComputeStats(r.Context(), rangeKind, anchor, todayKey)
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, s.explain(err, "统计数据读取失败"))
		return
	}
	writeJSON(w, http.StatusOK, payload)
}

func (s *Server) apiCounts(w http.ResponseWriter, r *http.Request) {
	t := s.tenantFor(r)
	todayKey, _ := s.localTodayKeyFor(r.Context(), t.st)
	counts, err := t.st.ComputeSidebarCounts(r.Context(), todayKey)
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "计数读取失败")
		return
	}
	writeJSON(w, http.StatusOK, counts)
}

func (s *Server) apiSettingsGet(w http.ResponseWriter, r *http.Request) {
	payload, err := s.buildSettingsPayload(r.Context(), s.tenantFor(r))
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "数据库读取失败")
		return
	}
	writeJSON(w, http.StatusOK, payload)
}

// apiSettingsPatch takes only known keys: an unknown name would be stored
// forever and read by nobody.
func (s *Server) apiSettingsPatch(w http.ResponseWriter, r *http.Request) {
	var body map[string]string
	if !decodeJSON(w, r, &body) {
		return
	}
	// Three passes, so the answer never depends on map order: an unknown name
	// is a 400, an existing name this caller may not write is a 403 whatever
	// the value, and only a setting the web page owns gets its value checked.
	for k := range body {
		if err := settingExists(k); err != nil {
			writeAPIError(w, http.StatusBadRequest, err.Error())
			return
		}
	}
	// Only what the web page actually owns. Everything else — the proxy, the
	// update feed, the firmware, iCloud, the tray — belongs to the
	// Mac app, and a browser may read it but never write it.
	for k := range body {
		if !webWritable(k) {
			writeAPIError(w, http.StatusForbidden, "这项设置只能在 Mac app 里改")
			return
		}
	}
	t := s.tenantFor(r)
	if t.user.Role != store.RoleAdmin {
		for k := range body {
			switch k {
			case "amap_weather_key", "weather_api_key", "weather_amap_enabled", "weather_api_enabled",
				"backup_keep_days", "backup_icloud":
				writeAPIError(w, http.StatusForbidden, "这项设置仅管理员可修改")
				return
			}
		}
	}
	diff := make(map[string]string, len(body))
	for k, v := range body {
		v = strings.TrimSpace(v)
		if err := checkSetting(k, v); err != nil {
			writeAPIError(w, http.StatusBadRequest, err.Error())
			return
		}
		diff[k] = normalizeSettingValue(k, v)
	}
	if len(diff) == 0 {
		writeAPIError(w, http.StatusBadRequest, "没有要改的设置")
		return
	}
	st, err := s.tenantFor(r).svc.UpdateSettings(r.Context(), diff)
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "保存失败")
		return
	}
	if _, changed := diff["backup_keep_days"]; changed {
		s.pruneBackups(r.Context())
	}
	if _, changed := diff["trash_keep_days"]; changed {
		if err := t.st.PurgeTrash(r.Context()); err != nil {
			s.log.Printf("server: purge trash: %v", err)
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"settings": st})
}

func (s *Server) apiWeather(w http.ResponseWriter, r *http.Request) {
	line, err := s.tenantFor(r).svc.WeatherLine(r.Context(), apiHint(r))
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "天气读取失败")
		return
	}
	st, _ := s.tenantFor(r).svc.RawSettings(r.Context())
	amapKey, weatherKey := weatherKeys(st)
	writeJSON(w, http.StatusOK, map[string]any{
		"line": line, "city": st["weather_city"],
		"key_set": amapKey != "" || weatherKey != "",
	})
}

// apiAccountGet is what the avatar menu needs: the theme and whether a
// password is set (nothing secret ever leaves).
func (s *Server) apiAccountGet(w http.ResponseWriter, r *http.Request) {
	payload, err := s.buildAccountPayload(r.Context(), s.tenantFor(r))
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "数据库读取失败")
		return
	}
	writeJSON(w, http.StatusOK, payload)
}

func (s *Server) apiPassword(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Current string `json:"current"`
		Next    string `json:"next"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	ctx := r.Context()
	t := s.tenantFor(r)
	var ok bool
	var err error
	if t.user.ID == store.OwnerUserID {
		ok, err = s.CheckPassword(ctx, body.Current)
		if err != nil {
			writeAPIError(w, http.StatusInternalServerError, "密码读取失败")
			return
		}
	} else {
		ok = t.user.PasswordHash != "" && verifyPassword(t.user.PasswordHash, body.Current)
	}
	if !ok {
		ip := clientIP(r)
		now := time.Now()
		if !s.limiter.allow(ip, now) {
			w.Header().Set("Retry-After", "60")
			writeAPIError(w, http.StatusTooManyRequests, "试得太多，请稍后再试")
			return
		}
		delay := s.limiter.fail(ip, now)
		s.sleep(delay)
		writeAPIError(w, http.StatusForbidden, "原密码不对")
		return
	}
	s.limiter.success(clientIP(r))
	if len([]rune(strings.TrimSpace(body.Next))) < MinPasswordLength {
		writeAPIError(w, http.StatusBadRequest, "新密码至少 8 位")
		return
	}
	if t.user.ID == store.OwnerUserID {
		if err := s.SetPassword(ctx, body.Next); err != nil {
			writeAPIError(w, http.StatusInternalServerError, "保存失败")
			return
		}
	} else {
		h, err := hashPassword(body.Next)
		if err != nil {
			writeAPIError(w, http.StatusInternalServerError, "保存失败")
			return
		}
		updated, err := s.st.UpdateUser(ctx, t.user.ID, store.UserPatch{PasswordHash: &h})
		if err != nil {
			writeAPIError(w, http.StatusInternalServerError, "保存失败")
			return
		}
		s.invalidateUserCache(t.user.ID)
		s.setSessionCookieForUser(w, r, updated)
	}
	writeJSON(w, http.StatusOK, map[string]string{"result": "ok"})
}

func (s *Server) apiAccountPatch(w http.ResponseWriter, r *http.Request) {
	var body struct {
		DisplayName *string `json:"display_name"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	t := s.tenantFor(r)
	if body.DisplayName != nil {
		name := strings.TrimSpace(*body.DisplayName)
		if len([]rune(name)) > 32 {
			writeAPIError(w, http.StatusBadRequest, "昵称最多 32 个字符")
			return
		}
		updated, err := s.st.UpdateUser(r.Context(), t.user.ID, store.UserPatch{DisplayName: &name})
		if err != nil {
			writeAPIError(w, http.StatusInternalServerError, "昵称保存失败")
			return
		}
		s.invalidateUserCache(t.user.ID)
		t.user = updated
	}
	st, err := t.svc.RawSettings(r.Context())
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "数据库读取失败")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"user_id":      t.user.ID,
		"username":     t.user.Username,
		"display_name": t.user.DisplayName,
		"role":         t.user.Role,
		"is_admin":     t.user.Role == store.RoleAdmin,
		"theme":        themeValue(st["theme"]),
		"has_password": t.user.PasswordHash != "",
	})
}

func (s *Server) apiLogout(w http.ResponseWriter, r *http.Request) {
	s.clearSessionCookie(w, r)
	writeJSON(w, http.StatusOK, map[string]string{"result": "ok"})
}

func (s *Server) apiAccountExport(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	t := s.tenantFor(r)
	todayKey, loc := s.localTodayKeyFor(ctx, t.st)
	items, err := t.st.AllItems(ctx, todayKey, 1000)
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "导出事项失败")
		return
	}
	categories, err := t.st.Categories(ctx)
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "导出分类失败")
		return
	}
	tags, err := t.st.Tags(ctx)
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "导出标签失败")
		return
	}
	days, err := t.st.ListDayEvents(ctx, todayKey)
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "导出倒数日失败")
		return
	}
	daysLogs, err := t.st.ListAllDayEventLogs(ctx, 10000)
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "导出时间节点历史失败")
		return
	}
	habits, err := t.st.ListHabits(ctx, todayKey, true)
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "导出打卡失败")
		return
	}
	habitLogs, err := t.st.ListHabitTimeline(ctx, 0, "", 10000)
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "导出打卡记录失败")
		return
	}
	subs, _, err := t.st.ListSubscriptions(ctx, todayKey)
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "导出订阅失败")
		return
	}
	subLogs, err := t.st.ListAllSubscriptionLogs(ctx)
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "导出续费历史失败")
		return
	}
	now := s.clock().In(loc)
	payload := map[string]any{
		"exported_at":       now.Format(time.RFC3339),
		"username":          t.user.Username,
		"display_name":      t.user.DisplayName,
		"items":             items,
		"categories":        categories,
		"tags":              tags,
		"days":              days,
		"days_logs":         daysLogs,
		"habits":            habits,
		"habit_logs":        habitLogs,
		"subscriptions":     subs,
		"subscription_logs": subLogs,
	}
	safeUser := t.user.Username
	if safeUser == "" {
		safeUser = t.user.ID
	}
	filename := fmt.Sprintf("today-%s-%s.json", safeUser, now.Format("20060102"))
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Content-Disposition", `attachment; filename="`+filename+`"`)
	w.Header().Set("Cache-Control", "no-store")
	enc := json.NewEncoder(w)
	enc.SetIndent("", "  ")
	_ = enc.Encode(payload)
}

func (s *Server) apiLogoutAll(w http.ResponseWriter, r *http.Request) {
	t := s.tenantFor(r)
	if err := s.st.BumpUserTokenVersion(r.Context(), t.user.ID); err != nil {
		writeAPIError(w, http.StatusInternalServerError, "保存失败")
		return
	}
	s.invalidateUserCache(t.user.ID)
	s.clearSessionCookie(w, r)
	writeJSON(w, http.StatusOK, map[string]string{"result": "ok"})
}

func (s *Server) apiTheme(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Theme string `json:"theme"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	switch body.Theme {
	case "system", "fixed", "light", "dark":
	default:
		writeAPIError(w, http.StatusBadRequest, "主题只能是 system、light 或 dark")
		return
	}
	if _, err := s.tenantFor(r).svc.UpdateSettings(r.Context(), map[string]string{"theme": body.Theme}); err != nil {
		writeAPIError(w, http.StatusInternalServerError, "保存失败")
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"theme": body.Theme})
}

// progressText is the "3/7" the header and the tray both show.
func progressText(done, total int) string {
	if total <= 0 {
		return "0/0"
	}
	return strconv.Itoa(done) + "/" + strconv.Itoa(total)
}

// themeValue normalises the stored theme: an unknown value means "system",
// so a half-migrated database does not leave a front end without a theme.
func themeValue(v string) string {
	switch strings.TrimSpace(v) {
	case "light", "dark":
		return strings.TrimSpace(v)
	default:
		return "system"
	}
}

// parseDateLabel phrases a date for a chip (e.g., month/day) and, when close,
// relative day labels. The chip strip stays consistent with the site's date labels.
func parseDateLabel(date string) (string, error) {
	t, err := time.ParseInLocation(store.DateLayout, date, time.Local)
	if err != nil {
		return "", err
	}
	return t.Format("1月2日"), nil
}

// rruleLabel phrases a repeat rule the way the chip shows it. The supported
// subset is small (daily, weekdays, weekly by day, monthly), so a table plus
// the BYDAY list covers it; anything else falls back to a generic repeat label.
func rruleLabel(expr string) string {
	up := strings.ToUpper(strings.TrimSpace(expr))
	if up == "" {
		return ""
	}
	var interval int
	if v := rruleNumber(up, "INTERVAL", 0); v > 0 {
		interval = v
	}
	days := repeatDayLabels(rruleByDay(up))
	switch {
	case strings.Contains(up, "FREQ=DAILY"):
		if interval > 1 {
			return "每隔 " + strconv.Itoa(interval) + " 天"
		}
		return "每天"
	case strings.Contains(up, "FREQ=WEEKLY"):
		if len(days) > 0 {
			if interval > 1 {
				return "每隔 " + strconv.Itoa(interval) + " 周 " + strings.Join(days, "")
			}
			return "每周" + strings.Join(days, "")
		}
		if interval > 1 {
			return "每隔 " + strconv.Itoa(interval) + " 周"
		}
		return "每周"
	case strings.Contains(up, "FREQ=MONTHLY"):
		if d := rruleNumber(up, "BYMONTHDAY", 0); d > 0 {
			return "每月 " + strconv.Itoa(d) + " 号"
		}
		if interval > 1 {
			return "每隔 " + strconv.Itoa(interval) + " 个月"
		}
		return "每月"
	}
	return "重复"
}

// repeatDayLabels turns BYDAY values into the single characters the chip
// strip can show (single-character Mon..Sun labels).
func repeatDayLabels(days []string) []string {
	names := map[string]string{"MO": "一", "TU": "二", "WE": "三", "TH": "四",
		"FR": "五", "SA": "六", "SU": "日"}
	out := make([]string, 0, len(days))
	for _, d := range days {
		if name, ok := names[strings.ToUpper(strings.TrimSpace(d))]; ok {
			out = append(out, name)
		}
	}
	return out
}

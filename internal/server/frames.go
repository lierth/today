package server

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"hash/crc32"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"today/internal/frame"
	"today/internal/i18n"
	"today/internal/store"
	"today/internal/weather"
)

// tokenHash is what the database stores for a device token.
func tokenHash(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

// newDeviceToken returns a fresh plaintext token. Only its hash is stored.
func newDeviceToken() string {
	return b64url(randomBytes(24))
}

func b64url(b []byte) string {
	return base64.RawURLEncoding.EncodeToString(b)
}

func (s *Server) authorizeDeviceTenant(r *http.Request, id string) (store.Device, *tenantHandle, bool) {
	t, err := s.tenantForDevice(r.Context(), id)
	if err != nil || t == nil {
		return store.Device{}, nil, false
	}
	d, err := t.st.Device(r.Context(), id)
	if err != nil || d.RevokedAt != nil || d.TokenHash == "" {
		return store.Device{}, nil, false
	}
	token := r.Header.Get("X-Device-Token")
	if token == "" {
		return store.Device{}, nil, false
	}
	if !hmac.Equal([]byte(tokenHash(token)), []byte(d.TokenHash)) {
		return store.Device{}, nil, false
	}
	return d, t, true
}

func (s *Server) authorizeDevice(r *http.Request, id string) (store.Device, bool) {
	d, _, ok := s.authorizeDeviceTenant(r, id)
	return d, ok
}

// ForceFullRefresh asks every device to repaint its cached frame. It is used
// after a server restart and when the host resumes from sleep; the flag rides
// in X-Refresh rather than the body so the ETag and 304 path stay intact.
func (s *Server) ForceFullRefresh() {
	s.refreshMu.Lock()
	s.refreshAll = true
	s.refreshDone = map[string]bool{}
	s.refreshMu.Unlock()
}

// ForceRefresh marks one device for a full repaint on its next poll. A test
// tone uses it so the board paints and rings now instead of waiting for the
// bitmap to change.
func (s *Server) ForceRefresh(deviceID string) {
	if deviceID == "" {
		return
	}
	s.refreshMu.Lock()
	if s.refreshOne == nil {
		s.refreshOne = make(map[string]bool)
	}
	s.refreshOne[deviceID] = true
	s.refreshMu.Unlock()
}

// RequestFactoryReset queues a one-shot reset for a device. The board consumes
// it on its next authenticated frame request, so an offline board can safely
// receive the request when it comes back online.
func (s *Server) RequestFactoryReset(ctx context.Context, deviceID string) error {
	if strings.TrimSpace(deviceID) == "" {
		return errors.New("缺设备 id")
	}
	if _, err := s.st.Device(ctx, deviceID); err != nil {
		return err
	}
	s.factoryResetMu.Lock()
	if s.factoryReset == nil {
		s.factoryReset = make(map[string]bool)
	}
	s.factoryReset[deviceID] = true
	s.factoryResetMu.Unlock()
	s.ForceRefresh(deviceID)
	return nil
}

func (s *Server) takeFactoryReset(deviceID string) bool {
	s.factoryResetMu.Lock()
	defer s.factoryResetMu.Unlock()
	if !s.factoryReset[deviceID] {
		return false
	}
	delete(s.factoryReset, deviceID)
	return true
}

func (s *Server) takeForcedRefresh(deviceID string) bool {
	s.refreshMu.Lock()
	defer s.refreshMu.Unlock()
	if s.refreshOne[deviceID] {
		delete(s.refreshOne, deviceID)
		return true
	}
	if !s.refreshAll || s.refreshDone[deviceID] {
		return false
	}
	s.refreshDone[deviceID] = true
	return true
}

const frameCacheMaxEntries = 64

type frameCacheEntry struct {
	key        string
	encoded    []byte
	etag       string
	fr         *frame.Frame
	pngByScale map[int][]byte
	createdAt  time.Time
}

func (s *Server) resolveFrameTheme(ctx context.Context, t *tenantHandle, r *http.Request) (deviceID, theme string) {
	if r != nil {
		deviceID = r.PathValue("id")
		if deviceID == "" {
			deviceID = strings.TrimSpace(r.URL.Query().Get("device_id"))
		}
		if q := strings.TrimSpace(r.URL.Query().Get("theme")); store.IsValidBoardTheme(q) {
			theme = q
		}
	}
	if theme == "" {
		if eff, err := t.st.EffectiveDeviceTheme(ctx, deviceID); err == nil {
			theme = eff
		}
	}
	return deviceID, theme
}

func (s *Server) frameCacheKey(t *tenantHandle, todayKey, lang, theme, deviceID string, cursor int) string {
	var weatherStamp uint64
	if s.weather != nil {
		weatherStamp = s.weather.Stamp()
	}
	return fmt.Sprintf("f|%s|%d|%d|%d|%s|%s|%s|%s|%d",
		t.user.ID,
		t.st.Rev(),
		s.sharedRev.Load(),
		weatherStamp,
		todayKey,
		lang,
		theme,
		deviceID,
		cursor,
	)
}

func frameETag(encoded []byte) string {
	// ETag describes the content, not the one-shot force_full control bit, so
	// a forced 200 is followed by a normal 304 instead of another full frame.
	etagBody := append([]byte(nil), encoded...)
	if len(etagBody) > 6 {
		etagBody[6] &^= frame.FlagForceFull
	}
	if len(etagBody) >= 4 {
		etagBody = etagBody[:len(etagBody)-4]
	}
	sum := sha256.Sum256(etagBody)
	return `"` + hex.EncodeToString(sum[:8]) + `"`
}

func withForceFullFlag(encoded []byte) []byte {
	out := append([]byte(nil), encoded...)
	if len(out) > 10 {
		out[6] |= frame.FlagForceFull
		crc := crc32.ChecksumIEEE(out[:len(out)-4])
		binary.BigEndian.PutUint32(out[len(out)-4:], crc)
	}
	return out
}

func (s *Server) getOrBuildFrame(ctx context.Context, t *tenantHandle, r *http.Request, now time.Time, cursor int, force bool) ([]byte, string, *frameCacheEntry, error) {
	deviceID, theme := s.resolveFrameTheme(ctx, t, r)
	todayKey := now.Format(store.DateLayout)
	lang := s.reqLang(r, t)
	key := s.frameCacheKey(t, todayKey, lang, theme, deviceID, cursor)

	s.frameCacheMu.RLock()
	entry, ok := s.frameCache[key]
	s.frameCacheMu.RUnlock()

	if !ok {
		fr, err := s.buildFrameFor(ctx, t, r, now, cursor, false)
		if err != nil {
			return nil, "", nil, err
		}
		entry = &frameCacheEntry{
			key:        key,
			encoded:    append([]byte(nil), fr.Encoded...),
			etag:       frameETag(fr.Encoded),
			fr:         fr,
			pngByScale: make(map[int][]byte),
			createdAt:  time.Now(),
		}
		s.frameCacheMu.Lock()
		if s.frameCache == nil {
			s.frameCache = make(map[string]*frameCacheEntry, frameCacheMaxEntries)
		}
		if _, exists := s.frameCache[key]; !exists && len(s.frameCache) >= frameCacheMaxEntries {
			var oldestKey string
			var oldestAt time.Time
			first := true
			for k, v := range s.frameCache {
				if first || v.createdAt.Before(oldestAt) {
					oldestKey = k
					oldestAt = v.createdAt
					first = false
				}
			}
			if oldestKey != "" {
				delete(s.frameCache, oldestKey)
			}
		}
		s.frameCache[key] = entry
		s.frameCacheMu.Unlock()
	}

	body := entry.encoded
	if force {
		body = withForceFullFlag(entry.encoded)
	}
	return body, entry.etag, entry, nil
}

func (s *Server) handleFrame(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	device, t, ok := s.authorizeDeviceTenant(r, id)
	if !ok {
		http.NotFound(w, r)
		return
	}
	ctx := r.Context()
	_, loc := s.localTodayKeyFor(ctx, t.st)
	now := s.clock().In(loc)
	forced := s.takeForcedRefresh(device.ID)
	clientForce := r.URL.Query().Get("force") == "1"
	force := clientForce || forced
	body, etag, _, err := s.getOrBuildFrame(ctx, t, r, now, -1, force)
	if err != nil {
		s.log.Printf("server: frame: %v", err)
		http.Error(w, "render", http.StatusInternalServerError)
		return
	}
	factoryReset := s.takeFactoryReset(device.ID)
	if factoryReset {
		if err := t.st.ClearDeviceOps(ctx, device.ID); err != nil {
			s.log.Printf("server: clear ops on factory reset: %v", err)
		}
	}
	seq := s.frameSeq.Add(1)

	h := w.Header()
	if version, err := s.st.Setting(ctx, "firmware_version"); err == nil && version != "" {
		h.Set("X-Firmware-Version", version)
	}
	h.Set("ETag", etag)
	h.Set("X-Frame-Seq", strconv.FormatUint(seq, 10))
	h.Set("X-Server-Now", strconv.FormatInt(time.Now().Unix(), 10))
	// Seconds east of UTC at "now", DST included. The device draws the clock
	// locally, so it needs the offset even when the body is a 304.
	_, offset := now.Zone()
	h.Set("X-UTC-Offset", strconv.Itoa(offset))
	// Night off is a configuration of the whole board, not part of the
	// bitmap: a header keeps the ETag stable when the window changes.
	if night, ok := s.nightWindowFor(ctx, t.st); ok {
		h.Set("X-Night", night)
	} else {
		h.Set("X-Night", "")
	}
	wake, refresh := s.nextWakeFor(ctx, t.st, now)
	refresh = refresh || forced || clientForce
	h.Set("X-Next-Wake-At", strconv.FormatInt(wake.Unix(), 10))
	if refresh {
		h.Set("X-Refresh", "1")
	} else {
		h.Set("X-Refresh", "0")
	}
	// Reminders and sound settings ride in headers: they change far more often
	// than the bitmap and must not disturb the ETag.
	h.Set("X-Alarms", s.alarmListFor(ctx, t.st, now))
	h.Set("X-Sound", s.soundPolicyFor(ctx, t.st))
	if effTheme, err := t.st.EffectiveDeviceTheme(ctx, id); err == nil {
		h.Set("X-Board-Theme", effTheme)
	}
	if factoryReset {
		h.Set("X-Factory-Reset", "1")
	} else {
		h.Set("X-Factory-Reset", "0")
	}
	// A test tone the settings page or the tray asked for on this device.
	if s.takePreview(id) {
		h.Set("X-Sound-Preview", "1")
		// The board should hear it now, not in a minute: mark it for a
		// refresh on this very response.
		h.Set("X-Refresh", "1")
	}
	h.Set("Cache-Control", "no-cache")

	_ = t.st.TouchDevice(ctx, id, 0)
	// A device that asks for force=1 wants the bits even when its ETag still
	// matches: it is about to repaint a blank or half-written panel.
	if !forced && !clientForce && etag == r.Header.Get("If-None-Match") {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	h.Set("Content-Type", "application/octet-stream")
	h.Set("Content-Length", strconv.Itoa(len(body)))
	_, _ = w.Write(body)
}

// nightWindow returns "start-end" in local minutes, e.g. "1380-420", and false
// when night-off is disabled. Only a valid HH:MM pair is reported.
func (s *Server) nightWindow(ctx context.Context) (string, bool) {
	return s.nightWindowFor(ctx, s.st)
}

func (s *Server) nightWindowFor(ctx context.Context, st *store.Store) (string, bool) {
	settings, err := st.Settings(ctx)
	if err != nil || !store.BoolSetting(settings, "night_off") {
		return "", false
	}
	start, sok := minutesOfDay(settings["night_start"])
	end, eok := minutesOfDay(settings["night_end"])
	if !sok || !eok {
		return "", false
	}
	return strconv.Itoa(start) + "-" + strconv.Itoa(end), true
}

func minutesOfDay(hhmm string) (int, bool) {
	parts := strings.Split(strings.TrimSpace(hhmm), ":")
	if len(parts) != 2 {
		return 0, false
	}
	h, err1 := strconv.Atoi(parts[0])
	m, err2 := strconv.Atoi(parts[1])
	if err1 != nil || err2 != nil || h < 0 || h > 23 || m < 0 || m > 59 {
		return 0, false
	}
	return h*60 + m, true
}

// buildFrame renders today's board for the owner tenant.
func (s *Server) buildFrame(ctx context.Context, r *http.Request, now time.Time, cursor int, force bool) (*frame.Frame, error) {
	return s.buildFrameFor(ctx, s.tenantFor(r), r, now, cursor, force)
}

func (s *Server) buildFrameFor(ctx context.Context, t *tenantHandle, r *http.Request, now time.Time, cursor int, force bool) (*frame.Frame, error) {
	deviceID := ""
	theme := ""
	if r != nil {
		deviceID = r.PathValue("id")
		if deviceID == "" {
			deviceID = strings.TrimSpace(r.URL.Query().Get("device_id"))
		}
		if q := strings.TrimSpace(r.URL.Query().Get("theme")); store.IsValidBoardTheme(q) {
			theme = q
		}
	}
	if theme == "" {
		if eff, err := t.st.EffectiveDeviceTheme(ctx, deviceID); err == nil {
			theme = eff
		}
	}
	items, err := t.st.ItemsOn(ctx, now.Format(store.DateLayout))
	if err != nil {
		return nil, err
	}
	frameItems := make([]frame.Item, 0, len(items))
	for _, it := range items {
		if it.Status == store.StatusCancelled {
			continue
		}
		frameItems = append(frameItems, frame.Item{
			ID:        it.ID,
			Title:     it.Title,
			Done:      it.Done(),
			AllDay:    it.AllDay,
			Pinned:    it.Pinned,
			StartsAt:  it.StartsAt,
			Carried:   it.CarriedFrom != "",
			Priority:  it.Priority,
			Urgent:    it.Urgent,
			Important: it.Important,
		})
	}
	// Weather, countdown, and habit summary are best effort: never block frame rendering.
	lang := s.reqLang(r, t)
	var w frame.Weather
	if r != nil {
		w = t.svc.HeaderWeather(ctx, deviceID, apiHint(r))
		if lang == i18n.LangEN && w.Text != "" {
			w.Text = weather.TranslateConditionEN(w.Text)
		}
	}
	todayKey := now.Format(store.DateLayout)
	countdownText := ""
	countdownTitle := ""
	countdownDays := 0
	hasCountdown := false
	hasTodayPinnedCountdown := false
	if events, err := t.st.ListDayEvents(ctx, todayKey); err == nil {
		if best := pickBestFrameCountdown(events); best != nil {
			countdownTitle = strings.TrimSpace(best.Title)
			countdownDays = best.DaysDelta
			hasCountdown = true
			countdownText = formatFrameCountdownLang(best, lang)
			hasTodayPinnedCountdown = best.Pinned && best.DaysDelta == 0
		}
	}
	if !hasTodayPinnedCountdown {
		if subs, _, err := t.st.ListSubscriptions(ctx, todayKey); err == nil {
			if bestSub := pickFrameSubscriptionRenewal(subs); bestSub != nil {
				countdownTitle = strings.TrimSpace(bestSub.Name)
				countdownDays = bestSub.DaysDelta
				hasCountdown = true
				countdownText = formatFrameSubscriptionLang(bestSub, lang)
			}
		}
	}
	habitText := ""
	var habitSummaries []frame.HabitSummary
	if habits, err := t.st.ListHabits(ctx, todayKey, false); err == nil && len(habits) > 0 {
		doneHabits := 0
		for _, h := range habits {
			if h.DoneToday {
				doneHabits++
			}
			if len(habitSummaries) < 3 {
				dots := make([]bool, 0, 7)
				start := 0
				if len(h.RecentDots) > 7 {
					start = len(h.RecentDots) - 7
				}
				for _, d := range h.RecentDots[start:] {
					dots = append(dots, len(d.Colors) > 0)
				}
				habitSummaries = append(habitSummaries, frame.HabitSummary{
					Name:      h.Name,
					DoneToday: h.DoneToday,
					Dots:      dots,
				})
			}
		}
		habitText = fmt.Sprintf("%s %d/%d", i18n.Pick(lang, "打卡", "Habits"), doneHabits, len(habits))
	}
	focusTitle := ""
	if fs := s.loadFocusSession(ctx, t.st, now); fs != nil {
		focusTitle = fs.Title
	}
	return frame.Build(frame.Input{
		Now:            now,
		Items:          frameItems,
		CursorRow:      cursor,
		CursorStyle:    frame.CursorStyleInvert,
		ForceFull:      force,
		Weather:        w,
		Theme:          theme,
		Lang:           lang,
		Countdown:      countdownText,
		CountdownTitle: countdownTitle,
		CountdownDays:  countdownDays,
		HasCountdown:   hasCountdown,
		HabitProgress:  habitText,
		Habits:         habitSummaries,
		FocusTitle:     focusTitle,
	})
}

func pickFrameCountdown(events []store.DayEvent) string {
	return pickFrameCountdownLang(events, i18n.LangZH)
}

func pickFrameCountdownLang(events []store.DayEvent, lang string) string {
	best := pickBestFrameCountdown(events)
	if best == nil {
		return ""
	}
	return formatFrameCountdownLang(best, lang)
}

func pickBestFrameCountdown(events []store.DayEvent) *store.DayEvent {
	var best *store.DayEvent
	for i := range events {
		ev := &events[i]
		if ev.Done || ev.Kind != store.DayKindCountdown {
			continue
		}
		if !ev.Pinned && (ev.DaysDelta < 0 || ev.DaysDelta > 30) {
			continue
		}
		if best == nil {
			best = ev
			continue
		}
		if ev.Pinned != best.Pinned {
			if ev.Pinned {
				best = ev
			}
			continue
		}
		if ev.DaysDelta >= 0 && (best.DaysDelta < 0 || ev.DaysDelta < best.DaysDelta) {
			best = ev
		}
	}
	return best
}

func formatFrameCountdownLang(best *store.DayEvent, lang string) string {
	if best == nil {
		return ""
	}
	title := strings.TrimSpace(best.Title)
	if r := []rune(title); len(r) > 8 {
		title = string(r[:8])
	}
	if lang == i18n.LangEN {
		if best.DaysDelta == 0 {
			return "Today · " + title
		}
		if best.DaysDelta > 0 {
			return fmt.Sprintf("%s in %dd", title, best.DaysDelta)
		}
		return fmt.Sprintf("%s %dd ago", title, -best.DaysDelta)
	}
	if best.DaysDelta == 0 {
		return "今天·" + title
	}
	if best.DaysDelta > 0 {
		return fmt.Sprintf("距%s %d天", title, best.DaysDelta)
	}
	return fmt.Sprintf("%s 已过%d天", title, -best.DaysDelta)
}

// nextWake implements: min(next event - 5m, next local 00:05, now + 6h).
func (s *Server) nextWake(ctx context.Context, now time.Time) (time.Time, bool) {
	return s.nextWakeFor(ctx, s.st, now)
}

func (s *Server) nextWakeFor(ctx context.Context, st *store.Store, now time.Time) (time.Time, bool) {
	local := now.In(now.Location())
	midnight := time.Date(local.Year(), local.Month(), local.Day(), 0, 5, 0, 0, local.Location()).AddDate(0, 0, 1)
	wake := midnight
	refresh := false
	// Wake five minutes before the next event so the panel is current by the
	// time it starts. Looking up the first event whose lead has not yet passed
	// keeps an event inside the window from hiding the one after it, and keeps
	// the device from waking every minute until that event starts.
	lead := 5 * time.Minute
	if next, err := st.NextStart(ctx, now.Add(lead)); err == nil && next != nil {
		event := next.In(local.Location()).Add(-lead)
		if event.After(now) && event.Before(wake) {
			wake = event
			refresh = true
		}
	}
	if capWake := local.Add(6 * time.Hour); capWake.Before(wake) {
		wake = capWake
		refresh = false
	}
	// Both sides truncate to Unix seconds, so a wake less than a second away
	// can arrive as next == now and the device treats it as "no deadline" and
	// sleeps its own fallback of six hours. Keep a minute of lead, which is
	// also the firmware's minimum sleep.
	if minWake := now.Add(time.Minute); wake.Before(minWake) {
		wake = minWake
	}
	return wake, refresh
}

type ackRequest struct {
	FrameSeq  int64   `json:"frame_seq"`
	BatteryMV int     `json:"battery_mv,omitempty"`
	Power     string  `json:"power,omitempty"` // usb | battery | charging
	TempC     float64 `json:"temp_c,omitempty"`
	Humidity  float64 `json:"humidity,omitempty"`
	Ops       []ackOp `json:"ops"`
}

type ackOp struct {
	OpID   string `json:"op_id"`
	ItemID string `json:"item_id"`
	Status string `json:"status"`
}

type ackResponse struct {
	Applied    int `json:"applied"`
	Duplicates int `json:"duplicates"`
	Skipped    int `json:"skipped"`
}

func (s *Server) handleAcks(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	_, t, ok := s.authorizeDeviceTenant(r, id)
	if !ok {
		http.NotFound(w, r)
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 32<<10)
	defer r.Body.Close()
	var req ackRequest
	dec := json.NewDecoder(r.Body)
	if err := dec.Decode(&req); err != nil && !errors.Is(err, io.EOF) {
		http.Error(w, "bad json", http.StatusBadRequest)
		return
	}
	if len(req.Ops) > 64 {
		http.Error(w, "too many ops", http.StatusBadRequest)
		return
	}
	ctx := r.Context()
	var resp ackResponse
	var retryableErr error
	for _, op := range req.Ops {
		if op.OpID == "" || op.ItemID == "" {
			resp.Skipped++
			continue
		}
		switch op.Status {
		case store.StatusOpen, store.StatusDone:
		default:
			resp.Skipped++
			continue
		}
		result, err := t.st.ApplyOp(ctx, op.OpID, id, op.ItemID, op.Status)
		if err != nil {
			s.log.Printf("server: ack op: %v", err)
			retryableErr = err
			continue
		}
		switch result {
		case store.AckApplied:
			resp.Applied++
		case store.AckDuplicate:
			resp.Duplicates++
		default:
			resp.Skipped++
		}
	}
	if req.BatteryMV > 0 {
		_ = t.st.TouchDevice(ctx, id, req.BatteryMV)
	}
	if req.Power != "" {
		_, _ = t.svc.UpdateSettings(ctx, map[string]string{"power_state": req.Power})
	}
	if req.TempC != 0 || req.Humidity != 0 {
		_ = t.st.TouchClimate(ctx, id, req.TempC, req.Humidity)
	}
	t.st.BumpRev()
	if retryableErr != nil {
		http.Error(w, "storage error", http.StatusServiceUnavailable)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(resp)
}

func (s *Server) handlePreview(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	loc, err := s.Location(ctx)
	if err != nil {
		http.Error(w, "timezone", http.StatusInternalServerError)
		return
	}
	scale, _ := strconv.Atoi(r.URL.Query().Get("scale"))
	if scale < 1 || scale > 4 {
		scale = 2
	}
	cursor := -1
	if raw := r.URL.Query().Get("cursor"); raw != "" {
		cursor, _ = strconv.Atoi(raw)
	}
	fr, err := s.buildFrame(ctx, r, s.clock().In(loc), cursor, false)
	if err != nil {
		http.Error(w, "render", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "image/png")
	w.Header().Set("Cache-Control", "no-store")
	if err := fr.WritePNG(w, scale); err != nil {
		http.Error(w, "png", http.StatusInternalServerError)
	}
}

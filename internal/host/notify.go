package host

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"strings"
	"time"

	"today/internal/config"
	"today/internal/i18n"
	"today/internal/server"
	"today/internal/store"

	"github.com/egoist/mygo"
)

const (
	prefNativeNotifyEnabled = "native_notify_enabled"
	prefNativeNotifyScopes  = "native_notify_scopes"
	macNotifySettingsURL    = "x-apple.systempreferences:com.apple.Notifications-Settings.extension"
	macNotifySchemePrefix   = "today-mac://notify/"
)

var canonicalNotifyScopes = []string{"reminder", "overdue", "device"}

type deviceAlertSnapshot struct {
	online  bool
	lowBatt bool
}

type pendingNotification struct {
	id         string
	title      string
	body       string
	targetPath string
}

func parseNotifyScopes(raw string) []string {
	want := make(map[string]bool, 3)
	for _, part := range strings.Split(raw, ",") {
		switch strings.ToLower(strings.TrimSpace(part)) {
		case "reminder":
			want["reminder"] = true
		case "overdue":
			want["overdue"] = true
		case "device":
			want["device"] = true
		}
	}
	out := make([]string, 0, len(want))
	for _, s := range canonicalNotifyScopes {
		if want[s] {
			out = append(out, s)
		}
	}
	return out
}

func (h *Host) nativeNotifyConfig() (enabled bool, scopes []string) {
	if h == nil {
		return true, append([]string(nil), canonicalNotifyScopes...)
	}
	h.mu.Lock()
	enRaw, hasEn := h.settings[prefNativeNotifyEnabled]
	scRaw, hasSc := h.settings[prefNativeNotifyScopes]
	h.mu.Unlock()

	enabled = true
	if hasEn {
		switch strings.ToLower(strings.TrimSpace(enRaw)) {
		case "false", "0", "off", "no":
			enabled = false
		}
	}
	if !hasSc {
		scopes = append([]string(nil), canonicalNotifyScopes...)
	} else {
		scopes = parseNotifyScopes(scRaw)
	}
	return enabled, scopes
}

func (h *Host) nativeNotifyAllowed(scope string) bool {
	enabled, scopes := h.nativeNotifyConfig()
	if !enabled {
		return false
	}
	for _, s := range scopes {
		if s == scope {
			return true
		}
	}
	return false
}

func (h *Host) saveNativeNotifyPrefs(enabled bool, scopes []string) error {
	enStr := "false"
	if enabled {
		enStr = "true"
	}
	scStr := strings.Join(parseNotifyScopes(strings.Join(scopes, ",")), ",")

	if dir := h.configDir(); dir != "" {
		cfg, err := config.Load(dir)
		if err != nil {
			return err
		}
		if cfg.ClientPrefs == nil {
			cfg.ClientPrefs = map[string]string{}
		}
		cfg.ClientPrefs[prefNativeNotifyEnabled] = enStr
		cfg.ClientPrefs[prefNativeNotifyScopes] = scStr
		if err := config.Save(dir, cfg); err != nil {
			return err
		}
	}

	h.mu.Lock()
	if h.settings == nil {
		h.settings = map[string]string{}
	}
	h.settings[prefNativeNotifyEnabled] = enStr
	h.settings[prefNativeNotifyScopes] = scStr
	h.mu.Unlock()
	return nil
}

func (h *Host) notificationsSupported() bool {
	if h == nil {
		return false
	}
	h.mu.Lock()
	ready := h.appReady
	fn := h.notifySupportedFn
	h.mu.Unlock()
	if fn != nil {
		return fn()
	}
	if !ready {
		return false
	}
	return mygo.NotificationsSupported()
}

func (h *Host) sendNativeNotification(id, title, body, targetPath string) error {
	if h == nil {
		return nil
	}
	h.mu.Lock()
	showFn := h.notifyShowFn
	legacyFn := h.notifyFn
	h.mu.Unlock()
	if showFn != nil {
		return showFn(id, title, body, targetPath)
	}
	if legacyFn != nil {
		legacyFn(title, body)
		return nil
	}
	if !h.notificationsSupported() {
		return nil
	}
	n := mygo.NewNotification(mygo.NotificationOptions{
		ID:    id,
		Title: title,
		Body:  body,
		Group: "today-reminders",
	})
	if targetPath != "" {
		n.OnClick(func() { h.openWebWindow(targetPath) })
	}
	return n.Show()
}

func (h *Host) sendTestNativeNotification() error {
	lang := h.lang()
	id := fmt.Sprintf("today-test-%d", time.Now().UnixMilli())
	title := i18n.Pick(lang, "Today 测试通知", "Today Test Notification")
	body := i18n.Pick(lang, "macOS 原生通知已生效，点击可打开工作台", "macOS native notifications are working. Click to open Today.")
	return h.sendNativeNotification(id, title, body, "/")
}

func (h *Host) checkOverdueNotification(todayKey string, count int) {
	if count <= 0 || !h.nativeNotifyAllowed("overdue") {
		return
	}
	if todayKey == "" {
		todayKey = time.Now().Format("2006-01-02")
	}
	h.mu.Lock()
	if h.lastOverdueNotifyDay == todayKey {
		h.mu.Unlock()
		return
	}
	h.lastOverdueNotifyDay = todayKey
	h.mu.Unlock()

	lang := h.lang()
	title := i18n.Pick(lang, "逾期提醒", "Overdue Tasks")
	var body string
	if lang == i18n.LangEN {
		if count == 1 {
			body = "1 overdue task remaining"
		} else {
			body = fmt.Sprintf("%d overdue tasks remaining", count)
		}
	} else {
		body = fmt.Sprintf("还有 %d 项逾期未完成", count)
	}
	_ = h.sendNativeNotification("today-overdue-"+todayKey, title, body, "/upcoming")
}

func (h *Host) checkDeviceNotifications(devices []server.HostDevice) {
	lang := h.lang()
	allowed := h.nativeNotifyAllowed("device")
	unix := time.Now().Unix()
	var alerts []pendingNotification

	h.mu.Lock()
	if h.deviceAlertState == nil {
		h.deviceAlertState = make(map[string]deviceAlertSnapshot, len(devices))
	}
	active := make(map[string]bool, len(devices))
	for _, d := range devices {
		if d.ID == "" {
			continue
		}
		active[d.ID] = true
		name := strings.TrimSpace(d.Name)
		if name == "" {
			name = d.ID
		}
		isLow := d.BatteryP >= 0 && d.BatteryP <= 15
		prev, seen := h.deviceAlertState[d.ID]
		h.deviceAlertState[d.ID] = deviceAlertSnapshot{online: d.Online, lowBatt: isLow}
		if !allowed {
			continue
		}
		if seen && prev.online && !d.Online {
			alerts = append(alerts, pendingNotification{
				id:         fmt.Sprintf("today-dev-off-%s-%d", d.ID, unix),
				title:      i18n.Pick(lang, "设备离线", "Device Offline"),
				body:       i18n.Pick(lang, fmt.Sprintf("%s 已离线", name), fmt.Sprintf("%s went offline", name)),
				targetPath: "/settings#devices",
			})
		}
		if (!seen || !prev.lowBatt) && isLow {
			alerts = append(alerts, pendingNotification{
				id:         fmt.Sprintf("today-dev-bat-%s-%d", d.ID, unix),
				title:      i18n.Pick(lang, "设备电量低", "Low Battery"),
				body:       i18n.Pick(lang, fmt.Sprintf("%s 电量仅剩 %d%%", name, d.BatteryP), fmt.Sprintf("%s battery is at %d%%", name, d.BatteryP)),
				targetPath: "/settings#devices",
			})
		}
	}
	for id := range h.deviceAlertState {
		if !active[id] {
			delete(h.deviceAlertState, id)
		}
	}
	h.mu.Unlock()

	for _, a := range alerts {
		_ = h.sendNativeNotification(a.id, a.title, a.body, a.targetPath)
	}
}

func (h *Host) checkSubscriptionNotifications(todayKey string, subs []store.Subscription) {
	if todayKey == "" || !h.nativeNotifyAllowed("reminder") {
		return
	}
	lang := h.lang()
	var alerts []pendingNotification

	h.mu.Lock()
	if h.notifiedSubs == nil {
		h.notifiedSubs = make(map[string]string)
	}
	for k, day := range h.notifiedSubs {
		if day != todayKey {
			delete(h.notifiedSubs, k)
		}
	}
	for _, sub := range subs {
		if sub.Status != store.SubStatusActive || sub.RemindDaysBefore < 0 {
			continue
		}
		if sub.DaysDelta < 0 || sub.DaysDelta > sub.RemindDaysBefore {
			continue
		}
		dedupKey := sub.ID + ":" + todayKey
		if _, seen := h.notifiedSubs[dedupKey]; seen {
			continue
		}
		h.notifiedSubs[dedupKey] = todayKey
		amt := store.FormatSubscriptionAmount(sub.AmountCents, sub.Currency)
		var title, body string
		if lang == i18n.LangEN {
			title = "Subscription Renewal"
			if sub.DaysDelta == 0 {
				body = fmt.Sprintf("%s renews today · %s", sub.Name, amt)
			} else {
				body = fmt.Sprintf("%s renews in %dd · %s", sub.Name, sub.DaysDelta, amt)
			}
		} else {
			title = "订阅续费提醒"
			if sub.DaysDelta == 0 {
				body = fmt.Sprintf("%s 今天续费 · %s", sub.Name, amt)
			} else {
				body = fmt.Sprintf("%s %d 天后续费 · %s", sub.Name, sub.DaysDelta, amt)
			}
		}
		alerts = append(alerts, pendingNotification{
			id:         "today-sub-" + sub.ID + "-" + todayKey,
			title:      title,
			body:       body,
			targetPath: "/subscriptions",
		})
	}
	h.mu.Unlock()

	for _, a := range alerts {
		_ = h.sendNativeNotification(a.id, a.title, a.body, a.targetPath)
	}
}

func (h *Host) macNotifyBridgeJS() string {
	enabled, scopes := h.nativeNotifyConfig()
	if scopes == nil {
		scopes = []string{}
	}
	h.mu.Lock()
	denied := h.notifyDenied
	lastTest := h.notifyLastTest
	lastTestSeq := h.notifyLastTestSeq
	h.mu.Unlock()

	scopesJSON, _ := json.Marshal(scopes)
	lastTestJSON, _ := json.Marshal(lastTest)
	return fmt.Sprintf(
		`(function(){var s={supported:%t,enabled:%t,scopes:%s,denied:%t,lastTest:%s,lastTestSeq:%d,dispatch:function(action,params){var q=params?('?'+new URLSearchParams(params).toString()):'';window.location.href=%q+action+q;}};window.__TODAY_MAC_NOTIFY__=s;window.dispatchEvent(new CustomEvent('today:mac-notify-state',{detail:s}));})();`,
		h.notificationsSupported(),
		enabled,
		string(scopesJSON),
		denied,
		string(lastTestJSON),
		lastTestSeq,
		macNotifySchemePrefix,
	)
}

func (h *Host) injectMacNotifyBridge(win *mygo.Window) {
	if h == nil || win == nil {
		return
	}
	js := h.macNotifyBridgeJS()
	_, _ = win.Page().Eval(js)
}

func (h *Host) handleMacNotifyAction(rawURL string) bool {
	if !strings.HasPrefix(rawURL, macNotifySchemePrefix) {
		return false
	}
	u, err := url.Parse(rawURL)
	if err != nil || !strings.EqualFold(u.Scheme, "today-mac") || !strings.EqualFold(u.Host, "notify") {
		return true
	}
	action := strings.TrimPrefix(u.Path, "/")
	switch action {
	case "test":
		err := h.sendTestNativeNotification()
		h.mu.Lock()
		switch {
		case err == nil:
			h.notifyLastTest = "ok"
			h.notifyDenied = false
		case errors.Is(err, mygo.ErrNotificationsDenied):
			h.notifyLastTest = "denied"
			h.notifyDenied = true
		default:
			h.notifyLastTest = "error"
		}
		h.notifyLastTestSeq++
		h.mu.Unlock()
	case "set":
		enabled, scopes := h.nativeNotifyConfig()
		q := u.Query()
		if q.Has("enabled") {
			switch strings.ToLower(strings.TrimSpace(q.Get("enabled"))) {
			case "1", "true", "on", "yes":
				enabled = true
			case "0", "false", "off", "no":
				enabled = false
			}
		}
		if q.Has("scopes") {
			scopes = parseNotifyScopes(q.Get("scopes"))
		}
		if err := h.saveNativeNotifyPrefs(enabled, scopes); err != nil && h.log != nil {
			h.log.Printf("host: save notify prefs: %v", err)
		}
	case "open-settings":
		_ = mygo.Shell.OpenExternal(macNotifySettingsURL)
	case "sync":
		if h.remote != nil {
			h.remote.invalidateCache()
		}
		h.kick()
	}
	return true
}

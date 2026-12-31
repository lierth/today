package host

import (
	"errors"
	"strings"
	"testing"
	"time"

	"today/internal/config"
	"today/internal/server"

	"github.com/egoist/mygo"
)

func TestNativeNotifyDefaultsAndScopeFiltering(t *testing.T) {
	dir := t.TempDir()
	var got []pendingNotification
	h := &Host{
		dataDir: dir,
		notifyShowFn: func(id, title, body, targetPath string) error {
			got = append(got, pendingNotification{id: id, title: title, body: body, targetPath: targetPath})
			return nil
		},
	}

	enabled, scopes := h.nativeNotifyConfig()
	if !enabled || strings.Join(scopes, ",") != "reminder,overdue,device" {
		t.Fatalf("defaults = enabled:%v scopes:%v", enabled, scopes)
	}

	now := time.Date(2027, 1, 1, 10, 0, 0, 0, time.UTC)
	due := now.Add(-15 * time.Second)
	items := []dueReminderItem{{ID: "item-abc", Title: "交周报", ReminderAt: &due}}

	// Disable master switch: nothing fires.
	if !h.handleMacNotifyAction("today-mac://notify/set?enabled=0") {
		t.Fatal("expected set action handled")
	}
	h.checkDueReminders(now, items)
	if len(got) != 0 {
		t.Fatalf("disabled notify fired: %+v", got)
	}

	// Re-enable master switch without reminder scope: still skipped.
	if !h.handleMacNotifyAction("today-mac://notify/set?enabled=1&scopes=overdue,device") {
		t.Fatal("expected set action handled")
	}
	h.checkDueReminders(now, items)
	if len(got) != 0 {
		t.Fatalf("filtered scope fired reminder: %+v", got)
	}

	// Verify ClientPrefs persistence.
	cfg, err := config.Load(dir)
	if err != nil {
		t.Fatal(err)
	}
	if cfg.ClientPrefs[prefNativeNotifyEnabled] != "true" || cfg.ClientPrefs[prefNativeNotifyScopes] != "overdue,device" {
		t.Fatalf("persisted ClientPrefs = %+v", cfg.ClientPrefs)
	}

	// Re-enable reminder scope: sends unique ID and deep target path.
	_ = h.handleMacNotifyAction("today-mac://notify/set?scopes=reminder,overdue,device,bogus")
	h.checkDueReminders(now, items)
	if len(got) != 1 {
		t.Fatalf("expected 1 reminder, got %+v", got)
	}
	if got[0].id != "today-rem-item-abc-202701010959" || got[0].targetPath != "/?item=item-abc" {
		t.Fatalf("unexpected reminder payload: %+v", got[0])
	}
}

func TestNativeNotifyOverdueAndDeviceEdges(t *testing.T) {
	var got []pendingNotification
	h := &Host{
		dataDir: t.TempDir(),
		notifyShowFn: func(id, title, body, targetPath string) error {
			got = append(got, pendingNotification{id: id, title: title, body: body, targetPath: targetPath})
			return nil
		},
	}

	// Overdue fires once per day.
	h.checkOverdueNotification("2027-01-01", 3)
	h.checkOverdueNotification("2027-01-01", 5)
	if len(got) != 1 || got[0].targetPath != "/upcoming" || got[0].id != "today-overdue-2027-01-01" {
		t.Fatalf("overdue = %+v", got)
	}
	h.checkOverdueNotification("2027-01-02", 1)
	if len(got) != 2 {
		t.Fatalf("expected next day overdue alert, got %+v", got)
	}

	// Device edge triggers: first seen online + healthy battery emits nothing.
	got = nil
	h.checkDeviceNotifications([]server.HostDevice{{ID: "d1", Name: "书房屏", Online: true, BatteryP: 80}})
	if len(got) != 0 {
		t.Fatalf("initial healthy device alerted: %+v", got)
	}
	// Transition to offline + low battery emits both alerts once.
	h.checkDeviceNotifications([]server.HostDevice{{ID: "d1", Name: "书房屏", Online: false, BatteryP: 10}})
	if len(got) != 2 {
		t.Fatalf("expected 2 device alerts, got %+v", got)
	}
	for _, n := range got {
		if n.targetPath != "/settings#devices" {
			t.Fatalf("unexpected device targetPath: %+v", n)
		}
	}
	// Same offline + low state must not repeat.
	h.checkDeviceNotifications([]server.HostDevice{{ID: "d1", Name: "书房屏", Online: false, BatteryP: 8}})
	if len(got) != 2 {
		t.Fatalf("repeated device alert: %+v", got)
	}
	// Recovery resets edge so a later drop alerts again.
	h.checkDeviceNotifications([]server.HostDevice{{ID: "d1", Name: "书房屏", Online: true, BatteryP: 60}})
	h.checkDeviceNotifications([]server.HostDevice{{ID: "d1", Name: "书房屏", Online: false, BatteryP: 50}})
	if len(got) != 3 {
		t.Fatalf("expected re-alert after recovery, got %+v", got)
	}
}

func TestNativeNotifyTestActionAndBridgeJS(t *testing.T) {
	mode := "ok"
	h := &Host{
		dataDir: t.TempDir(),
		notifyShowFn: func(id, title, body, targetPath string) error {
			switch mode {
			case "denied":
				return mygo.ErrNotificationsDenied
			case "error":
				return errors.New("boom")
			default:
				if !strings.HasPrefix(id, "today-test-") || targetPath != "/" {
					t.Fatalf("unexpected test notification id=%q target=%q", id, targetPath)
				}
				return nil
			}
		},
	}

	_ = h.handleMacNotifyAction("today-mac://notify/test")
	js := h.macNotifyBridgeJS()
	if !strings.Contains(js, `lastTest:"ok"`) || !strings.Contains(js, `denied:false`) || !strings.Contains(js, `lastTestSeq:1`) {
		t.Fatalf("unexpected ok bridge js: %s", js)
	}

	mode = "denied"
	_ = h.handleMacNotifyAction("today-mac://notify/test")
	js = h.macNotifyBridgeJS()
	if !strings.Contains(js, `lastTest:"denied"`) || !strings.Contains(js, `denied:true`) || !strings.Contains(js, `lastTestSeq:2`) {
		t.Fatalf("unexpected denied bridge js: %s", js)
	}

	mode = "error"
	_ = h.handleMacNotifyAction("today-mac://notify/test")
	js = h.macNotifyBridgeJS()
	if !strings.Contains(js, `lastTest:"error"`) || !strings.Contains(js, `lastTestSeq:3`) {
		t.Fatalf("unexpected error bridge js: %s", js)
	}
	if !strings.Contains(js, "today:mac-notify-state") {
		t.Fatalf("missing CustomEvent dispatch: %s", js)
	}
}

func TestMacNotifySyncInvalidatesRemoteAndKicks(t *testing.T) {
	rc := newRemoteClient("http://127.0.0.1:18688", t.TempDir())
	rc.putETagCache("http://127.0.0.1:18688/api/v2/today", `W/"1"`, []byte(`{}`))
	wake := make(chan struct{}, 1)
	h := &Host{
		remote: rc,
		wake:   wake,
	}
	if !h.handleMacNotifyAction("today-mac://notify/sync") {
		t.Fatal("expected sync action handled")
	}
	if _, ok := rc.getETagCache("http://127.0.0.1:18688/api/v2/today"); ok {
		t.Fatal("expected remote ETag cache cleared by sync")
	}
	select {
	case <-wake:
	case <-time.After(time.Second):
		t.Fatal("expected h.kick() to signal wake channel")
	}
}

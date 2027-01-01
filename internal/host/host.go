// Package host is the macOS menu-bar shell. It renders a tray icon and a native
// menu; all business data comes from server.
package host

import (
	"bytes"
	"context"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/egoist/mygo"

	"today/internal/app"
	"today/internal/boardlink"
	"today/internal/config"
	"today/internal/datahome"
	"today/internal/i18n"
	"today/internal/server"
	"today/internal/store"
)

// Version is surfaced in the menu; release builds overwrite it.
var Version = "dev"

// devVersion is the placeholder AppVersion returns when nothing stamped a real
// version and there is no bundle to read one from.
const devVersion = "dev"

// AppVersion prefers an explicit build version, then the packaged bundle's
// Info.plist version. It is safe to call before Run.
func AppVersion() string {
	if Version != devVersion {
		return Version
	}
	// A bundle answers here; a `go run` does not, and the menu then says dev.
	if v := strings.TrimSpace(mygo.App.Version()); v != "" {
		return v
	}
	return Version
}

var activeHost atomic.Pointer[Host]

// Claim takes the single-instance lock and routes today:// links to the local
// server. Call it before starting the server: a second launch exits quietly
// after handing its command line to the first instance.
func Claim(addr string) bool {
	open := func(raw string) {
		if strings.TrimSpace(raw) == "" || strings.TrimRight(raw, "/") == "today://app" || strings.TrimRight(raw, "/") == "today:" {
			if h := activeHost.Load(); h != nil {
				h.showPanel()
				return
			}
		}
		if h := activeHost.Load(); h != nil {
			h.openWebWindow(deepLinkPath(raw))
			return
		}
		go openWhenReady(addr, raw)
	}
	mygo.App.SetName("Today")
	mygo.App.OnOpenURL(open)
	mygo.App.OnSecondInstance(func(args []string, _ string) {
		for _, arg := range args {
			if strings.HasPrefix(arg, "today://") {
				open(arg)
				return
			}
		}
		open("")
	})
	return mygo.App.RequestSingleInstanceLock()
}

func deepLinkPath(raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" || !strings.HasPrefix(raw, "today://") {
		return "/"
	}
	rest := strings.TrimPrefix(strings.TrimPrefix(raw, "today://"), "/")
	switch {
	case rest == "" || rest == "app":
		return "/"
	case rest == "settings":
		return "/settings"
	case rest == "items" || rest == "item":
		return "/search"
	case strings.HasPrefix(rest, "item/"):
		id := strings.TrimPrefix(rest, "item/")
		if id == "" || strings.ContainsAny(id, "/?#") {
			return "/search"
		}
		return "/?item=" + url.QueryEscape(id)
	default:
		return "/"
	}
}

// deepLinkTarget maps a today:// URL to the page that serves it. The pages
// are the React app's routes now; "items" used to be a list page and is the
// search page here, because the list is what search shows when it starts.
func deepLinkTarget(raw, base string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return base + "/"
	}
	if !strings.HasPrefix(raw, "today://") {
		if strings.HasPrefix(raw, "http://") || strings.HasPrefix(raw, "https://") {
			return raw
		}
		return base + "/"
	}
	return base + deepLinkPath(raw)
}

// openWhenReady waits for the local server, then hands the URL to the browser.
// It resolves which loopback address really serves Today first, so a stranger
// squatting on 127.0.0.1:18680 never receives the click.
func openWhenReady(addr, raw string) {
	base := waitForBase(addr)
	_ = mygo.Shell.OpenExternal(deepLinkTarget(raw, base))
}

// resolveWaitAddr prefers an explicit flag address, otherwise reads the active
// runtime address from <TODAY_HOME>/run/addr, and finally falls back to
// app.DefaultAddr.
func resolveWaitAddr(addr string) string {
	if trimmed := strings.TrimSpace(addr); trimmed != "" {
		return trimmed
	}
	if raw, err := os.ReadFile(datahome.AddrPath(datahome.Root())); err == nil {
		if active := strings.TrimSpace(string(raw)); active != "" {
			return active
		}
	}
	return app.DefaultAddr
}

// waitForBase polls every candidate loopback address until Today answers, and
// returns the URL prefix to use. When nothing answers it still returns the
// resolved loopback URL so the click has a destination.
func waitForBase(addr string) string {
	for i := 0; i < 25; i++ {
		target := resolveWaitAddr(addr)
		if base, ok := probeBase(target, ""); ok {
			return base
		}
		time.Sleep(100 * time.Millisecond)
	}
	return "http://" + webAddr(resolveWaitAddr(addr))
}

// probeBase finds the loopback URL that actually reaches our server. Binding a
// wildcard port and a loopback port can both succeed, and the kernel then sends
// loopback traffic to the more specific listener — so a stranger holding
// 127.0.0.1:18680 would answer the tray's links. Today marks every /healthz
// response with its instance id; only the address that echoes the expected
// marker (any marker when want is empty) is used.
func probeBase(addr, want string) (string, bool) {
	port := portOf(addr)
	if port == "" {
		return "http://" + webAddr(addr), false
	}
	client := &http.Client{Timeout: 400 * time.Millisecond}
	for _, host := range []string{"127.0.0.1", "::1"} {
		base := "http://" + net.JoinHostPort(host, port)
		resp, err := client.Get(base + "/healthz")
		if err != nil {
			continue
		}
		id := resp.Header.Get("X-Today-Instance")
		_ = resp.Body.Close()
		if resp.StatusCode != http.StatusOK || id == "" {
			continue
		}
		if want != "" && id != want {
			continue
		}
		return base, true
	}
	return "http://" + webAddr(addr), false
}

func portOf(addr string) string {
	_, port, err := net.SplitHostPort(addr)
	if err != nil || port == "" || port == "0" {
		return ""
	}
	for _, r := range port {
		if r < '0' || r > '9' {
			return ""
		}
	}
	return port
}

// Host owns the tray and the background reconciliation loop.
type Host struct {
	srv       *server.Server
	dev       bool
	log       *log.Logger
	mode      string // config.ModeLocal | config.ModeRemote
	remoteURL string
	dataDir   string
	remote    *remoteClient

	tray           *mygo.Tray
	menu           *mygo.Menu
	panel          *mygo.Window
	appReady       bool
	panelReady     bool
	panelWanted    bool
	lastPanelShow  time.Time
	settingsWindow  *mygo.Window
	webWindow       *mygo.Window
	webWindowOrigin string
	openWebHook     func(path string)

	iconNormal []byte
	iconError  []byte

	mu       sync.Mutex
	settings map[string]string
	devices  []server.HostDevice // last fetched, for the alert dot and the menu
	stranger string
	base     string

	localNet   LocalNetworkState
	localNetAt time.Time

	remoteBoards    map[string]boardlink.Board
	remoteBoardScan func(context.Context) ([]boardlink.Board, error)
	remoteBoardHTTP *http.Client

	wake      chan struct{}
	kickMu    sync.Mutex
	kickTimer *time.Timer

	updating  bool
	latest    string
	updateURL string
	updater   updater
	idleWatch chan struct{}
	// quit, verify, restart and clipboard are hooks for tests: nil means the real
	// mygo.App.Quit, release.VerifyDesignatedRequirement, RestartApp and mygo.Clipboard.
	quit             func()
	verify           func(newApp, currentApp string) error
	restart          func() error
	copyClipboard    func(string)
	applyNativeTheme func(themeMode, uiStyle string)
	nativeThemeTimer *time.Timer

	notifiedReminders    map[string]time.Time
	notifiedSubs         map[string]string
	lastOverdueNotifyDay string
	deviceAlertState     map[string]deviceAlertSnapshot
	notifyDenied         bool
	notifyLastTest       string
	notifyLastTestSeq    int
	notifyShowFn         func(id, title, body, targetPath string) error
	notifySupportedFn    func() bool
	notifyFn             func(title, body string)

	release  func()
	shutdown func() error
	done     chan struct{}
	stopOnce sync.Once
}

// SetShutdown registers the process-wide cleanup that runs when the app is
// about to quit: the listener drains and the database closes, so the WAL is
// checkpointed instead of being replayed on the next start.
func (h *Host) SetShutdown(fn func() error) { h.shutdown = fn }

// New builds a host around an already started server (local mode).
func New(srv *server.Server, dev bool, logger *log.Logger) *Host {
	if logger == nil {
		logger = log.Default()
	}
	return &Host{
		srv:     srv,
		dev:     dev,
		log:     logger,
		mode:    config.ModeLocal,
		dataDir: datahome.Root(),
		wake:    make(chan struct{}, 1),
		done:    make(chan struct{}),
	}
}

// NewRemote builds a host that connects to a remote Today backend over HTTP
// without binding any local port or opening a local SQLite database.
func NewRemote(remoteURL, dataDir string, dev bool, logger *log.Logger) *Host {
	if logger == nil {
		logger = log.Default()
	}
	if strings.TrimSpace(dataDir) == "" {
		dataDir = datahome.Root()
	}
	cleanURL := strings.TrimRight(strings.TrimSpace(remoteURL), "/")
	return &Host{
		dev:       dev,
		log:       logger,
		mode:      config.ModeRemote,
		remoteURL: cleanURL,
		dataDir:   dataDir,
		remote:    newRemoteClient(cleanURL, dataDir),
		wake:      make(chan struct{}, 1),
		done:      make(chan struct{}),
	}
}

// SetDataDir sets the directory holding config.json for mode persistence.
func (h *Host) SetDataDir(dir string) {
	if strings.TrimSpace(dir) != "" {
		h.mu.Lock()
		h.dataDir = dir
		h.mu.Unlock()
	}
}

func (h *Host) configDir() string {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.dataDir != "" {
		return h.dataDir
	}
	return datahome.Root()
}

// Run blocks in the native event loop until the app quits.
func (h *Host) Run() error {
	Version = AppVersion()
	mygo.App.SetName("Today")
	// Only an explicit build version is pushed into mygo. Pushing "dev" here
	// would overwrite the version mygo reads from the bundle, and every later
	// AppVersion call would keep answering "dev" — which is how a packaged app
	// ended up showing "About Today dev".
	if Version != devVersion {
		mygo.App.SetVersion(Version)
		server.BuildVersion = Version
	}
	if h.isOnboarding() {
		mygo.App.SetActivationPolicy(mygo.ActivationPolicyRegular)
		BindPanel(h)
		mygo.App.WhenReady(h.readyOnboarding)
		return mygo.App.Run()
	}
	mygo.App.SetActivationPolicy(mygo.ActivationPolicyAccessory)
	// The panel's bindings have to exist before Run: `mygo generate` writes
	// mygo.ts from the registered services, and a late binding would be
	// missing from the client.
	BindPanel(h)
	mygo.App.WhenReady(h.ready)
	return mygo.App.Run()
}

func (h *Host) ready() {
	h.mu.Lock()
	h.appReady = true
	h.mu.Unlock()
	// MyGo displays these at 18 points; the 36px artwork stays sharp on Retina.
	h.iconNormal = trayIcon(tray2xPNG, false)
	h.iconError = trayIcon(trayAlert2xPNG, true)

	// The shell is up now, so the bundle can be read: a build that was not
	// stamped with -X takes its version from Info.plist here instead of
	// calling itself dev in the menu and the about page.
	if v := AppVersion(); v != Version {
		Version = v
		mygo.App.SetVersion(v)
		server.BuildVersion = v
	}
	settings := map[string]string{}
	if h.isRemote() {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		if st, _, _, err := h.remote.Settings(ctx); err == nil {
			settings = st
		} else {
			h.log.Printf("host: remote settings: %v", err)
		}
		settings = h.mergeClientPrefs(settings)
		cancel()
	} else {
		var err error
		settings, err = h.srv.Settings(context.Background())
		if err != nil {
			h.log.Printf("host: settings: %v", err)
			settings = map[string]string{}
		}
	}
	h.setSettings(settings)
	h.seedUpdateState(settings)
	h.applyLoginItem(settings["open_at_login"] == "true")
	if !h.isRemote() {
		if base := h.baseURL(); base != "http://"+webAddr(h.srv.Addr()) {
			h.log.Printf("host: %s is served by another process; links use %s", webAddr(h.srv.Addr()), base)
		}

		// A port change invalidates every cached link.
		h.srv.OnAddrChanged(func(addr string) {
			h.mu.Lock()
			h.base = ""
			h.stranger = ""
			h.mu.Unlock()
			h.log.Printf("host: listening moved to %s", addr)
			h.kick()
		})
	}

	// The tray panel is the only window this app ever opens. Closing it
	// must not quit the shell, which is what "last window closed" means
	// without a listener.
	mygo.App.OnWindowAllClosed(func() {})

	// The shell has no visible window, so App Nap would throttle the
	// listener that the panel and the boards depend on. KeepRunning holds
	// an idle-sleep-allowed activity: the Mac still sleeps when idle.
	// KeepAwake would keep the whole machine up, which it must not.
	h.release = mygo.Power.KeepRunning("serving the Today panel and boards")

	// Session end cannot be canceled, so the cleanup has to finish
	// synchronously inside the hook before the process goes away.
	mygo.App.OnBeforeQuit(func(e *mygo.QuitEvent) {
		reason := "quit"
		if e.SessionEnding {
			reason = "session end"
		}
		// Quitting is also when a verified update gets installed, if one is
		// waiting: the script waits for this PID, so starting it here is safe.
		h.maybeInstallOnQuit()
		h.close(reason)
	})

	mygo.Power.OnResume(func() {
		if !h.isRemote() {
			h.srv.ForceFullRefresh()
		}
		h.kick()
		// A Mac asleep for days never receives the timer tick; catch up on
		// the update check once the network is back.
		go h.autoCheck()
	})

	// Nothing to do on suspend: the store is in WAL mode and every write is
	// already durable. The line is here so a wake that loses frames can be
	// told apart from one that never slept.
	mygo.Power.OnSuspend(func() {
		h.log.Printf("host: system sleeping; next wake forces a full repaint")
	})

	// The tray is built without a menu on purpose: a tray that owns a menu
	// never reports a left click (mygo: "OnClick is called when the icon is
	// clicked and it has no menu"), and the left click is the panel. The menu
	// is set just for the duration of a right click instead.
	initTitle, initIcon := h.trayVisual()
	tray, err := mygo.NewTray(mygo.TrayOptions{
		ID:              "today",
		Icon:            initIcon,
		IconIsTemplate:  true,
		Title:           initTitle,
		MonospacedTitle: false,
		ToolTip:         "Today",
	})
	if err != nil {
		h.log.Printf("host: tray: %v", err)
		mygo.App.Quit()
		return
	}
	h.tray = tray
	activeHost.Store(h)
	h.createPanel()
	tray.OnClick(func() { h.togglePanel() })
	tray.OnRightClick(func() {
		// Close the panel first: a native menu over a popover steals the
		// keyboard from it, and the flyout would close under the menu.
		h.hidePanel()
		tray.SetMenu(h.buildMenu())
		defer tray.SetMenu(nil)
		tray.PopUpMenu()
	})
	// Proactively reveal the popover once ready so launching Today.app gives
	// immediate visual feedback instead of looking like nothing happened.
	h.showPanel()
	if !h.isRemote() {
		h.srv.OnSettingsChanged(func(old, new map[string]string) {
			// Keep the host's snapshot current before any handler reads it in a
			// goroutine; refresh() later finds nothing changed and does not repeat
			// the login-item hook.
			h.setSettings(new)
			if old["open_at_login"] != new["open_at_login"] {
				h.applyLoginItem(new["open_at_login"] == "true")
			}
			if old["localnet_request"] != new["localnet_request"] {
				h.openLocalNetworkSettings()
			}
			if old["update_feed"] != new["update_feed"] {
				go h.onUpdateFeedChanged(new["update_feed"])
			}
			if old["update_auto_download"] != new["update_auto_download"] {
				if new["update_auto_download"] == "true" {
					h.maybeScheduleAutoDownload()
				} else {
					h.cancelAutoDownloadWatch()
				}
			}
			h.kick()
		})
	}

	// A leftover Today.app.old from the previous update is removed once this
	// version has been running for a while (the check is cheap and idempotent).
	go h.signalStarted()
	// Ask for local network access on first launch instead of the first time a
	// board times out: the alert belongs to the person's first minute with the
	// app, and macOS only asks when the app dials a LAN address (TN3179).
	if !h.isRemote() {
		go h.probeLocalNetwork(true)
	}
	go h.loop()
	go h.updateLoop()
}

// probeLocalNetwork dials our own LAN address. With `announce` the result goes
// to the log and (once) to the settings page; the recurring probe stays quiet.
func (h *Host) probeLocalNetwork(announce bool) {
	if h.dev {
		// A command-line process is not subject to local network privacy.
		h.setLocalNetwork(LocalNetworkOK, time.Time{})
		return
	}
	timeout := time.Second
	if announce {
		// The first probe waits for the alert: macOS holds the connection
		// until the person answers, and a short timeout would record "unknown"
		// while the dialog is still on screen.
		timeout = 2 * time.Minute
	}
	state, target := TriggerLocalNetwork(h.srv.Port(), timeout)
	if state == LocalNetworkUnknown && !announce {
		// A transient timeout (sleep, Wi-Fi reassociating) must not replace a
		// known-good answer with a warning.
		h.mu.Lock()
		prev := h.localNet
		h.mu.Unlock()
		if prev == LocalNetworkOK {
			return
		}
	}
	h.setLocalNetwork(state, time.Now())
	if announce {
		h.log.Printf("host: local network access: %s (%s)", state, target)
	}
}

func (h *Host) setLocalNetwork(s LocalNetworkState, at time.Time) {
	h.mu.Lock()
	prev := h.localNet
	h.localNet = s
	if !at.IsZero() {
		h.localNetAt = at
	}
	h.mu.Unlock()
	if prev == s {
		return
	}
	_, err := h.srv.UpdateSettings(context.Background(), map[string]string{
		"localnet_state":  string(s),
		"localnet_detail": LocalNetworkExplanation(s, LocalNetworkTarget()),
		"localnet_adhoc":  boolString(AdhocSigned()),
	})
	if err != nil {
		h.log.Printf("host: local network state: %v", err)
	}
}

func (h *Host) localNetworkState() LocalNetworkState {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.localNet
}

// RequestLocalNetwork is the one path behind the menu item and the settings
// button: trigger again, and if the answer is still no, open the pane where
// the switch lives. macOS cannot show the alert twice.
func (h *Host) RequestLocalNetwork() {
	if h.dev {
		return
	}
	state, _ := TriggerLocalNetwork(h.srv.Port(), time.Second)
	h.setLocalNetwork(state, time.Now())
	if state == LocalNetworkOK {
		h.notify("本地网络已允许", "手机和显示屏现在可以连入。")
		h.kick()
		return
	}
	_ = mygo.Shell.OpenExternal(localNetworkURL)
	h.kick()
}

// openLocalNetworkSettings is what the settings page's button pokes through.
func (h *Host) openLocalNetworkSettings() {
	go func() {
		state, _ := TriggerLocalNetwork(h.srv.Port(), time.Second)
		h.setLocalNetwork(state, time.Now())
		if state != LocalNetworkOK {
			_ = mygo.Shell.OpenExternal(localNetworkURL)
		}
		h.kick()
	}()
}

// cachedBase is the last verified loopback prefix. Menu building must never
// block on the network, so it reads the value the probe loop refreshed.
func (h *Host) cachedBase() string {
	h.mu.Lock()
	base := h.base
	h.mu.Unlock()
	if base != "" {
		return base
	}
	return "http://" + webAddr(h.srv.Addr())
}

// noteStranger records whether some other program answers our port on
// loopback, so the menu can say so instead of silently sending users to it.
func (h *Host) noteStranger() {
	hp := h.strangerOn()
	base, ok := probeBase(h.srv.Addr(), h.srv.InstanceID())
	h.mu.Lock()
	changed := h.stranger != hp
	h.stranger = hp
	if ok {
		h.base = base
	} else if h.base == "" {
		h.base = "http://" + webAddr(h.srv.Addr())
	}
	h.mu.Unlock()
	if changed {
		if hp != "" {
			h.log.Printf("host: %s answers but is not Today; tray links avoid it", hp)
		}
		h.kick()
	}
}

const kickDebounce = 50 * time.Millisecond

func (h *Host) kick() {
	h.kickMu.Lock()
	if h.kickTimer == nil {
		h.kickTimer = time.AfterFunc(kickDebounce, func() {
			select {
			case h.wake <- struct{}{}:
			default:
			}
		})
	} else {
		h.kickTimer.Reset(kickDebounce)
	}
	h.kickMu.Unlock()
}

func (h *Host) loop() {
	if h.isRemote() {
		ticker := time.NewTicker(30 * time.Second)
		defer ticker.Stop()
		h.refresh()
		for {
			select {
			case <-h.done:
				return
			case <-ticker.C:
				h.refresh()
			case <-h.wake:
				h.refresh()
			}
		}
	}
	// The health probe is deliberately slow: it only feeds the status menu, and
	// tolerates a stale answer.
	go func() {
		for {
			select {
			case <-h.done:
				return
			case <-time.After(30 * time.Second):
			}
			h.noteStranger()
		}
	}()
	ticker := time.NewTicker(10 * time.Second)
	defer ticker.Stop()
	probe := time.NewTicker(60 * time.Second)
	defer probe.Stop()
	for {
		select {
		case <-h.done:
			return
		case <-ticker.C:
			h.refresh()
		case <-probe.C:
			go h.probeLocalNetwork(false)
			h.refresh()
		case <-h.wake:
			h.refresh()
		}
	}
}

func (h *Host) refresh() {
	if h.isRemote() {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if st, _, _, err := h.remote.Settings(ctx); err == nil {
			st = h.mergeClientPrefs(st)
			if h.setSettings(st) {
				h.applyLoginItem(st["open_at_login"] == "true")
			}
		}
		if devices, err := h.remoteDevicesAsHost(ctx); err == nil {
			h.mu.Lock()
			h.devices = devices
			h.mu.Unlock()
			h.checkDeviceNotifications(devices)
		}
		if today, err := h.remote.Today(ctx); err == nil {
			rems := make([]dueReminderItem, 0, len(today.Items))
			for _, it := range today.Items {
				if it.Status == store.StatusCancelled {
					continue
				}
				rems = append(rems, dueReminderItem{
					ID: it.ID, Title: it.Title, ReminderAt: it.ReminderAt, Done: it.Done(),
				})
			}
			h.checkDueReminders(time.Now(), rems)
			h.checkOverdueNotification(today.Day.Key, len(today.Carried))
		}
		if subResp, err := h.remote.Subscriptions(ctx); err == nil {
			todayKey := subResp.Today
			if todayKey == "" {
				todayKey = time.Now().Format("2006-01-02")
			}
			h.checkSubscriptionNotifications(todayKey, subResp.Subscriptions)
		}
		if h.tray != nil {
			title, icon := h.trayVisual()
			h.tray.SetTitle(title)
			h.tray.SetIcon(icon, true)
		}
		return
	}
	settings, err := h.srv.Settings(context.Background())
	if err != nil {
		h.log.Printf("host: refresh settings: %v", err)
		return
	}
	changed := h.setSettings(settings)
	if changed {
		h.applyLoginItem(settings["open_at_login"] == "true")
	}
	// Cache the device list the menu will show; the alert dot and the menu
	// then agree without a second database read.
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	if devices, err := h.srv.Devices(ctx); err == nil {
		h.mu.Lock()
		h.devices = devices
		h.mu.Unlock()
		h.checkDeviceNotifications(devices)
	}
	if items, err := h.srv.TodayItems(ctx); err == nil {
		rems := make([]dueReminderItem, 0, len(items))
		for _, it := range items {
			rems = append(rems, dueReminderItem{
				ID: it.ID, Title: it.Title, ReminderAt: it.ReminderAt, Done: it.Done,
			})
		}
		h.checkDueReminders(time.Now(), rems)
	}
	if h.nativeNotifyAllowed("reminder") {
		todayKey := time.Now().Format("2006-01-02")
		if subs, _, err := h.srv.Service().ListSubscriptions(ctx, todayKey); err == nil {
			h.checkSubscriptionNotifications(todayKey, subs)
		}
	}
	if h.nativeNotifyAllowed("overdue") {
		todayKey := time.Now().Format("2006-01-02")
		h.mu.Lock()
		checked := h.lastOverdueNotifyDay == todayKey
		h.mu.Unlock()
		if !checked {
			if groups, err := h.srv.Service().Upcoming(ctx); err == nil {
				overdueCount := 0
				for _, g := range groups {
					if g.Label == "已逾期" {
						overdueCount = len(g.Items)
						break
					}
				}
				h.checkOverdueNotification(todayKey, overdueCount)
			}
		}
	}
	cancel()
	if h.tray != nil {
		title, icon := h.trayVisual()
		h.tray.SetTitle(title)
		h.tray.SetIcon(icon, true)
	}
}

// refresh paints the tray after this cache update releases h.mu.
func (h *Host) setSettings(next map[string]string) bool {
	h.mu.Lock()
	changed := false
	for _, k := range []string{"tray_title", "tray_mode", "open_at_login"} {
		if h.settings == nil || h.settings[k] != next[k] {
			changed = true
		}
	}
	h.settings = next
	themeMode := next["theme"]
	uiStyle := next["ui_style"]
	h.mu.Unlock()
	h.syncNativeThemeIfIdle(themeMode, uiStyle)
	return changed
}

func (h *Host) setting(key string) string {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.settings[key]
}

// scheduleClipboardClear empties the clipboard after a minute, but only if it
// still holds what we put there. A person who copied a URL in between keeps it.
func (h *Host) scheduleClipboardClear(copied string) {
	go func() {
		select {
		case <-h.done:
			return
		case <-time.After(60 * time.Second):
		}
		if clipboardClearDue(mygo.Clipboard.ReadText(), copied) {
			mygo.Clipboard.WriteText("")
		}
	}()
}

func (h *Host) writeClipboardTemp(pw string) {
	if h.copyClipboard != nil {
		h.copyClipboard(pw)
		return
	}
	mygo.Clipboard.WriteText(pw)
	h.scheduleClipboardClear(pw)
}

// openLocal opens a page inside the embedded workspace window.
func (h *Host) openLocal(path string) {
	h.openWebWindow(path)
}

func (h *Host) applyLoginItem(on bool) {
	h.mu.Lock()
	ready := h.appReady
	h.mu.Unlock()
	if !ready {
		return
	}
	if mygo.App.OpenAtLogin() == on {
		return
	}
	if err := mygo.App.SetOpenAtLogin(on); err != nil {
		h.log.Printf("host: open at login: %v", err)
	}
}

// trayMode resolves the menu-bar title style. tray_mode is the current key;
// the old boolean tray_title is still read so an existing database keeps its
// choice after the upgrade.
func (h *Host) trayMode() string {
	if v := h.setting("tray_mode"); v != "" {
		return v
	}
	if h.setting("tray_title") == "true" {
		return "progress"
	}
	return "icon"
}

// nextItem is the first item that is neither done nor overdue, formatted as "10:00 Standup".
// It returns "" when everything is done (the caller shows ✓) or the list is
// empty.
func (h *Host) nextItem(items []server.HostItem) string {
	now := time.Now()
	var best *server.HostItem
	for i := range items {
		it := items[i]
		if it.Done || it.At == nil {
			continue
		}
		if it.At.Before(now) {
			continue
		}
		if best == nil || it.At.Before(*best.At) {
			best = &items[i]
		}
	}
	if best == nil {
		return ""
	}
	label := best.Title
	if r := []rune(label); len(r) > 8 {
		label = string(r[:8]) + "…"
	}
	return best.At.Format("15:04") + " " + label
}

func (h *Host) title() string {
	title, _ := h.trayVisual()
	return title
}

// iconForState chooses the menu-bar glyph. The alert dot appears for the
// states the person can act on: a board missing for a while, the local
// network permission refused, or a disconnected remote backend.
func (h *Host) iconForState() []byte {
	return h.baseTrayIcon(h.hasAlert())
}

// staleDeviceAfter is how long a board may miss its one-minute poll before the
// menu bar says something is wrong. Three misses is the same window the menu
// and the settings card call "online".
const staleDeviceAfter = server.OnlineWindow

// staleDevices reports whether any live board has been missing longer than
// staleDeviceAfter. It reads the cached device list the refresh loop already
// fetches, so the 2 s tick does not hit the database.
func (h *Host) staleDevices() bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	for _, d := range h.devices {
		if d.Online {
			continue
		}
		if d.LastSeen == nil {
			return true
		}
		if time.Since(*d.LastSeen) > staleDeviceAfter {
			return true
		}
	}
	return false
}

// baseURL returns the loopback prefix that demonstrably reaches this process.
// The probe runs per call (a cached answer could go stale if the port holder
// changes) but a previous good value is kept as the fallback.
func (h *Host) baseURL() string {
	if h.isRemote() {
		return h.remoteBaseURL()
	}
	want := h.srv.InstanceID()
	if base, ok := probeBase(h.srv.Addr(), want); ok {
		h.mu.Lock()
		h.base = base
		h.mu.Unlock()
		return base
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.base != "" {
		return h.base
	}
	return "http://" + webAddr(h.srv.Addr())
}

// strangerOn reports a loopback address that answers our port but is not this
// process, so tray links avoid it.
func (h *Host) strangerOn() string {
	port := portOf(h.srv.Addr())
	if port == "" {
		return ""
	}
	want := h.srv.InstanceID()
	client := &http.Client{Timeout: 300 * time.Millisecond}
	for _, host := range []string{"127.0.0.1", "::1"} {
		hp := net.JoinHostPort(host, port)
		resp, err := client.Get("http://" + hp + "/healthz")
		if err != nil {
			continue
		}
		id := resp.Header.Get("X-Today-Instance")
		_ = resp.Body.Close()
		if id != want {
			return hp
		}
	}
	return ""
}

// Keep the WebView loaded between opens so its theme, content and size never
// flash through their initial states. All panel state lives on the UI thread.
func (h *Host) showPanel() {
	if h == nil || h.tray == nil {
		return
	}
	h.mu.Lock()
	if h.panelWanted && time.Since(h.lastPanelShow) < 400*time.Millisecond {
		h.mu.Unlock()
		return
	}
	h.lastPanelShow = time.Now()
	h.mu.Unlock()
	h.createPanel()
	if h.panel == nil {
		return
	}
	h.panelWanted = true
	if h.panelReady {
		h.panel.SetAnchor(mygo.Rectangle{})
		h.panel.Show()
	}
}

func (h *Host) togglePanel() {
	if h.panelWanted {
		h.hidePanel()
		return
	}
	h.showPanel()
}

func (h *Host) hidePanel() {
	h.panelWanted = false
	if h.panel != nil {
		h.panel.Hide()
	}
}

func (h *Host) onPanelClose(e *mygo.CloseEvent) {
	select {
	case <-h.done:
		return // The app is quitting; allow the cached window to close.
	default:
		e.PreventDefault()
		h.hidePanel()
	}
}

func (h *Host) createPanel() {
	if h.panel != nil {
		return
	}
	if h.tray == nil {
		return
	}
	// A vibrancy surface with the system's own corner radius, not NSPopover:
	// the panel is a card, and an arrow pointing at the icon would read as a
	// tooltip. Focusable closes it on the first click outside, as a menu does.
	panel := mygo.NewFlyout(mygo.FlyoutOptions{
		Hidden:       true,
		Tray:         h.tray,
		Placement:    mygo.PlacementBottom,
		Gap:          6,
		Width:        376,
		MinWidth:     376,
		MaxWidth:     376,
		FitContent:   true,
		Focusable:    true,
		Shadow:       true,
		Vibrancy:     mygo.VibrancyPopover,
		CornerRadius: 12,
		URL:          "/panel",
	})
	// Use a floating panel so macOS input method candidates can sit above it.
	panel.SetAlwaysOnTop(true)
	h.panel = panel
	panel.OnReadyToShow(func() {
		h.panelReady = true
		if h.panelWanted {
			panel.SetAnchor(mygo.Rectangle{})
			panel.Show()
		}
	})
	panel.OnClose(h.onPanelClose)
	panel.OnClosed(func() {
		if h.panel == panel {
			h.panel = nil
			h.panelReady = false
			h.panelWanted = false
		}
	})
}

func (h *Host) open(path string) {
	h.openWebWindow(path)
}

func webAddr(addr string) string {
	host, port, err := net.SplitHostPort(addr)
	if err != nil {
		return addr
	}
	if host == "" || host == "0.0.0.0" || host == "::" {
		host = "127.0.0.1"
	}
	if strings.Contains(host, ":") {
		return "[" + host + "]:" + port
	}
	return host + ":" + port
}

// lanAddr returns the address other devices on the network can use. It picks
// the first private IPv4 interface address, and falls back to the loopback
// prefix when the machine is offline.
func (h *Host) lanAddr() string {
	port := portOf(h.srv.Addr())
	addrs, err := net.InterfaceAddrs()
	if err == nil && port != "" {
		for _, a := range addrs {
			ipnet, ok := a.(*net.IPNet)
			if !ok || ipnet.IP.IsLoopback() {
				continue
			}
			ip4 := ipnet.IP.To4()
			if ip4 == nil || !ip4.IsPrivate() {
				continue
			}
			return "http://" + net.JoinHostPort(ip4.String(), port)
		}
	}
	return h.baseURL()
}

// refreshMenu is the one place that rebuilds the tray title and icon after a
// change, since the menu itself has no window to update: it is built on the
// spot by the right-click handler. Nothing is stored here — a Menu is only
// worth building when the person is about to look at it, and the fields it
// reads are already fresh in h.settings and h.devices.
func (h *Host) refreshMenu() {
	if h.tray == nil {
		return
	}
	title, icon := h.trayVisual()
	h.tray.SetTitle(title)
	h.tray.SetIcon(icon, true)
}

// checkUpdate asks the configured feed once. The menu label doubles as the
// result: it becomes clickable only when a newer release exists.
func (h *Host) checkUpdate() {
	h.mu.Lock()
	if h.updating {
		h.mu.Unlock()
		return
	}
	h.updating = true
	h.mu.Unlock()
	h.refreshMenu()

	feed := h.effectiveUpdateFeed()
	if feed == "" {
		h.finishUpdate("", "")
		h.notify("Today 更新", "还没有配置更新源，先在设置里填写。")
		return
	}
	// The update feed is an internet request: it goes through the proxy the
	// person configured, the same client WeatherAPI uses.
	httpClient := &http.Client{Timeout: 15 * time.Second}
	if !h.isRemote() && h.srv != nil {
		httpClient = h.srv.OutboundAPIClient()
	}
	rel, err := fetchRelease(context.Background(), feed, httpClient)
	if err != nil {
		if h.log != nil {
			h.log.Printf("host: update check (%s): %v", feed, err)
		}
		h.finishUpdate("", "")
		h.notify("检查更新失败", explainUpdateError(err))
		return
	}
	if newerVersion(rel.Version, Version) {
		h.finishUpdate(rel.Version, rel.URL)
		h.notify("Today 有新版本 "+rel.Version, "点菜单栏的“有新版本”打开下载页。")
		return
	}
	h.finishUpdate("", "")
	h.notify("Today 已是最新版本", "当前 "+Version+"。")
}

func (h *Host) finishUpdate(latest, url string) {
	h.mu.Lock()
	h.updating = false
	h.latest = latest
	h.updateURL = url
	h.mu.Unlock()
	h.refreshMenu()
}

func (h *Host) lang() string {
	setting := ""
	if h != nil {
		setting = h.setting("language")
	}
	env := os.Getenv("LC_ALL")
	if env == "" {
		env = os.Getenv("LANG")
	}
	return i18n.Resolve(setting, env)
}

func (h *Host) notify(title, body string) {
	_ = h.sendNativeNotification("today-update", title, body, "")
}

type dueReminderItem struct {
	ID         string
	Title      string
	ReminderAt *time.Time
	Done       bool
}

const (
	reminderLookback  = 2 * time.Minute
	reminderLookahead = 15 * time.Second
	reminderKeepTTL   = 24 * time.Hour
)

// checkDueReminders sends at most one native macOS notification per item+reminder_at
// when the timestamp falls inside [now-2m, now+15s], pruning entries older than 24h.
func (h *Host) checkDueReminders(now time.Time, items []dueReminderItem) {
	allowed := h.nativeNotifyAllowed("reminder")
	remTitle := i18n.Pick(h.lang(), "待办提醒", "Task Reminder")
	var toNotify []pendingNotification
	h.mu.Lock()
	if h.notifiedReminders == nil {
		h.notifiedReminders = make(map[string]time.Time)
	}
	for k, at := range h.notifiedReminders {
		if now.Sub(at) > reminderKeepTTL {
			delete(h.notifiedReminders, k)
		}
	}
	if !allowed {
		h.mu.Unlock()
		return
	}
	for _, it := range items {
		if it.Done || it.ReminderAt == nil || it.ID == "" {
			continue
		}
		rem := *it.ReminderAt
		if rem.Before(now.Add(-reminderLookback)) || rem.After(now.Add(reminderLookahead)) {
			continue
		}
		key := it.ID + "@" + rem.UTC().Format(time.RFC3339)
		if _, seen := h.notifiedReminders[key]; seen {
			continue
		}
		h.notifiedReminders[key] = now
		toNotify = append(toNotify, pendingNotification{
			id:         "today-rem-" + it.ID + "-" + rem.UTC().Format("200601021504"),
			title:      remTitle,
			body:       it.Title,
			targetPath: "/?item=" + it.ID,
		})
	}
	h.mu.Unlock()
	for _, n := range toNotify {
		_ = h.sendNativeNotification(n.id, n.title, n.body, n.targetPath)
	}
}

// close releases the App Nap activity and runs the process cleanup once. The
// quit hook fires on a normal quit and again when the OS ends the session, so
// the work has to be idempotent; it also has to be synchronous, because the
// process may go away as soon as the hook returns.
func (h *Host) close(reason string) {
	h.stopOnce.Do(func() { close(h.done) })
	h.kickMu.Lock()
	if h.kickTimer != nil {
		h.kickTimer.Stop()
		h.kickTimer = nil
	}
	h.kickMu.Unlock()
	h.mu.Lock()
	if h.nativeThemeTimer != nil {
		h.nativeThemeTimer.Stop()
		h.nativeThemeTimer = nil
	}
	release, shutdown := h.release, h.shutdown
	h.release, h.shutdown = nil, nil
	h.mu.Unlock()
	if release == nil && shutdown == nil {
		return
	}
	if release != nil {
		release()
	}
	if shutdown != nil {
		if err := shutdown(); err != nil {
			h.log.Printf("host: %s: cleanup: %v", reason, err)
			return
		}
		h.log.Printf("host: %s: server stopped", reason)
	}
}

// buildMenu renders the tray menu. It is rebuilt on every open and every 60 s,
// so the checkboxes and the device subtitles stay current.
func (h *Host) buildMenu() *mygo.Menu {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	if h.isRemote() {
		return h.buildRemoteMenu(ctx)
	}
	lang := h.lang()
	devices, _ := h.srv.Devices(ctx)
	total, done, _ := h.srv.TodaySummary(ctx)

	statusLabel := i18n.Pick(lang, "服务：运行中", "Server: Running")
	if note := h.srv.BindNote(); note != "" {
		statusLabel = i18n.Pick(lang, "服务：原端口被占用，已改用 "+h.srv.Port(), "Server: Port in use, using "+h.srv.Port())
	}
	h.mu.Lock()
	stranger := h.stranger
	localNet := h.localNet
	h.mu.Unlock()
	if stranger != "" {
		statusLabel = i18n.Pick(lang, "服务：端口被占用（"+stranger+"）", "Server: Port in use ("+stranger+")")
	}
	localNetWarn := !h.dev && LocalNetworkNeedsAttention(localNet)
	localNetHide := localNet == LocalNetworkOK

	// Keep visible header text short; weather and development details are on hover.
	now := time.Now()
	lunar := ""
	headerLabel := now.Format("Jan 2") + " · " + weekdayEN[now.Weekday()]
	if lang != i18n.LangEN {
		lunar = lunarLabel(now)
		headerLabel = now.Format("1月2日") + " " + weekdayZH[now.Weekday()]
	}
	subtitle := lunar
	if h.dev {
		devTag := i18n.Pick(lang, "开发模式", "Dev mode")
		if subtitle != "" {
			subtitle += " · " + devTag
		} else {
			subtitle = devTag
		}
	}
	if w := h.weatherLine(ctx); w != "" {
		if subtitle != "" {
			subtitle += " · " + w
		} else {
			subtitle = w
		}
	}
	header := &mygo.MenuItem{
		Label:    headerLabel,
		Subtitle: lunar,
		ToolTip:  subtitle,
		Disabled: true,
	}

	// Devices submenu: one row per board, with preview / refresh / test tone.
	deviceItems := make([]*mygo.MenuItem, 0, len(devices)*4)
	for _, d := range devices {
		deviceItems = append(deviceItems, &mygo.MenuItem{
			Label:    deviceLabel(d),
			Subtitle: deviceSubtitle(d, lang),
			Submenu: []*mygo.MenuItem{
				{Label: i18n.Pick(lang, "预览画面", "Preview"), Click: func(*mygo.MenuItem, *mygo.Window) {
					h.openSettings("devices")
				}},
				{Label: i18n.Pick(lang, "立即刷新", "Refresh now"), Click: func(*mygo.MenuItem, *mygo.Window) {
					h.srv.ForceRefresh(d.ID)
					h.notify(i18n.Pick(lang, "已请求刷新", "Refresh queued"), i18n.Pick(lang, deviceLabel(d)+" 会在 1 分钟内重画。", deviceLabel(d)+" will redraw within 1 minute."))
					h.kick()
				}},
				{Label: i18n.Pick(lang, "试听提示音", "Test sound"), Click: func(*mygo.MenuItem, *mygo.Window) {
					h.srv.RequestPreview(d.ID)
					h.notify(i18n.Pick(lang, "试听已排队", "Sound queued"), i18n.Pick(lang, d.ID+" 会在 1 分钟内响一声。", d.ID+" will chime within 1 minute."))
					h.kick()
				}},
			},
		})
	}
	if len(deviceItems) == 0 {
		deviceItems = append(deviceItems, &mygo.MenuItem{Label: i18n.Pick(lang, "还没有设备", "No devices yet"), Disabled: true})
	}

	accessItems := []*mygo.MenuItem{
		{Label: i18n.Pick(lang, "复制局域网地址", "Copy LAN URL"),
			Click: func(*mygo.MenuItem, *mygo.Window) { mygo.Clipboard.WriteText(h.lanAddr()) }},
	}
	if !localNetHide {
		accessItems = append(accessItems, &mygo.MenuItem{
			Label:   i18n.Pick(lang, "允许本地网络", "Allow local network"),
			ToolTip: i18n.Pick(lang, "显示屏需要本地网络权限才能连接", "Local network permission is required for the display"),
			Disabled: !localNetWarn,
			Click:    func(*mygo.MenuItem, *mygo.Window) { go h.RequestLocalNetwork() },
		})
	}

	menu := []*mygo.MenuItem{
		header,
		mygo.Separator(),
		{Label: i18n.Pick(lang, "添加事项", "Add Task"), Accelerator: "CmdOrCtrl+N",
			Click: func(*mygo.MenuItem, *mygo.Window) { go h.openLocal("/?focus=add") }},
		mygo.Separator(),
		{Label: i18n.Pick(lang, "今天", "Today"), Accelerator: "CmdOrCtrl+O",
			Click: func(*mygo.MenuItem, *mygo.Window) { go h.openLocal("/") }},
		{Label: i18n.Pick(lang, "四象限", "Matrix"),
			Click: func(*mygo.MenuItem, *mygo.Window) { go h.openLocal("/matrix") }},
		{Label: i18n.Pick(lang, "日历", "Calendar"),
			Click: func(*mygo.MenuItem, *mygo.Window) { go h.openLocal("/calendar") }},
		{Label: i18n.Pick(lang, "收集箱", "Inbox"),
			Click: func(*mygo.MenuItem, *mygo.Window) { go h.openLocal("/inbox") }},
		mygo.Separator(),
		{Label: i18n.Pick(lang, "设备", "Devices"), Submenu: deviceItems},
		{Label: i18n.Pick(lang, "访问与连接", "Access & Connection"), Submenu: accessItems},
		mygo.Separator(),
		{Label: i18n.Pick(lang, "设置", "Settings"), Accelerator: "CmdOrCtrl+,",
			Click: func(*mygo.MenuItem, *mygo.Window) { h.openSettings("") }},
		h.updateMenuItem(),
		{Label: i18n.Pick(lang, "服务状态", "Server Status"), Submenu: []*mygo.MenuItem{
			{Label: statusLabel, Disabled: true},
			{Label: fmt.Sprintf(i18n.Pick(lang, "今日：%d/%d", "Today: %d/%d"), done, total), Disabled: true},
			{Label: i18n.Pick(lang, "监听 ", "Listen ") + h.srv.Addr(), Disabled: true},
			{Label: i18n.Pick(lang, "内网链接 ", "LAN URL ") + h.cachedBase(), Disabled: true},
		}},
		mygo.Separator(),
		{Role: mygo.RoleQuit, Label: i18n.Pick(lang, "退出 Today", "Quit Today"), Accelerator: "CmdOrCtrl+Q"},
	}
	return mygo.NewMenu(menu)
}

// buildRemoteMenu builds the tray menu when connected to a remote backend.
func (h *Host) buildRemoteMenu(ctx context.Context) *mygo.Menu {
	lang := h.lang()
	today, todayErr := h.remote.Today(ctx)
	devices, _ := h.remoteDevicesAsHost(ctx)
	connected, lastErr := h.remote.status()
	statusLabel := i18n.Pick(lang, "远程：已连接", "Remote: Connected")
	if todayErr != nil || !connected {
		if lastErr != "" {
			statusLabel = i18n.Pick(lang, "远程：已断开（"+lastErr+"）", "Remote: Disconnected ("+lastErr+")")
		} else {
			statusLabel = i18n.Pick(lang, "远程：未连接", "Remote: Not connected")
		}
	}
	now := time.Now()
	lunar := ""
	headerLabel := now.Format("Jan 2") + " · " + weekdayEN[now.Weekday()]
	if lang != i18n.LangEN {
		lunar = lunarLabel(now)
		headerLabel = now.Format("1月2日") + " " + weekdayZH[now.Weekday()]
	}
	headerSub := lunar
	if todayErr == nil && connected {
		if acc, err := h.remote.Account(ctx); err == nil && acc.Username != "" {
			roleLabel := i18n.Pick(lang, "成员", "Member")
			if acc.IsAdmin {
				roleLabel = i18n.Pick(lang, "管理员", "Admin")
			}
			acctLabel := "@" + acc.Username + " · " + roleLabel
			if lunar != "" {
				headerSub = acctLabel + " · " + lunar
			} else {
				headerSub = acctLabel
			}
		}
	}
	header := &mygo.MenuItem{
		Label:    headerLabel,
		Subtitle: headerSub,
		ToolTip:  statusLabel,
		Disabled: true,
	}

	deviceItems := make([]*mygo.MenuItem, 0, len(devices))
	for _, d := range devices {
		id := d.ID
		themeMenu := make([]*mygo.MenuItem, 0, len(store.ValidBoardThemes))
		for _, th := range store.ValidBoardThemes {
			theme := th
			themeMenu = append(themeMenu, &mygo.MenuItem{
				Label: themeLabel(theme, lang), Type: mygo.MenuItemRadio, Checked: d.EffectiveTheme == theme, KeepOpen: true,
				Click: func(*mygo.MenuItem, *mygo.Window) {
					if err := h.remote.SetDeviceTheme(context.Background(), id, theme); err != nil {
						h.log.Printf("host: remote device theme: %v", err)
					}
					h.kick()
				},
			})
		}
		deviceItems = append(deviceItems, &mygo.MenuItem{
			Label:    deviceLabel(d),
			Subtitle: deviceSubtitle(d, lang),
			Submenu: []*mygo.MenuItem{
				{Label: i18n.Pick(lang, "屏幕主题", "Display Theme"), Submenu: themeMenu},
				{Label: i18n.Pick(lang, "立即刷新", "Refresh now"), Click: func(*mygo.MenuItem, *mygo.Window) {
					_ = h.remote.RefreshDevice(context.Background(), id)
					h.notify(i18n.Pick(lang, "已请求刷新", "Refresh queued"), i18n.Pick(lang, deviceLabel(d)+" 会在 1 分钟内重画。", deviceLabel(d)+" will redraw within 1 minute."))
					h.kick()
				}},
				{Label: i18n.Pick(lang, "试听提示音", "Test sound"), Click: func(*mygo.MenuItem, *mygo.Window) {
					_ = h.remote.PreviewSound(context.Background(), id)
					h.notify(i18n.Pick(lang, "试听已排队", "Sound queued"), i18n.Pick(lang, id+" 会在 1 分钟内响一声。", id+" will chime within 1 minute."))
					h.kick()
				}},
			},
		})
	}
	if len(deviceItems) == 0 {
		deviceItems = append(deviceItems, &mygo.MenuItem{Label: i18n.Pick(lang, "还没有设备", "No devices yet"), Disabled: true})
	}

	return mygo.NewMenu([]*mygo.MenuItem{
		header,
		mygo.Separator(),
		{Label: i18n.Pick(lang, "添加事项", "Add Task"), Accelerator: "CmdOrCtrl+N",
			Click: func(*mygo.MenuItem, *mygo.Window) { go h.open("/?focus=add") }},
		mygo.Separator(),
		{Label: i18n.Pick(lang, "今天", "Today"), Accelerator: "CmdOrCtrl+O",
			Click: func(*mygo.MenuItem, *mygo.Window) { go h.open("/") }},
		{Label: i18n.Pick(lang, "四象限", "Matrix"), Click: func(*mygo.MenuItem, *mygo.Window) { go h.open("/matrix") }},
		{Label: i18n.Pick(lang, "日历", "Calendar"), Click: func(*mygo.MenuItem, *mygo.Window) { go h.open("/calendar") }},
		{Label: i18n.Pick(lang, "收集箱", "Inbox"), Click: func(*mygo.MenuItem, *mygo.Window) { go h.open("/inbox") }},
		mygo.Separator(),
		{Label: i18n.Pick(lang, "设备", "Devices"), Submenu: deviceItems},
		{Label: i18n.Pick(lang, "访问与连接", "Access & Connection"), Submenu: []*mygo.MenuItem{
			{Label: statusLabel, Disabled: true},
			{Label: i18n.Pick(lang, "复制远程地址", "Copy Remote URL"),
				Click: func(*mygo.MenuItem, *mygo.Window) { mygo.Clipboard.WriteText(h.remoteBaseURL()) }},
		}},
		mygo.Separator(),
		{Label: i18n.Pick(lang, "设置", "Settings"), Accelerator: "CmdOrCtrl+,",
			Click: func(*mygo.MenuItem, *mygo.Window) { h.openSettings("") }},
		h.updateMenuItem(),
		{Label: i18n.Pick(lang, "服务状态", "Server Status"), Submenu: []*mygo.MenuItem{
			{Label: statusLabel, Disabled: true},
			{Label: fmt.Sprintf(i18n.Pick(lang, "今日：%d/%d", "Today: %d/%d"), today.Done, today.Total), Disabled: true},
			{Label: i18n.Pick(lang, "远程地址 ", "Remote URL ") + h.remoteBaseURL(), Disabled: true},
		}},
		mygo.Separator(),
		{Role: mygo.RoleQuit, Label: i18n.Pick(lang, "退出 Today", "Quit Today"), Accelerator: "CmdOrCtrl+Q"},
	})
}

func themeLabel(theme string, lang ...string) string {
	en := len(lang) > 0 && lang[0] == i18n.LangEN
	switch theme {
	case "desk-split":
		if en {
			return "Desk Calendar"
		}
		return "双栏台历"
	case "swiss-clock":
		if en {
			return "Swiss Clock"
		}
		return "瑞士大时钟"
	case "bento-ink":
		if en {
			return "Bento Ink"
		}
		return "Bento 卡片"
	case "timeline":
		if en {
			return "Timeline"
		}
		return "今日时间轴"
	case "life-board":
		if en {
			return "Life Board"
		}
		return "生活仪表盘"
	case "zen-paper":
		if en {
			return "Zen Paper"
		}
		return "极简日签"
	case "dense-list":
		if en {
			return "Dense List"
		}
		return "密集清单"
	default:
		return theme
	}
}

func deviceLabel(d server.HostDevice) string {
	if d.Name != "" {
		return d.Name
	}
	return d.ID
}

// deviceSubtitle is the one line under a device in the menu:
// e.g. "Online · 76% · 23° 45%" or "Offline 2h".
func deviceSubtitle(d server.HostDevice, lang ...string) string {
	l := i18n.LangZH
	if len(lang) > 0 && lang[0] == i18n.LangEN {
		l = i18n.LangEN
	}
	if !d.Online {
		if d.LastSeen == nil {
			return i18n.Pick(l, "从未连接", "Never connected")
		}
		return i18n.Pick(l, "离线 ", "Offline ") + humanSince(time.Since(*d.LastSeen), l)
	}
	if d.LastSeen != nil && time.Since(*d.LastSeen) > staleDeviceAfter {
		// The online flag is recomputed by server.Devices; this branch only
		// fires when the cached row was built before the window ran out.
		return i18n.Pick(l, "离线 ", "Offline ") + humanSince(time.Since(*d.LastSeen), l)
	}
	parts := []string{i18n.Pick(l, "在线", "Online")}
	if d.BatteryP >= 0 {
		parts = append(parts, fmt.Sprintf("%d%%", d.BatteryP))
	}
	if d.TempC != 0 || d.Humidity != 0 {
		parts = append(parts, fmt.Sprintf("%.0f° %.0f%%", d.TempC, d.Humidity))
	}
	return strings.Join(parts, " · ")
}

// humanSince formats a short elapsed duration for the menu and device rows.
func humanSince(d time.Duration, lang ...string) string {
	en := len(lang) > 0 && lang[0] == i18n.LangEN
	switch {
	case d < time.Minute:
		if en {
			return "just now"
		}
		return "刚刚"
	case d < time.Hour:
		if en {
			return fmt.Sprintf("%dm ago", int(d.Minutes()))
		}
		return fmt.Sprintf("%d 分钟", int(d.Minutes()))
	case d < 24*time.Hour:
		if en {
			return fmt.Sprintf("%dh ago", int(d.Hours()))
		}
		return fmt.Sprintf("%d 小时", int(d.Hours()))
	default:
		if en {
			return fmt.Sprintf("%dd ago", int(d.Hours()/24))
		}
		return fmt.Sprintf("%d 天", int(d.Hours()/24))
	}
}

// weatherLine is the short forecast the header subtitle carries, read from the
// same cache the frame uses (no network here).
func (h *Host) weatherLine(ctx context.Context) string {
	return h.srv.WeatherLine(ctx)
}

var weekdayZH = [...]string{"周日", "周一", "周二", "周三", "周四", "周五", "周六"}
var weekdayEN = [...]string{"Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"}

// trayIcon returns the menu-bar image the tray shows: the embedded artwork
// when it decodes, otherwise the hand-drawn fallback. `alert` adds the small
// solid dot at the top-right, which is the only "needs attention" mark.
func trayIcon(base []byte, alert bool) []byte {
	// resources/gen already drew both states (the alert one carries its corner
	// dot), so the only work here is making sure the bytes are a PNG the tray
	// can decode. The hand-drawn fallback stays for a failed embed.
	if _, err := png.Decode(bytes.NewReader(base)); err == nil {
		return base
	}
	return drawTrayGlyph(alert)
}

func drawTrayGlyph(alert bool) []byte {
	const size = 18
	img := image.NewNRGBA(image.Rect(0, 0, size, size))
	ink := color.NRGBA{A: 255}
	clear := color.NRGBA{}

	// Rounded frame from (2.5,3.5) to (15.5,14.5), radius 2.5, stroke 1.6.
	// Drawn as a 1-px box plus corners approximated with two pixels each,
	// which is what survives at 18 px.
	for x := 4; x <= 14; x++ {
		img.SetNRGBA(x, 3, ink)
		img.SetNRGBA(x, 4, ink)
		img.SetNRGBA(x, 14, ink)
		img.SetNRGBA(x, 15, ink)
	}
	for y := 5; y <= 13; y++ {
		img.SetNRGBA(2, y, ink)
		img.SetNRGBA(3, y, ink)
		img.SetNRGBA(14, y, ink)
		img.SetNRGBA(15, y, ink)
	}
	// Round the corners: drop the outermost pair on each diagonal.
	for _, p := range [][2]int{{2, 5}, {2, 13}, {15, 5}, {15, 13}, {3, 3}, {14, 3}, {3, 15}, {14, 15}} {
		img.SetNRGBA(p[0], p[1], clear)
	}

	// Tick inside the screen: (6,9) -> (8,11) -> (12,6.5), 2 px wide.
	for _, p := range [][2]int{{6, 9}, {7, 9}, {7, 10}, {8, 10}, {8, 11}, {9, 10}, {9, 9}, {10, 8}, {10, 7}, {11, 7}, {11, 6}, {12, 6}} {
		img.SetNRGBA(p[0], p[1], ink)
	}

	if alert {
		// 5 px dot at the top-right, sitting outside the frame like a badge.
		for y := 0; y < 5; y++ {
			for x := 13; x < 18; x++ {
				dx, dy := float64(x)-15.0, float64(y)-2.0
				if dx*dx+dy*dy <= 6.25 {
					img.SetNRGBA(x, y, ink)
				}
			}
		}
	}

	var b bytes.Buffer
	_ = png.Encode(&b, img)
	return b.Bytes()
}

func boolString(b bool) string {
	if b {
		return "true"
	}
	return "false"
}

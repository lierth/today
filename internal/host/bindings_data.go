package host

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"net"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/egoist/mygo"
	"today/internal/boardlink"
	"today/internal/config"
	"today/internal/release"
	"today/internal/server"
	"today/internal/store"
)

// errNoHost is what every binding answers when the panel was built without a
// running host, which only happens while the TypeScript client is generated.
var errNoHost = errors.New("今天没有在运行时没有这个功能")

var errRemotePassword = errors.New("远程模式下请在服务端网页修改密码")

// This file is the settings window's half of the Panel service. It stays a
// thin adapter too: every rule lives in server, the only work here is picking
// the fields the window shows and naming them for TypeScript.

// Tag is one chip under the quick-add field: what the parser found, and the
// exact slice of the draft the × removes.
type Tag struct {
	// Kind is "date", "time" or "repeat".
	Kind string `json:"kind"`
	// Label is what the chip shows (date, time, or recurrence summary).
	Label string `json:"label"`
	// Text is the part of the draft the chip stands for.
	Text string `json:"text"`
}

// DeviceRow is one board in the settings window.
type DeviceRow struct {
	ID             string `json:"id"`
	Name           string `json:"name"`
	Online         bool   `json:"online"`
	Battery        string `json:"battery"`
	Climate        string `json:"climate"`
	Since          string `json:"since"`
	Firmware       string `json:"firmware"`
	City           string `json:"city"`
	Theme          string `json:"theme,omitempty"`
	EffectiveTheme string `json:"effective_theme,omitempty"`
}

// BackupRow is one file in the data tab.
type BackupRow struct {
	Name  string `json:"name"`
	Size  string `json:"size"`
	When  string `json:"when"`
	Where string `json:"where"`
}

// UpdateView is what the about tab shows about updates.
type UpdateView struct {
	Version          string `json:"version"`
	Status           string `json:"status"`
	Latest           string `json:"latest"`
	URL              string `json:"url"`
	Updating         bool   `json:"updating"`
	Ready            bool   `json:"ready"`
	AutoUpdate       bool   `json:"auto_update"`
	LastCheck        string `json:"last_check"`
	State            string `json:"state"`
	Progress         int    `json:"progress"`
	DefaultFeed      string `json:"default_feed"`
	RemoteVersion    string `json:"remote_version,omitempty"`
	RemoteLatest     string `json:"remote_latest,omitempty"`
	RemoteHasUpdate  bool   `json:"remote_has_update,omitempty"`
	RemoteStatus     string `json:"remote_status,omitempty"`
	RemoteURL        string `json:"remote_url,omitempty"`
	RemoteDeployMode string `json:"remote_deploy_mode,omitempty"`
}

// SettingsView is the whole settings payload. One call because the window
// opens as a unit; a round trip per card would pop the cards in one by one.
type SettingsView struct {
	Version      string            `json:"version"`
	Dev          bool              `json:"dev"`
	Settings     map[string]string `json:"settings"`
	Devices      []DeviceRow       `json:"devices"`
	Backups      []BackupRow       `json:"backups"`
	BackupError  string            `json:"backup_error"`
	LastLocal    string            `json:"last_local"`
	LastCloud    string            `json:"last_cloud"`
	CloudOn      bool              `json:"cloud_on"`
	Update       UpdateView        `json:"update"`
	Firmware     string            `json:"firmware"`
	Zones        []string          `json:"zones"`
	LocalNet     string            `json:"local_net"`
	ProxySummary string            `json:"proxy_summary"`
	ListenPort   string            `json:"listen_port"`
	ListenNote   string            `json:"listen_note"`
	DataRoot     string            `json:"data_root"`
	DataNote     string            `json:"data_note"`
	// SourceURL is the project page, built from the repository the release
	// build was stamped with. Empty for a source build, which then shows no
	// link rather than the bare github.com it used to open.
	SourceURL         string `json:"source_url"`
	BackendMode       string `json:"backend_mode,omitempty"`
	RemoteURL         string `json:"remote_url,omitempty"`
	RemoteUsername    string `json:"remote_username,omitempty"`
	RemoteAccountName string `json:"remote_account_name,omitempty"`
	RemoteAccountRole string `json:"remote_account_role,omitempty"`
	RemoteIsAdmin     bool   `json:"remote_is_admin,omitempty"`
	RemoteTokenSet    bool   `json:"remote_token_set,omitempty"`
	RemoteConnected   bool   `json:"remote_connected,omitempty"`
	RemoteError       string `json:"remote_error,omitempty"`
	WeatherKeySet     bool   `json:"weather_key_set,omitempty"`
}

// SettingsData is the settings window's one read.
func (p *Panel) SettingsData(ctx context.Context) (SettingsView, error) {
	if p == nil || p.h == nil {
		return SettingsView{}, errNoHost
	}
	if p.h.isRemote() {
		settings, zones, weatherKeySet, err := p.h.remote.Settings(ctx)
		settings = p.h.mergeClientPrefs(settings)
		remoteUser := ""
		if cfg, cerr := config.Load(p.h.configDir()); cerr == nil {
			remoteUser = cfg.RemoteUsername
		}
		var remoteAccountName, remoteAccountRole string
		var remoteIsAdmin bool
		if acc, aerr := p.h.remote.Account(ctx); aerr == nil {
			if acc.Username != "" {
				remoteUser = acc.Username
			}
			if acc.DisplayName != "" {
				remoteAccountName = acc.DisplayName
			} else {
				remoteAccountName = acc.Username
			}
			remoteAccountRole = acc.Role
			remoteIsAdmin = acc.IsAdmin
		}
		var rows []DeviceRow
		if devices, derr := p.h.remote.Devices(ctx); derr == nil {
			for _, d := range devices {
				rows = append(rows, DeviceRow{
					ID: d.ID, Name: d.Name, Online: d.Online,
					Battery: d.BatteryLabel, Climate: d.Climate, Since: d.Since,
					Firmware: d.Firmware, City: d.City,
					Theme: d.Theme, EffectiveTheme: d.EffectiveTheme,
				})
			}
		}
		p.h.mu.Lock()
		state := p.h.updater.State
		progress := p.h.updater.Progress
		updating := state == release.StateChecking || state == release.StateDownloading ||
			state == release.StateVerifying || state == release.StateInstalling
		ready := state == release.StateReady
		latest, updateURL := "", ""
		if state == release.StateAvailable || state == release.StateDownloading ||
			state == release.StateVerifying || state == release.StateReady {
			latest, updateURL = p.h.updater.Version, p.h.updater.PageURL
		}
		lastCheck := formatCheckTime(p.h.updater.LastCheck)
		p.h.mu.Unlock()
		defFeed := defaultUpdateFeed()
		if defFeed == "" {
			defFeed = release.DefaultUpdateFeed
		}
		upView := UpdateView{
			Version: Version, Status: p.h.updateStatus(), Latest: latest,
			URL: updateURL, Updating: updating, Ready: ready,
			AutoUpdate: autoUpdateAvailable(), LastCheck: lastCheck,
			State: string(state), Progress: progress, DefaultFeed: defFeed,
		}
		// Only query backend update status for admins so member accounts never hit 403.
		if remoteIsAdmin {
			if rUp, rErr := p.h.remote.UpdateStatus(ctx); rErr == nil {
				upView.RemoteVersion = rUp.Version
				upView.RemoteLatest = rUp.Latest
				upView.RemoteHasUpdate = rUp.HasUpdate
				upView.RemoteStatus = rUp.Status
				upView.RemoteURL = rUp.URL
				upView.RemoteDeployMode = rUp.DeployMode
			}
		}
		connected, remErr := p.h.remote.status()
		if err != nil && remErr == "" {
			remErr = err.Error()
		}
		tok, _ := loadRemoteToken(p.h.configDir())
		return SettingsView{
			Version: Version, Dev: p.h.dev, Settings: settings,
			Devices: rows,
			Zones:   zones,
			Update:  upView,
			SourceURL:         sourceURL(),
			BackendMode:       config.ModeRemote,
			RemoteURL:         p.h.remoteBaseURL(),
			RemoteUsername:    remoteUser,
			RemoteAccountName: remoteAccountName,
			RemoteAccountRole: remoteAccountRole,
			RemoteIsAdmin:     remoteIsAdmin,
			RemoteTokenSet:    tok != "",
			RemoteConnected:   connected,
			RemoteError:       remErr,
			WeatherKeySet:     weatherKeySet,
		}, nil
	}
	if p.h.srv == nil {
		return SettingsView{}, errNoHost
	}
	srv := p.h.srv
	settings, err := srv.SettingsSnapshot(ctx)
	if err != nil {
		return SettingsView{}, err
	}
	devices, err := srv.Service().Devices(ctx)
	if err != nil {
		return SettingsView{}, err
	}
	rows := make([]DeviceRow, 0, len(devices))
	for _, d := range devices {
		rows = append(rows, DeviceRow{
			ID: d.ID, Name: d.Name, Online: d.Online,
			Battery: d.BatteryLabel, Climate: d.Climate, Since: d.Since,
			Firmware: d.Firmware, City: d.City,
			Theme: d.Theme, EffectiveTheme: d.EffectiveTheme,
		})
	}
	status := srv.BackupStatus()
	snaps, snapErr := srv.SnapshotList()
	backups := make([]BackupRow, 0, len(snaps))
	for _, s := range snaps {
		where := "本地"
		if s.Cloud {
			where = "iCloud"
		}
		backups = append(backups, BackupRow{
			Name: s.Name, Size: byteSize(s.Size),
			When: s.ModTime.Format("2006-01-02 15:04"), Where: where,
		})
	}
	backupErr := status.Error
	if snapErr != nil {
		backupErr = snapErr.Error()
	}
	fw := srv.FirmwareVersion(ctx)
	p.h.mu.Lock()
	localNet := string(p.h.localNet)
	state := p.h.updater.State
	progress := p.h.updater.Progress
	updating := state == release.StateChecking || state == release.StateDownloading ||
		state == release.StateVerifying || state == release.StateInstalling
	ready := state == release.StateReady
	latest, updateURL := "", ""
	if state == release.StateAvailable || state == release.StateDownloading ||
		state == release.StateVerifying || state == release.StateReady {
		latest, updateURL = p.h.updater.Version, p.h.updater.PageURL
	}
	lastCheck := formatCheckTime(p.h.updater.LastCheck)
	p.h.mu.Unlock()
	defFeed := defaultUpdateFeed()
	if defFeed == "" {
		defFeed = release.DefaultUpdateFeed
	}
	remoteUser := ""
	if cfg, cerr := config.Load(p.h.configDir()); cerr == nil {
		remoteUser = cfg.RemoteUsername
	}
	return SettingsView{
		Version: Version, Dev: p.h.dev, Settings: settings,
		Devices: rows, Backups: backups, BackupError: backupErr,
		LastLocal: status.LastLocal, LastCloud: status.LastCloud, CloudOn: status.CloudOn,
		Update: UpdateView{
			Version: Version, Status: p.h.updateStatus(), Latest: latest,
			URL: updateURL, Updating: updating, Ready: ready,
			AutoUpdate: autoUpdateAvailable(), LastCheck: lastCheck,
			State: string(state), Progress: progress, DefaultFeed: defFeed,
		},
		Firmware:       fw,
		Zones:          srv.ZoneChoices(ctx),
		LocalNet:       localNet,
		ProxySummary:   srv.ProxySummary(ctx),
		ListenPort:     srv.ListenLabel(),
		ListenNote:     srv.BindNote(),
		DataRoot:       p.h.srv.Store().Path(), DataNote: srv.DataNote(),
		SourceURL:      sourceURL(),
		BackendMode:    p.h.mode,
		RemoteURL:      p.h.remoteBaseURL(),
		RemoteUsername: remoteUser,
		RemoteTokenSet: func() bool { t, _ := loadRemoteToken(p.h.configDir()); return t != "" }(),
	}, nil
}

// sourceURL is the GitHub page of the build's own repository.
func sourceURL() string {
	if ReleaseRepo == "" {
		return ""
	}
	return "https://github.com/" + ReleaseRepo
}

// formatCheckTime prints the last update check in local time: "today 09:30" on
// the current day, and a full date for older results.
func formatCheckTime(t time.Time) string {
	if t.IsZero() {
		return ""
	}
	now := time.Now()
	if sameDay(t, now) {
		return "今天 " + t.Format("15:04")
	}
	return t.Format("2006-01-02 15:04")
}

func sameDay(a, b time.Time) bool {
	y1, m1, d1 := a.Date()
	y2, m2, d2 := b.Date()
	return y1 == y2 && m1 == m2 && d1 == d2
}

func byteSize(n int64) string {
	switch {
	case n >= 1<<20:
		return fmt.Sprintf("%.1f MB", float64(n)/(1<<20))
	case n >= 1<<10:
		return fmt.Sprintf("%.0f KB", float64(n)/(1<<10))
	default:
		return strconv.FormatInt(n, 10) + " B"
	}
}

func isMacClientSetting(key string) bool {
	switch key {
	case "open_at_login", "tray_mode", "tray_title",
		"update_auto_check", "update_auto_download", "update_feed", "update_feed_url",
		prefNativeNotifyEnabled, prefNativeNotifyScopes:
		return true
	}
	return false
}

func (h *Host) mergeClientPrefs(dst map[string]string) map[string]string {
	if dst == nil {
		dst = map[string]string{}
	}
	cfg, err := config.Load(h.configDir())
	if err == nil && len(cfg.ClientPrefs) > 0 {
		for k, v := range cfg.ClientPrefs {
			if isMacClientSetting(k) {
				dst[k] = v
			}
		}
	}
	if strings.TrimSpace(dst["update_feed"]) == "" {
		if def := defaultUpdateFeed(); def != "" {
			dst["update_feed"] = def
		}
	}
	return dst
}

// SetSetting writes one key through the server, so the tray menu rebuilds and
// the hooks (login item, local network) run exactly as from the page. In remote
// mode, Mac-local client preferences are saved into config.json (client_prefs)
// instead of being sent to the remote server.
func (p *Panel) SetSetting(ctx context.Context, key, value string) error {
	if p == nil || p.h == nil {
		return errNoHost
	}
	switch key {
	case "ui_style":
		value = strings.TrimSpace(value)
		if !store.IsValidUIStyle(value) {
			return errors.New("界面主题只能是 slate 或 graphite")
		}
		value = store.NormalizeUIStyle(value)
	case "ui_style_light":
		value = strings.TrimSpace(value)
		if !store.IsValidUIStyleLight(value) {
			return errors.New("日间主题只能是 slate")
		}
		value = store.NormalizeUIStyle(value)
	case "ui_style_dark":
		value = strings.TrimSpace(value)
		if !store.IsValidUIStyleDark(value) {
			return errors.New("夜间主题只能是 graphite 或 slate")
		}
		value = store.NormalizeUIStyle(value)
	}
	if p.h.isRemote() {
		if isMacClientSetting(key) {
			dir := p.h.configDir()
			cfg, err := config.Load(dir)
			if err != nil {
				return err
			}
			if cfg.ClientPrefs == nil {
				cfg.ClientPrefs = map[string]string{}
			}
			cfg.ClientPrefs[key] = value
			if err := config.Save(dir, cfg); err != nil {
				return err
			}
			p.h.mu.Lock()
			if p.h.settings == nil {
				p.h.settings = map[string]string{}
			}
			p.h.settings[key] = value
			snap := make(map[string]string, len(p.h.settings))
			for k, v := range p.h.settings {
				snap[k] = v
			}
			p.h.mu.Unlock()
			switch key {
			case "open_at_login":
				p.h.applyLoginItem(value == "true")
			case "update_auto_check", "update_auto_download", "update_feed", "update_feed_url":
				p.h.seedUpdateState(snap)
			}
			p.h.kick()
			return nil
		}
		if err := p.h.remote.UpdateSettings(ctx, map[string]string{key: value}); err != nil {
			return err
		}
		if key == "theme" || key == "ui_style" {
			p.h.mu.Lock()
			if p.h.settings == nil {
				p.h.settings = map[string]string{}
			}
			p.h.settings[key] = value
			themeMode := p.h.settings["theme"]
			uiStyle := p.h.settings["ui_style"]
			p.h.mu.Unlock()
			p.h.scheduleNativeTheme(themeMode, uiStyle, nativeThemeDelay)
		}
		p.h.kick()
		return nil
	}
	if err := p.h.srv.SetSetting(ctx, key, value); err != nil {
		return err
	}
	if key == "theme" || key == "ui_style" {
		p.h.mu.Lock()
		if p.h.settings == nil {
			p.h.settings = map[string]string{}
		}
		p.h.settings[key] = value
		themeMode := p.h.settings["theme"]
		uiStyle := p.h.settings["ui_style"]
		p.h.mu.Unlock()
		p.h.scheduleNativeTheme(themeMode, uiStyle, nativeThemeDelay)
	}
	p.h.kick()
	return nil
}

// SetDeviceTheme sets a device's screen theme in either local or remote mode.
func (p *Panel) SetDeviceTheme(ctx context.Context, deviceID, theme string) error {
	if p == nil || p.h == nil {
		return errNoHost
	}
	deviceID = strings.TrimSpace(deviceID)
	theme = strings.TrimSpace(theme)
	if deviceID == "" {
		return errors.New("缺少设备 id")
	}
	if !store.IsValidBoardTheme(theme) {
		return errors.New("不支持的墨水屏主题")
	}
	if p.h.isRemote() {
		if err := p.h.remote.SetDeviceTheme(ctx, deviceID, theme); err != nil {
			return err
		}
		p.h.kick()
		return nil
	}
	if p.h.srv == nil {
		return errNoHost
	}
	if err := p.h.srv.SetDeviceTheme(ctx, deviceID, theme); err != nil {
		return err
	}
	p.h.kick()
	return nil
}

// TestBackendConnection verifies reachability and credentials for a remote Today server.
func (p *Panel) TestBackendConnection(ctx context.Context, remoteURL, username, password string) (BackendConnectionStatus, error) {
	if p == nil || p.h == nil {
		return BackendConnectionStatus{}, errNoHost
	}
	cleanURL, err := config.NormalizeRemoteURL(remoteURL)
	if err != nil {
		return BackendConnectionStatus{OK: false, Message: err.Error()}, nil
	}
	client := newRemoteClient(cleanURL, p.h.configDir())
	client.http.Timeout = 5 * time.Second
	ver, err := client.Version(ctx)
	if err != nil {
		return BackendConnectionStatus{OK: false, Message: err.Error()}, nil
	}
	if strings.TrimSpace(password) != "" {
		if _, err := client.IssueToken(ctx, username, password); err != nil {
			return BackendConnectionStatus{OK: false, Message: err.Error(), Version: ver.Version}, nil
		}
		return BackendConnectionStatus{OK: true, Message: "连接成功，账号验证通过", Version: ver.Version}, nil
	}
	if _, err := client.Today(ctx); err != nil {
		return BackendConnectionStatus{OK: false, Message: err.Error(), Version: ver.Version}, nil
	}
	return BackendConnectionStatus{OK: true, Message: "连接成功", Version: ver.Version}, nil
}

// SetBackendMode switches between local hosted backend and remote backend mode.
// Remote auth tokens are stored strictly in <dataDir>/remote.token (0600) and
// never written into config.json.
func (p *Panel) SetBackendMode(ctx context.Context, mode, remoteURL, username, password string) (BackendConnectionStatus, error) {
	if p == nil || p.h == nil {
		return BackendConnectionStatus{}, errNoHost
	}
	normMode, err := config.NormalizeMode(mode)
	if err != nil {
		return BackendConnectionStatus{}, err
	}
	dir := p.h.configDir()
	cfg, err := config.Load(dir)
	if err != nil {
		return BackendConnectionStatus{}, err
	}
	if normMode == config.ModeRemote {
		cleanURL, err := config.NormalizeRemoteURL(remoteURL)
		if err != nil {
			return BackendConnectionStatus{}, err
		}
		cleanUser := strings.TrimSpace(username)
		client := newRemoteClient(cleanURL, dir)
		client.http.Timeout = 8 * time.Second
		ver, err := client.Version(ctx)
		if err != nil {
			return BackendConnectionStatus{}, err
		}
		if strings.TrimSpace(password) != "" {
			tok, err := client.IssueToken(ctx, cleanUser, password)
			if err != nil {
				return BackendConnectionStatus{}, err
			}
			if err := saveRemoteToken(dir, tok); err != nil {
				return BackendConnectionStatus{}, err
			}
		} else {
			if _, err := client.Today(ctx); err != nil {
				return BackendConnectionStatus{}, err
			}
		}
		cfg.Mode = config.ModeRemote
		cfg.RemoteURL = cleanURL
		cfg.RemoteUsername = cleanUser
		if err := config.Save(dir, cfg); err != nil {
			return BackendConnectionStatus{}, err
		}
		if p.h.isRemote() && p.h.remote != nil {
			p.h.remote.setBaseURL(cleanURL)
			p.h.mu.Lock()
			p.h.remoteURL = cleanURL
			p.h.mu.Unlock()
			p.h.closeWebWindow()
			p.h.kick()
			return BackendConnectionStatus{
				OK:      true,
				Message: "已更新远程服务地址",
				Version: ver.Version,
			}, nil
		}
		p.h.closeWebWindow()
		return BackendConnectionStatus{
			OK:           true,
			Message:      "已保存远程模式，重启 Today 后生效",
			Version:      ver.Version,
			NeedsRestart: true,
		}, nil
	}
	cfg.Mode = config.ModeLocal
	if strings.TrimSpace(remoteURL) != "" {
		if cleanURL, err := config.NormalizeRemoteURL(remoteURL); err == nil {
			cfg.RemoteURL = cleanURL
		}
	}
	if err := config.Save(dir, cfg); err != nil {
		return BackendConnectionStatus{}, err
	}
	needsRestart := p.h.isRemote()
	if needsRestart {
		p.h.closeWebWindow()
	}
	msg := "当前已是本地模式"
	if needsRestart {
		msg = "已切换为本地模式，重启 Today 后生效"
	}
	return BackendConnectionStatus{
		OK:           true,
		Message:      msg,
		NeedsRestart: needsRestart,
	}, nil
}

// SetListenPort moves the local server to another port and persists it in
// config.json, so a conflict with another service can be fixed from the
// settings window without editing files by hand.
func (p *Panel) SetListenPort(ctx context.Context, port string) error {
	if p == nil || p.h == nil {
		return errNoHost
	}
	if p.h.isRemote() {
		return errRemoteUnsupported
	}
	if p.h.srv == nil {
		return errNoHost
	}
	if err := p.h.srv.SetListenAddr(port); err != nil {
		return err
	}
	p.h.kick()
	return nil
}

func isLoopbackURL(raw string) bool {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return true
	}
	u, err := url.Parse(trimmed)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return true
	}
	host := strings.ToLower(u.Hostname())
	if host == "" || host == "localhost" || strings.HasSuffix(host, ".localhost") || host == "127.0.0.1" || host == "::1" {
		return true
	}
	if ip := net.ParseIP(host); ip != nil && ip.IsLoopback() {
		return true
	}
	return false
}

// DiscoverBoards finds displays on the Mac's directly attached LAN. In remote
// mode it still scans locally so this Mac can bridge pairing to the remote server.
func (p *Panel) DiscoverBoards(ctx context.Context) ([]boardlink.Board, error) {
	if p == nil || p.h == nil {
		return nil, errNoHost
	}
	if p.h.isRemote() {
		scan := p.h.remoteBoardScan
		if scan == nil {
			scan = boardlink.Scan
		}
		boards, err := scan(ctx)
		if err != nil {
			return nil, err
		}
		p.h.mu.Lock()
		p.h.remoteBoards = make(map[string]boardlink.Board, len(boards))
		for _, board := range boards {
			p.h.remoteBoards[board.ID] = board
		}
		p.h.mu.Unlock()
		return boards, nil
	}
	if p.h.srv == nil {
		return nil, errNoHost
	}
	return p.h.srv.DiscoverBoards(ctx)
}

// PairBoard binds the selected display using its on-screen code. In remote mode
// the Mac acts as a LAN pairing bridge: verify on the board first, mint/rotate
// the token on the remote server, then commit the server origin and token to the board.
func (p *Panel) PairBoard(ctx context.Context, id, code, name string) (DeviceRow, error) {
	if p == nil || p.h == nil {
		return DeviceRow{}, errNoHost
	}
	if p.h.isRemote() {
		if !boardlink.ValidID(id) || !boardlink.PairCodePattern.MatchString(code) {
			return DeviceRow{}, errors.New("请输入屏幕上的 6 位配对码")
		}
		p.h.mu.Lock()
		board, ok := p.h.remoteBoards[id]
		client := p.h.remoteBoardHTTP
		p.h.mu.Unlock()
		if !ok {
			return DeviceRow{}, errors.New("请先刷新设备列表后重试")
		}
		if !board.Pairable {
			return DeviceRow{}, errors.New("请按住板子的 BOOT 键 3 秒，打开配对码")
		}
		if client == nil {
			var cleanup func()
			client, cleanup = boardlink.NewPairHTTPClient(board.LocalIP)
			defer cleanup()
		}
		claim := boardlink.NewClaim()
		verification, err := boardlink.Verify(ctx, client, board, id, code, claim)
		if err != nil {
			return DeviceRow{}, err
		}
		effectiveName := strings.TrimSpace(name)
		if effectiveName == "" {
			effectiveName = board.Name
		}
		if len(effectiveName) > 120 {
			return DeviceRow{}, errors.New("设备名称过长")
		}
		res, err := p.h.remote.PairDevice(ctx, id, "", effectiveName, true)
		if err != nil {
			return DeviceRow{}, err
		}
		targetServer := strings.TrimRight(strings.TrimSpace(p.h.remote.getBaseURL()), "/")
		if isLoopbackURL(targetServer) {
			targetServer = strings.TrimRight(strings.TrimSpace(res.ServerURL), "/")
		}
		if targetServer == "" || isLoopbackURL(targetServer) {
			return DeviceRow{}, errors.New("远程服务地址为本机地址，显示屏无法直连，请改用局域网 IP 或域名")
		}
		if _, err := boardlink.Commit(ctx, client, board, id, verification.Ticket, claim, targetServer, res.Token); err != nil {
			return DeviceRow{}, err
		}
		p.h.mu.Lock()
		delete(p.h.remoteBoards, id)
		p.h.mu.Unlock()
		p.h.kick()
		return DeviceRow{ID: res.Device.ID, Name: res.Device.Name, Since: "等待连接"}, nil
	}
	if p.h.srv == nil {
		return DeviceRow{}, errNoHost
	}
	device, err := p.h.srv.PairBoard(ctx, id, code, name)
	if err != nil {
		return DeviceRow{}, err
	}
	p.h.kick()
	return DeviceRow{ID: device.ID, Name: device.Name, Since: "等待连接"}, nil
}

// AddDevice creates a board with the id and name typed in the window.
func (p *Panel) AddDevice(ctx context.Context, id, name string) (DeviceRow, error) {
	if p == nil || p.h == nil {
		return DeviceRow{}, errNoHost
	}
	if p.h.isRemote() {
		res, err := p.h.remote.PairDevice(ctx, id, "", name, false)
		if err != nil {
			return DeviceRow{}, err
		}
		p.h.kick()
		return DeviceRow{ID: res.Device.ID, Name: res.Device.Name, Since: "从未上线"}, nil
	}
	d, err := p.h.srv.AddDevice(ctx, id, name)
	if err != nil {
		return DeviceRow{}, err
	}
	return DeviceRow{ID: d.ID, Name: d.Name, Since: "从未上线"}, nil
}

// RenameDevice changes a board's display name in either local or remote mode.
func (p *Panel) RenameDevice(ctx context.Context, deviceID, name string) error {
	if p == nil || p.h == nil {
		return errNoHost
	}
	deviceID = strings.TrimSpace(deviceID)
	name = strings.TrimSpace(name)
	if deviceID == "" {
		return errors.New("缺少设备 id")
	}
	if name == "" || len([]rune(name)) > 40 {
		return errors.New("设备名称需要 1–40 个字")
	}
	if p.h.isRemote() {
		if err := p.h.remote.PatchDevice(ctx, deviceID, map[string]any{"name": name}); err != nil {
			return err
		}
		p.h.kick()
		return nil
	}
	if p.h.srv == nil {
		return errNoHost
	}
	if err := p.h.srv.SetDeviceName(ctx, deviceID, name); err != nil {
		return err
	}
	p.h.kick()
	return nil
}

// RevokeDevice cuts a board off; its token stops working on the next frame.
func (p *Panel) RevokeDevice(ctx context.Context, id string) error {
	if p == nil || p.h == nil {
		return errNoHost
	}
	if p.h.isRemote() {
		if err := p.h.remote.DeleteDevice(ctx, id); err != nil {
			return err
		}
		p.h.kick()
		return nil
	}
	if err := p.h.srv.RevokeDevice(ctx, id); err != nil {
		return err
	}
	p.h.kick()
	return nil
}

// FactoryResetDevice asks the board to clear its Wi-Fi, pairing credentials,
// cached frame and local state on the next authenticated poll.
func (p *Panel) FactoryResetDevice(ctx context.Context, id string) error {
	if p == nil || p.h == nil {
		return errNoHost
	}
	if p.h.isRemote() {
		if err := p.h.remote.ResetDevice(ctx, id); err != nil {
			return err
		}
		p.h.kick()
		return nil
	}
	if p.h.srv == nil {
		return errNoHost
	}
	if err := p.h.srv.RequestFactoryReset(ctx, id); err != nil {
		return err
	}
	p.h.kick()
	return nil
}

// DeviceToken mints a token and returns the four lines to type on the board.
// The token is shown once: only its hash is stored.
func (p *Panel) DeviceToken(ctx context.Context, id string) (SetupLines, error) {
	if p == nil || p.h == nil {
		return SetupLines{}, errNoHost
	}
	if p.h.isRemote() {
		return SetupLines{}, errRemoteUnsupported
	}
	res, err := p.h.srv.GenerateDeviceToken(ctx, id)
	if err != nil {
		return SetupLines{}, err
	}
	return SetupLines{Token: res.Token, Hint: res.Hint, Lines: res.Commands}, nil
}

// SetupLines is a minted device token with its typing instructions.
type SetupLines struct {
	Token string   `json:"token"`
	Hint  string   `json:"hint"`
	Lines []string `json:"lines"`
}

// PreviewFrame renders the frame a board would draw now, at 1×–4×, as a PNG
// data URL the window can put straight in an <img>.
func (p *Panel) PreviewFrame(ctx context.Context, deviceID string, scale int) (string, error) {
	if p == nil || p.h == nil {
		return "", errNoHost
	}
	if p.h.isRemote() {
		png, err := p.h.remote.PreviewPNG(ctx, deviceID, "", scale)
		if err != nil {
			return "", err
		}
		return "data:image/png;base64," + base64.StdEncoding.EncodeToString(png), nil
	}
	png, err := p.h.srv.PreviewFramePNG(ctx, deviceID, scale)
	if err != nil {
		return "", err
	}
	return "data:image/png;base64," + base64.StdEncoding.EncodeToString(png), nil
}

// BackupNow writes one snapshot now, for the button in the data tab.
func (p *Panel) BackupNow(ctx context.Context) error {
	if p == nil || p.h == nil {
		return errNoHost
	}
	if p.h.isRemote() {
		return errRemoteUnsupported
	}
	day := time.Now()
	if loc, err := p.h.srv.Service().Location(ctx); err == nil {
		day = day.In(loc)
	}
	return p.h.srv.RunBackup(day.Format("2006-01-02"))
}

// RestoreBackup replaces the database with the named snapshot. The window asks
// first; this is the call behind "restore".
func (p *Panel) RestoreBackup(ctx context.Context, name string) error {
	if p == nil || p.h == nil {
		return errNoHost
	}
	if p.h.isRemote() {
		return errRemoteUnsupported
	}
	if err := p.h.srv.RestoreSnapshot(name); err != nil {
		return err
	}
	p.h.kick()
	return nil
}

// CheckUpdate asks the update feed; the answer lands in the about tab and in
// the notification the menu already sent.
func (p *Panel) CheckUpdate(ctx context.Context) error {
	if p == nil || p.h == nil {
		return errNoHost
	}
	if p.h.isRemote() && p.h.remote != nil {
		_, _ = p.h.remote.CheckUpdate(ctx)
	}
	p.h.beginUpdate()
	return nil
}

// InstallAndRestart installs the verified update and restarts into the new
// app bundle when state is StateReady.
func (p *Panel) InstallAndRestart(ctx context.Context) error {
	if p == nil || p.h == nil {
		return errNoHost
	}
	p.h.mu.Lock()
	state := p.h.updater.State
	readyPath := p.h.updater.Ready
	p.h.mu.Unlock()
	if state != release.StateReady || readyPath == "" {
		return errors.New("当前没有已就绪的更新可安装")
	}
	return p.h.installUpdate()
}

// DownloadUpdate fetches and verifies the release found by CheckUpdate, then
// stages it next to the running app. It returns as soon as the work is queued;
// the window re-reads SettingsData to follow the progress line.
func (p *Panel) DownloadUpdate() {
	if p == nil || p.h == nil {
		return
	}
	p.h.downloadUpdate()
}

// UploadFirmware reads a .bin the window picked and stages it for the boards.
func (p *Panel) UploadFirmware(ctx context.Context, path, version string) (string, error) {
	if p == nil || p.h == nil {
		return "", errNoHost
	}
	if p.h.isRemote() {
		return "", errRemoteUnsupported
	}
	return p.h.srv.UploadFirmware(ctx, path, version)
}

// PushFirmware sends the staged build to the boards on their next frame.
func (p *Panel) PushFirmware(ctx context.Context) (string, error) {
	if p == nil || p.h == nil {
		return "", errNoHost
	}
	if p.h.isRemote() {
		return "", errRemoteUnsupported
	}
	return p.h.srv.PushFirmware(ctx)
}

// ChooseFirmware opens the file picker for a .bin and returns its path. The
// dialog lives on the Go side because only the app can open a native panel.
func (p *Panel) ChooseFirmware(ctx context.Context) (string, error) {
	paths, err := mygo.Dialog.Open(mygo.OpenDialogOptions{
		Title: "选择固件文件",
		Filters: []mygo.FileFilter{
			{Name: "固件镜像", Extensions: []string{"bin"}},
		},
	})
	if err != nil {
		return "", err
	}
	if len(paths) == 0 {
		return "", nil
	}
	return paths[0], nil
}

// ConfirmRestore asks first, then restores: the dialog is native so it stays in
// front of the window even when the window is not the key window.
func (p *Panel) ConfirmRestore(ctx context.Context, name string) (bool, error) {
	if strings.TrimSpace(name) == "" {
		return false, fmt.Errorf("先选一个备份")
	}
	res, err := mygo.Dialog.Message(mygo.MessageOptions{
		Type:               mygo.MessageWarning,
		Title:              "恢复备份",
		Message:            "用 " + name + " 覆盖现在的事项？",
		Detail:             "恢复后本机登录会失效，需要重新登录；设备会自动取到新的一帧。恢复前的数据会另存一份，出问题可以再恢复回来。",
		Buttons:            []string{"取消", "恢复"},
		DefaultButton:      0,
		CancelButton:       0,
		DestructiveButtons: []int{1},
	})
	if err != nil {
		return false, err
	}
	if res.Button != 1 {
		return false, nil
	}
	if err := p.RestoreBackup(ctx, name); err != nil {
		return false, err
	}
	return true, nil
}

// LocalNetworkHelp opens the system pane where "Local Network" lives, the same
// place the menu's warning item goes.
func (p *Panel) LocalNetworkHelp() error { return mygo.Shell.OpenExternal(localNetworkURL) }

func (p *Panel) DeleteBackup(ctx context.Context, name string) (bool, error) {
	if p == nil || p.h == nil {
		return false, errNoHost
	}
	if p.h.isRemote() {
		return false, errRemoteUnsupported
	}
	if strings.TrimSpace(name) == "" {
		return false, fmt.Errorf("先选择一个备份")
	}
	result, err := mygo.Dialog.Message(mygo.MessageOptions{Type: mygo.MessageWarning, Title: "删除备份", Message: "删除 " + name + "？", Detail: "这份备份文件将永久删除，当前事项不受影响。", Buttons: []string{"取消", "删除"}, DefaultButton: 0, CancelButton: 0, DestructiveButtons: []int{1}})
	if err != nil || result.Button != 1 {
		return false, err
	}
	if err := p.h.srv.DeleteSnapshot(name); err != nil {
		return false, err
	}
	return true, nil
}

// OpenURL opens an address in the default browser (e.g. release notes).
func (p *Panel) OpenURL(ctx context.Context, url string) error {
	if !strings.HasPrefix(url, "https://") && !strings.HasPrefix(url, "http://") {
		return fmt.Errorf("只能打开 http(s) 地址")
	}
	return mygo.Shell.OpenExternal(url)
}

// SetLoginPassword validates and saves a user-chosen login password directly
// into the local database (as an Argon2id hash).
func (p *Panel) SetLoginPassword(ctx context.Context, pw string) error {
	if p == nil || p.h == nil {
		return errNoHost
	}
	if p.h.isRemote() {
		return errRemotePassword
	}
	if p.h.srv == nil {
		return errNoHost
	}
	pw = strings.TrimSpace(pw)
	if len([]rune(pw)) < server.MinPasswordLength {
		return fmt.Errorf("密码至少 %d 位", server.MinPasswordLength)
	}
	if err := p.h.srv.SetPassword(ctx, pw); err != nil {
		return err
	}
	p.h.kick()
	return nil
}

// CopyText is for the smaller copy buttons (LAN address, setup lines).
func (p *Panel) CopyText(text string) error {
	if strings.TrimSpace(text) == "" {
		return nil
	}
	mygo.Clipboard.WriteText(text)
	return nil
}

// PendingUpdateNote is the release the updater staged, if any. Empty when the
// app is not holding a downloaded build.
func (p *Panel) PendingUpdateNote() string {
	if p == nil || p.h == nil {
		return ""
	}
	p.h.mu.Lock()
	defer p.h.mu.Unlock()
	return p.h.updater.Ready
}

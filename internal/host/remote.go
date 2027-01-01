package host

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"

	"today/internal/config"
	"today/internal/server"
	"today/internal/store"
)

var (
	errRemoteUnsupported = errors.New("此操作仅支持本地模式（如需使用请切换回本地或登录服务器执行）")
	errRemoteAuth        = errors.New("远程访问令牌已失效，请在设置里重新连接")
)

type remoteClient struct {
	mu      sync.Mutex
	baseURL string
	dataDir string
	http    *http.Client

	// tokenOverride is used by tests or one-shot connection checks.
	tokenOverride   string
	cachedToken     string
	cachedTokenDir  string
	cachedTokenMod  time.Time
	cachedTokenSize int64
	cachedTokenOK   bool

	connected bool
	lastErr   string
	lastOK    time.Time

	etagCache map[string]remoteETagEntry
}

const remoteETagCacheMax = 16

type remoteETagEntry struct {
	etag      string
	raw       []byte
	updatedAt time.Time
}

func isCacheableRemoteGET(method, rawPath string) bool {
	if method != http.MethodGet {
		return false
	}
	p := rawPath
	if idx := strings.IndexByte(p, '?'); idx >= 0 {
		p = p[:idx]
	}
	switch p {
	case "/api/v2/bootstrap",
		"/api/v2/today",
		"/api/v2/settings",
		"/api/v2/devices",
		"/api/v2/habits",
		"/api/v2/days",
		"/api/v2/subscriptions",
		"/api/v2/counts":
		return true
	}
	return false
}

func newRemoteClient(baseURL, dataDir string) *remoteClient {
	transport := &http.Transport{
		MaxIdleConns:        16,
		MaxIdleConnsPerHost: 8,
		IdleConnTimeout:     90 * time.Second,
		ForceAttemptHTTP2:   true,
	}
	return &remoteClient{
		baseURL: strings.TrimRight(strings.TrimSpace(baseURL), "/"),
		dataDir: strings.TrimSpace(dataDir),
		http:    &http.Client{Timeout: 10 * time.Second, Transport: transport},
	}
}

func (c *remoteClient) clearETagCache() {
	c.mu.Lock()
	c.etagCache = nil
	c.mu.Unlock()
}

func (c *remoteClient) invalidateCache() {
	c.clearETagCache()
}

func (c *remoteClient) getETagCache(key string) (remoteETagEntry, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.etagCache == nil {
		return remoteETagEntry{}, false
	}
	entry, ok := c.etagCache[key]
	if ok {
		entry.updatedAt = time.Now()
		c.etagCache[key] = entry
	}
	return entry, ok
}

func (c *remoteClient) putETagCache(key, etag string, raw []byte) {
	if key == "" || etag == "" || len(raw) == 0 {
		return
	}
	c.mu.Lock()
	if c.etagCache == nil {
		c.etagCache = make(map[string]remoteETagEntry, remoteETagCacheMax)
	}
	if _, exists := c.etagCache[key]; !exists && len(c.etagCache) >= remoteETagCacheMax {
		var oldestKey string
		var oldestAt time.Time
		first := true
		for k, v := range c.etagCache {
			if first || v.updatedAt.Before(oldestAt) {
				oldestKey = k
				oldestAt = v.updatedAt
				first = false
			}
		}
		if oldestKey != "" {
			delete(c.etagCache, oldestKey)
		}
	}
	c.etagCache[key] = remoteETagEntry{
		etag:      etag,
		raw:       append([]byte(nil), raw...),
		updatedAt: time.Now(),
	}
	c.mu.Unlock()
}

func (c *remoteClient) setBaseURL(baseURL string) {
	c.mu.Lock()
	c.baseURL = strings.TrimRight(strings.TrimSpace(baseURL), "/")
	c.etagCache = nil
	c.mu.Unlock()
}

func (c *remoteClient) getBaseURL() string {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.baseURL
}

func (c *remoteClient) status() (connected bool, errMsg string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.connected, c.lastErr
}

func (c *remoteClient) recordOK() {
	c.mu.Lock()
	c.connected = true
	c.lastErr = ""
	c.lastOK = time.Now()
	c.mu.Unlock()
}

func (c *remoteClient) recordErr(msg string) {
	c.mu.Lock()
	c.connected = false
	c.lastErr = msg
	c.mu.Unlock()
}

func (c *remoteClient) token(_ context.Context) string {
	c.mu.Lock()
	override := c.tokenOverride
	dir := c.dataDir
	cachedOK := c.cachedTokenOK && c.cachedTokenDir == dir
	cachedMod := c.cachedTokenMod
	cachedSize := c.cachedTokenSize
	cachedVal := c.cachedToken
	c.mu.Unlock()
	if override != "" {
		return override
	}
	if strings.TrimSpace(dir) == "" {
		return ""
	}
	info, err := os.Stat(remoteTokenPath(dir))
	if err != nil {
		c.mu.Lock()
		if c.cachedTokenDir == dir {
			c.cachedToken = ""
			c.cachedTokenOK = false
		}
		c.mu.Unlock()
		return ""
	}
	if cachedOK && info.ModTime().Equal(cachedMod) && info.Size() == cachedSize {
		return cachedVal
	}
	tok, err := loadRemoteToken(dir)
	if err != nil {
		return ""
	}
	c.mu.Lock()
	c.cachedToken = tok
	c.cachedTokenDir = dir
	c.cachedTokenMod = info.ModTime()
	c.cachedTokenSize = info.Size()
	c.cachedTokenOK = true
	c.mu.Unlock()
	return tok
}

func (c *remoteClient) do(ctx context.Context, method, path string, in, out any, withAuth bool) error {
	base := c.getBaseURL()
	if base == "" {
		err := errors.New("未配置远程服务地址")
		c.recordErr(err.Error())
		return err
	}
	var body io.Reader
	if in != nil {
		b, err := json.Marshal(in)
		if err != nil {
			return fmt.Errorf("请求编码失败")
		}
		body = bytes.NewReader(b)
	}
	req, err := http.NewRequestWithContext(ctx, method, base+path, body)
	if err != nil {
		err = errors.New("远程服务地址格式无效")
		c.recordErr(err.Error())
		return err
	}
	req.Header.Set("X-Today-Client", "1")
	if in != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if withAuth {
		tok := c.token(ctx)
		if tok == "" {
			c.recordErr("尚未登录远程服务，请在设置里输入密码连接")
			return errors.New("尚未登录远程服务，请在设置里输入密码连接")
		}
		req.Header.Set("Authorization", "Bearer "+tok)
	}
	cacheable := withAuth && isCacheableRemoteGET(method, path)
	cacheKey := ""
	var cached remoteETagEntry
	hasCached := false
	if cacheable {
		cacheKey = base + path
		cached, hasCached = c.getETagCache(cacheKey)
		if hasCached && cached.etag != "" {
			req.Header.Set("If-None-Match", cached.etag)
		}
	}
	resp, err := c.http.Do(req)
	if err != nil {
		msg := friendlyRemoteNetErr(err)
		c.recordErr(msg)
		return errors.New(msg)
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusNotModified && hasCached {
		c.recordOK()
		if out != nil && len(cached.raw) > 0 {
			if err := json.Unmarshal(cached.raw, out); err != nil {
				return errors.New("远程服务响应格式异常")
			}
		}
		return nil
	}
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if resp.StatusCode == http.StatusUnauthorized {
		c.clearETagCache()
		c.recordErr(errRemoteAuth.Error())
		return errRemoteAuth
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		var apiErr struct {
			Error string `json:"error"`
		}
		if json.Unmarshal(raw, &apiErr) == nil && strings.TrimSpace(apiErr.Error) != "" {
			return errors.New(apiErr.Error)
		}
		msg := fmt.Sprintf("远程服务返回异常（%d）", resp.StatusCode)
		if resp.StatusCode >= 500 {
			c.recordErr(msg)
		}
		return errors.New(msg)
	}
	if method != http.MethodGet {
		c.clearETagCache()
	} else if cacheable && resp.StatusCode == http.StatusOK {
		c.putETagCache(cacheKey, resp.Header.Get("ETag"), raw)
	}
	c.recordOK()
	if out != nil && len(raw) > 0 {
		if err := json.Unmarshal(raw, out); err != nil {
			return errors.New("远程服务响应格式异常")
		}
	}
	return nil
}

func friendlyRemoteNetErr(err error) string {
	if errors.Is(err, context.DeadlineExceeded) {
		return "连接远程服务超时，请检查网络或服务状态"
	}
	msg := strings.ToLower(err.Error())
	switch {
	case strings.Contains(msg, "connection refused"):
		return "无法连接远程服务（连接被拒绝）"
	case strings.Contains(msg, "no such host"):
		return "无法解析远程服务域名"
	case strings.Contains(msg, "certificate"), strings.Contains(msg, "x509"), strings.Contains(msg, "tls"):
		return "远程服务 HTTPS 证书校验失败"
	default:
		return "无法连接远程服务，请检查地址和网络"
	}
}

type remoteVersionResp struct {
	Version string `json:"version"`
	BuildID string `json:"build_id"`
}

// CreateHandoff exchanges the client's Bearer token for a single-use browser
// handoff path so an embedded window can open signed in without a password.
func (c *remoteClient) CreateHandoff(ctx context.Context, path string) (string, error) {
	var res struct {
		URL string `json:"url"`
	}
	if err := c.do(ctx, http.MethodPost, "/api/v2/auth/handoff", map[string]string{"next": path}, &res, true); err != nil {
		return "", err
	}
	u := strings.TrimSpace(res.URL)
	if u == "" || !strings.HasPrefix(u, "/") || strings.HasPrefix(u, "//") {
		return "", errors.New("远程服务返回无效交接地址")
	}
	return u, nil
}

func (c *remoteClient) Version(ctx context.Context) (remoteVersionResp, error) {
	var out remoteVersionResp
	err := c.do(ctx, http.MethodGet, "/api/version", nil, &out, false)
	return out, err
}

func (c *remoteClient) IssueToken(ctx context.Context, username, password string) (string, error) {
	var out struct {
		Token string `json:"token"`
	}
	payload := map[string]string{
		"password": password,
	}
	if u := strings.TrimSpace(username); u != "" {
		payload["username"] = u
	}
	err := c.do(ctx, http.MethodPost, "/api/v2/auth/token", payload, &out, false)
	if err != nil {
		return "", err
	}
	if out.Token == "" {
		return "", errors.New("远程服务未返回有效令牌")
	}
	return out.Token, nil
}

type remoteHabitsResp struct {
	Today        string             `json:"today"`
	Habits       []store.Habit      `json:"habits"`
	ActiveTimers []store.HabitTimer `json:"active_timers"`
}

type remoteDaysResp struct {
	Today  string           `json:"today"`
	Events []store.DayEvent `json:"events"`
}

type remoteSubscriptionsResp struct {
	Today         string                     `json:"today"`
	Subscriptions []store.Subscription       `json:"subscriptions"`
	Summary       store.SubscriptionsSummary `json:"summary"`
}

func (c *remoteClient) Subscriptions(ctx context.Context) (remoteSubscriptionsResp, error) {
	var out remoteSubscriptionsResp
	err := c.do(ctx, http.MethodGet, "/api/v2/subscriptions", nil, &out, true)
	return out, err
}

type remoteBootstrapResp struct {
	Today   remoteTodayResp  `json:"today"`
	Habits  remoteHabitsResp `json:"habits"`
	Days    remoteDaysResp   `json:"days"`
	Devices struct {
		Devices []server.DeviceView `json:"devices"`
	} `json:"devices"`
}

func (c *remoteClient) Bootstrap(ctx context.Context) (remoteBootstrapResp, error) {
	var out remoteBootstrapResp
	err := c.do(ctx, http.MethodGet, "/api/v2/bootstrap", nil, &out, true)
	return out, err
}

func (c *remoteClient) Habits(ctx context.Context) (remoteHabitsResp, error) {
	var out remoteHabitsResp
	err := c.do(ctx, http.MethodGet, "/api/v2/habits", nil, &out, true)
	return out, err
}

func (c *remoteClient) CheckinHabit(ctx context.Context, habitID, subprojectID string, step float64) error {
	if step <= 0 {
		step = 1
	}
	return c.do(ctx, http.MethodPost, "/api/v2/habits/"+url.PathEscape(habitID)+"/checkin", map[string]any{
		"entries": []map[string]any{{
			"subproject_id": subprojectID,
			"value":         step,
		}},
	}, nil, true)
}

func (c *remoteClient) StopHabitTimer(ctx context.Context, habitID, subprojectID string) error {
	return c.do(ctx, http.MethodPost, "/api/v2/habits/"+url.PathEscape(habitID)+"/timer/stop", map[string]any{
		"subproject_id": subprojectID,
		"commit":        true,
	}, nil, true)
}

type remoteTodayResp struct {
	Day struct {
		Key     string `json:"key"`
		Label   string `json:"label"`
		Weekday string `json:"weekday"`
		Lunar   string `json:"lunar"`
	} `json:"day"`
	Items      []store.Item `json:"items"`
	Total      int          `json:"total"`
	Done       int          `json:"done"`
	Carried    []struct {
		store.Item
		DayLabel string `json:"day_label"`
	} `json:"carried"`
	Weather string `json:"weather"`
}

func (c *remoteClient) Today(ctx context.Context) (remoteTodayResp, error) {
	var out remoteTodayResp
	err := c.do(ctx, http.MethodGet, "/api/v2/today", nil, &out, true)
	return out, err
}

func (c *remoteClient) CreateItem(ctx context.Context, raw string) (store.Item, error) {
	var out store.Item
	err := c.do(ctx, http.MethodPost, "/api/v2/items", map[string]any{"raw": raw}, &out, true)
	return out, err
}

func (c *remoteClient) SetStatus(ctx context.Context, id, status string) error {
	return c.do(ctx, http.MethodPost, "/api/v2/items/"+id+"/status", map[string]string{"status": status}, nil, true)
}

func (c *remoteClient) Carry(ctx context.Context, ids []string, all bool) (CarryResult, error) {
	var out CarryResult
	err := c.do(ctx, http.MethodPost, "/api/v2/items/carry", map[string]any{"ids": ids, "all": all}, &out, true)
	return out, err
}

type remoteParseResp struct {
	Title string `json:"title"`
	Date  string `json:"date"`
	Time  string `json:"time"`
	RRule string `json:"rrule"`
	Tags  []Tag  `json:"tags"`
}

func (c *remoteClient) Parse(ctx context.Context, text string) (remoteParseResp, error) {
	var out remoteParseResp
	err := c.do(ctx, http.MethodPost, "/api/v2/parse", map[string]string{"raw": text}, &out, true)
	return out, err
}

func (c *remoteClient) Devices(ctx context.Context) ([]server.DeviceView, error) {
	var out struct {
		Devices []server.DeviceView `json:"devices"`
	}
	err := c.do(ctx, http.MethodGet, "/api/v2/devices", nil, &out, true)
	return out.Devices, err
}

func (c *remoteClient) RefreshDevice(ctx context.Context, id string) error {
	return c.do(ctx, http.MethodPost, "/api/v2/devices/"+id+"/refresh", map[string]any{}, nil, true)
}

func (c *remoteClient) PreviewSound(ctx context.Context, id string) error {
	return c.do(ctx, http.MethodPost, "/api/v2/devices/"+id+"/preview-sound", map[string]any{}, nil, true)
}

func (c *remoteClient) SetDeviceTheme(ctx context.Context, id, theme string) error {
	return c.do(ctx, http.MethodPost, "/api/v2/devices/"+id+"/theme", map[string]string{"theme": theme}, nil, true)
}

type remoteAccountResp struct {
	UserID      string `json:"user_id"`
	Username    string `json:"username"`
	DisplayName string `json:"display_name"`
	Role        string `json:"role"`
	IsAdmin     bool   `json:"is_admin"`
}

func (c *remoteClient) Account(ctx context.Context) (remoteAccountResp, error) {
	var out remoteAccountResp
	err := c.do(ctx, http.MethodGet, "/api/v2/account", nil, &out, true)
	return out, err
}

func (c *remoteClient) Settings(ctx context.Context) (map[string]string, []string, bool, error) {
	var out struct {
		Settings map[string]string `json:"settings"`
		Zones    []string          `json:"zones"`
		Weather  struct {
			KeySet bool `json:"key_set"`
		} `json:"weather"`
	}
	err := c.do(ctx, http.MethodGet, "/api/v2/settings", nil, &out, true)
	return out.Settings, out.Zones, out.Weather.KeySet, err
}

func (c *remoteClient) UpdateSettings(ctx context.Context, diff map[string]string) error {
	return c.do(ctx, http.MethodPatch, "/api/v2/settings", diff, nil, true)
}

func (c *remoteClient) doBytes(ctx context.Context, method, path string, withAuth bool) ([]byte, error) {
	base := c.getBaseURL()
	if base == "" {
		err := errors.New("未配置远程服务地址")
		c.recordErr(err.Error())
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, method, base+path, nil)
	if err != nil {
		err = errors.New("远程服务地址格式无效")
		c.recordErr(err.Error())
		return nil, err
	}
	req.Header.Set("X-Today-Client", "1")
	if withAuth {
		tok := c.token(ctx)
		if tok == "" {
			msg := "尚未登录远程服务，请在设置里输入密码连接"
			c.recordErr(msg)
			return nil, errors.New(msg)
		}
		req.Header.Set("Authorization", "Bearer "+tok)
	}
	resp, err := c.http.Do(req)
	if err != nil {
		msg := friendlyRemoteNetErr(err)
		c.recordErr(msg)
		return nil, errors.New(msg)
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return nil, errors.New("读取远程响应失败")
	}
	if resp.StatusCode == http.StatusUnauthorized {
		c.recordErr(errRemoteAuth.Error())
		return nil, errRemoteAuth
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("远程服务返回异常（%d）", resp.StatusCode)
	}
	c.recordOK()
	return raw, nil
}

func (c *remoteClient) PatchDevice(ctx context.Context, id string, patch map[string]any) error {
	return c.do(ctx, http.MethodPatch, "/api/v2/devices/"+url.PathEscape(id), patch, nil, true)
}

func (c *remoteClient) DeleteDevice(ctx context.Context, id string) error {
	return c.do(ctx, http.MethodDelete, "/api/v2/devices/"+url.PathEscape(id), nil, nil, true)
}

func (c *remoteClient) ResetDevice(ctx context.Context, id string) error {
	return c.do(ctx, http.MethodPost, "/api/v2/devices/"+url.PathEscape(id)+"/reset", map[string]any{}, nil, true)
}

func (c *remoteClient) PreviewPNG(ctx context.Context, deviceID, theme string, scale int) ([]byte, error) {
	q := url.Values{}
	if deviceID != "" {
		q.Set("device_id", deviceID)
	}
	if theme != "" {
		q.Set("theme", theme)
	}
	if scale >= 1 && scale <= 4 {
		q.Set("scale", strconv.Itoa(scale))
	}
	path := "/api/v2/devices/preview.png"
	if enc := q.Encode(); enc != "" {
		path += "?" + enc
	}
	return c.doBytes(ctx, http.MethodGet, path, true)
}

type remoteBackupItem struct {
	Name  string `json:"name"`
	Size  int64  `json:"size"`
	When  string `json:"when"`
	Where string `json:"where"`
}

type remoteBackupsResp struct {
	Backups   []remoteBackupItem `json:"backups"`
	LastLocal string             `json:"last_local"`
	LastCloud string             `json:"last_cloud"`
	Error     string             `json:"error"`
}

func (c *remoteClient) Backups(ctx context.Context) (remoteBackupsResp, error) {
	var out remoteBackupsResp
	err := c.do(ctx, http.MethodGet, "/api/v2/backups", nil, &out, true)
	return out, err
}

func (c *remoteClient) BackupNow(ctx context.Context) error {
	return c.do(ctx, http.MethodPost, "/api/v2/backups", map[string]any{}, nil, true)
}

func (c *remoteClient) PairDevice(ctx context.Context, id, code, name string, rotate bool) (struct {
	Device struct {
		ID   string `json:"id"`
		Name string `json:"name"`
	} `json:"device"`
	Token     string   `json:"token"`
	Hint      string   `json:"hint"`
	Lines     []string `json:"lines"`
	ServerURL string   `json:"server_url"`
}, error) {
	var out struct {
		Device struct {
			ID   string `json:"id"`
			Name string `json:"name"`
		} `json:"device"`
		Token     string   `json:"token"`
		Hint      string   `json:"hint"`
		Lines     []string `json:"lines"`
		ServerURL string   `json:"server_url"`
	}
	err := c.do(ctx, http.MethodPost, "/api/v2/devices/pair", map[string]any{
		"id":     id,
		"code":   code,
		"name":   name,
		"rotate": rotate,
	}, &out, true)
	return out, err
}

func (c *remoteClient) Inbox(ctx context.Context) ([]store.Item, error) {
	var out struct {
		Items []store.Item `json:"items"`
	}
	err := c.do(ctx, http.MethodGet, "/api/v2/inbox", nil, &out, true)
	return out.Items, err
}

func (c *remoteClient) Matrix(ctx context.Context, includeDone bool, categoryID string) (store.Matrix, error) {
	q := url.Values{}
	if includeDone {
		q.Set("include_done", "1")
	}
	if categoryID != "" {
		q.Set("category_id", categoryID)
	}
	path := "/api/v2/matrix"
	if enc := q.Encode(); enc != "" {
		path += "?" + enc
	}
	var out store.Matrix
	err := c.do(ctx, http.MethodGet, path, nil, &out, true)
	return out, err
}

func (c *remoteClient) QuickAddInbox(ctx context.Context, raw string) (store.Item, error) {
	var out store.Item
	err := c.do(ctx, http.MethodPost, "/api/v2/items", map[string]any{
		"raw":   raw,
		"inbox": true,
	}, &out, true)
	return out, err
}

func (c *remoteClient) PatchItem(ctx context.Context, id string, patch map[string]any) error {
	return c.do(ctx, http.MethodPatch, "/api/v2/items/"+url.PathEscape(id), patch, nil, true)
}

func (c *remoteClient) UpdateStatus(ctx context.Context) (server.UpdateStatus, error) {
	var out server.UpdateStatus
	err := c.do(ctx, http.MethodGet, "/api/v2/update/status", nil, &out, true)
	return out, err
}

func (c *remoteClient) CheckUpdate(ctx context.Context) (server.UpdateStatus, error) {
	var out server.UpdateStatus
	err := c.do(ctx, http.MethodPost, "/api/v2/update/check", map[string]any{}, &out, true)
	return out, err
}

// BackendConnectionStatus describes the result of testing a remote Today server.
type BackendConnectionStatus struct {
	OK           bool   `json:"ok"`
	Message      string `json:"message"`
	Version      string `json:"version,omitempty"`
	NeedsRestart bool   `json:"needs_restart,omitempty"`
}

func (h *Host) isRemote() bool {
	return h != nil && h.mode == config.ModeRemote
}

func (h *Host) remoteBaseURL() string {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.remote != nil {
		return h.remote.getBaseURL()
	}
	return h.remoteURL
}

func (h *Host) remoteDevicesAsHost(ctx context.Context) ([]server.HostDevice, error) {
	views, err := h.remote.Devices(ctx)
	if err != nil {
		return nil, err
	}
	out := make([]server.HostDevice, 0, len(views))
	for _, v := range views {
		out = append(out, server.HostDevice{
			ID:             v.ID,
			Name:           v.Name,
			Online:         v.Online,
			LastSeen:       v.LastSeenAt,
			Battery:        v.BatteryMV,
			BatteryP:       remoteBatteryPercent(v.BatteryMV),
			TempC:          v.TempC,
			Humidity:       v.Humidity,
			Firmware:       v.Firmware,
			City:           v.City,
			Theme:          v.Theme,
			EffectiveTheme: v.EffectiveTheme,
		})
	}
	return out, nil
}

func remoteBatteryPercent(mv int) int {
	if mv < 2500 {
		return -1
	}
	if mv >= 4200 {
		return 100
	}
	return (mv - 2500) * 100 / (4200 - 2500)
}

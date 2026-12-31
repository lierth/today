package host

import (
	"context"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/egoist/mygo"

	"today/internal/config"
	"today/internal/datahome"
	"today/internal/server"
	"today/internal/store"
)

const modeOnboarding = "onboarding"

// NewOnboarding builds a lightweight host that only displays the first-launch
// onboarding window without creating a database, binding a port, or holding
// a power assertion.
func NewOnboarding(dataDir string, dev bool, logger *log.Logger) *Host {
	if logger == nil {
		logger = log.Default()
	}
	if strings.TrimSpace(dataDir) == "" {
		dataDir = datahome.Root()
	}
	return &Host{
		dev:     dev,
		log:     logger,
		mode:    modeOnboarding,
		dataDir: dataDir,
		wake:    make(chan struct{}, 1),
		done:    make(chan struct{}),
	}
}

func (h *Host) isOnboarding() bool {
	return h != nil && h.mode == modeOnboarding
}

// readyOnboarding opens the standalone onboarding window. No tray icon, local
// server, power assertion, or OnWindowAllClosed handler is installed so closing
// the window exits the app cleanly.
func (h *Host) readyOnboarding() {
	mygo.NewWindow(mygo.WindowOptions{
		Title:           "欢迎使用 Today",
		URL:             "/onboarding",
		Width:           540,
		Height:          540,
		DisableResize:   true,
		TitleBarStyle:   mygo.TitleBarHiddenInset,
		BackgroundColor: "light-dark(#e7e9ee, #101217)",
		AutoHideMenuBar: true,
	})
}

// CompleteOnboarding saves the first-launch choice ("local" or "remote") into
// config.json (initializing the local admin account or writing remote.token
// with 0600 permissions) and restarts the app into the selected mode.
func (p *Panel) CompleteOnboarding(ctx context.Context, mode, remoteURL, username, password string) (BackendConnectionStatus, error) {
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
	restartFn := p.h.restart
	if restartFn == nil {
		restartFn = p.RestartApp
	}

	if normMode == config.ModeLocal {
		cleanPass := strings.TrimSpace(password)
		if len([]rune(cleanPass)) < server.MinPasswordLength {
			return BackendConnectionStatus{}, fmt.Errorf("请设置至少 %d 位登录密码", server.MinPasswordLength)
		}
		cleanUser := strings.TrimSpace(username)
		if cleanUser == "" {
			cleanUser = "admin"
		} else {
			normUser, err := store.ValidateUsername(cleanUser)
			if err != nil {
				return BackendConnectionStatus{}, err
			}
			cleanUser = normUser
		}
		if err := os.MkdirAll(dir, 0o700); err != nil {
			return BackendConnectionStatus{}, fmt.Errorf("无法创建数据目录：%w", err)
		}
		dbPath := filepath.Join(dir, "today.db")
		st, err := store.Open(dbPath)
		if err != nil {
			return BackendConnectionStatus{}, fmt.Errorf("无法初始化数据库：%w", err)
		}
		srv, err := server.New(st, server.Config{DataDir: dir, Dev: p.h.dev, Logger: p.h.log})
		if err != nil {
			_ = st.Close()
			return BackendConnectionStatus{}, fmt.Errorf("无法初始化服务：%w", err)
		}
		if _, err := srv.EnsureAuthWithAccount(ctx, cleanUser, cleanPass); err != nil {
			_ = st.Close()
			return BackendConnectionStatus{}, err
		}
		if err := st.Close(); err != nil {
			return BackendConnectionStatus{}, fmt.Errorf("保存数据库失败：%w", err)
		}
		cfg.Mode = config.ModeLocal
		if err := config.Save(dir, cfg); err != nil {
			return BackendConnectionStatus{}, err
		}
		if err := restartFn(); err != nil {
			return BackendConnectionStatus{}, err
		}
		return BackendConnectionStatus{
			OK:      true,
			Message: "账号已创建，正在启动本地服务",
		}, nil
	}

	cleanURL, err := config.NormalizeRemoteURL(remoteURL)
	if err != nil {
		return BackendConnectionStatus{}, err
	}
	cleanUser := strings.TrimSpace(username)
	if strings.TrimSpace(password) == "" {
		return BackendConnectionStatus{}, errors.New("请填写登录密码")
	}
	client := newRemoteClient(cleanURL, dir)
	client.http.Timeout = 8 * time.Second
	ver, err := client.Version(ctx)
	if err != nil {
		return BackendConnectionStatus{}, err
	}
	tok, err := client.IssueToken(ctx, cleanUser, password)
	if err != nil {
		return BackendConnectionStatus{}, err
	}
	if err := saveRemoteToken(dir, tok); err != nil {
		return BackendConnectionStatus{}, err
	}
	cfg.Mode = config.ModeRemote
	cfg.RemoteURL = cleanURL
	cfg.RemoteUsername = cleanUser
	if err := config.Save(dir, cfg); err != nil {
		return BackendConnectionStatus{}, err
	}
	if err := restartFn(); err != nil {
		return BackendConnectionStatus{}, err
	}
	return BackendConnectionStatus{
		OK:      true,
		Message: "连接成功，正在进入远程模式",
		Version: ver.Version,
	}, nil
}

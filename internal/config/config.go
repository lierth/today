// Package config holds the few values that must be readable before the
// database is open. The listen address is here on purpose: a port occupied by
// another program would otherwise leave the app with no way in, so it can be
// corrected in a plain file instead of a web page that cannot be reached.
package config

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"net/url"
	"os"
	"path/filepath"
	"strings"
)

// FileName is the file consulted at boot, next to the database.
const FileName = "config.json"

// Backend modes for the macOS app.
const (
	ModeLocal  = "local"
	ModeRemote = "remote"
)

// File mirrors the pre-boot settings. Remote auth tokens are never stored
// here; they live in remote.token (mode 0600) next to config.json.
type File struct {
	ListenAddr     string            `json:"listen_addr,omitempty"`
	Mode           string            `json:"mode,omitempty"`
	RemoteURL      string            `json:"remote_url,omitempty"`
	RemoteUsername string            `json:"remote_username,omitempty"`
	ClientPrefs    map[string]string `json:"client_prefs,omitempty"`
}

// EffectiveMode returns the active backend mode, defaulting to local.
func (f File) EffectiveMode() string {
	if strings.EqualFold(strings.TrimSpace(f.Mode), ModeRemote) {
		return ModeRemote
	}
	return ModeLocal
}

// NormalizeMode validates and normalizes a backend mode value.
func NormalizeMode(mode string) (string, error) {
	switch strings.ToLower(strings.TrimSpace(mode)) {
	case "", ModeLocal:
		return ModeLocal, nil
	case ModeRemote:
		return ModeRemote, nil
	default:
		return "", errors.New("运行模式只能是 local 或 remote")
	}
}

// NormalizeRemoteURL validates and trims a remote Today server URL.
func NormalizeRemoteURL(raw string) (string, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return "", errors.New("请填写远程服务地址")
	}
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" {
		return "", errors.New("远程服务地址格式无效，例如 https://today.example.com")
	}
	if u.Scheme != "http" && u.Scheme != "https" {
		return "", errors.New("远程服务地址只支持 http 或 https")
	}
	if u.User != nil {
		return "", errors.New("远程服务地址不要包含账号或密码")
	}
	u.RawQuery = ""
	u.Fragment = ""
	return strings.TrimRight(u.String(), "/"), nil
}

// Path is the config file location for a data directory.
func Path(dataDir string) string { return filepath.Join(dataDir, FileName) }

// NeedsOnboarding reports whether this is a clean first launch with no mode
// chosen yet and no existing database on disk. Existing users with a today.db
// or an explicit mode always skip onboarding.
func NeedsOnboarding(cfg File, dbPath string) bool {
	if strings.TrimSpace(cfg.Mode) != "" {
		return false
	}
	if strings.TrimSpace(dbPath) == "" {
		return false
	}
	_, err := os.Stat(dbPath)
	return errors.Is(err, os.ErrNotExist)
}

// Load reads the file. A missing file is not an error: it returns an empty
// File so the caller falls through to its default.
func Load(dataDir string) (File, error) {
	var f File
	b, err := os.ReadFile(Path(dataDir))
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return f, nil
		}
		return f, fmt.Errorf("config: read: %w", err)
	}
	if err := json.Unmarshal(b, &f); err != nil {
		return File{}, fmt.Errorf("config: %s: %w", Path(dataDir), err)
	}
	return f, nil
}

// Save writes the file atomically; a half-written file would break the next
// boot, which is exactly when nobody can fix it from the UI.
func Save(dataDir string, f File) error {
	if err := os.MkdirAll(dataDir, 0o755); err != nil {
		return fmt.Errorf("config: dir: %w", err)
	}
	b, err := json.MarshalIndent(f, "", "  ")
	if err != nil {
		return fmt.Errorf("config: encode: %w", err)
	}
	b = append(b, '\n')
	tmp, err := os.CreateTemp(dataDir, ".config-*.json")
	if err != nil {
		return fmt.Errorf("config: temp: %w", err)
	}
	name := tmp.Name()
	defer func() { _ = os.Remove(name) }()
	if _, err := tmp.Write(b); err != nil {
		_ = tmp.Close()
		return fmt.Errorf("config: write: %w", err)
	}
	if err := tmp.Close(); err != nil {
		return fmt.Errorf("config: close: %w", err)
	}
	if err := os.Rename(name, Path(dataDir)); err != nil {
		return fmt.Errorf("config: rename: %w", err)
	}
	return nil
}

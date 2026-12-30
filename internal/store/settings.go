package store

import (
	"context"
	"fmt"
	"strings"
	"time"
)

// DefaultUIStyle is the default web/app visual theme.
const DefaultUIStyle = "slate"

// DefaultUIStyleLight is the default theme when following system in light mode.
const DefaultUIStyleLight = "slate"

// DefaultUIStyleDark is the default theme when following system in dark mode.
const DefaultUIStyleDark = "graphite"

// ValidUIStyles lists the active UI visual styles.
var ValidUIStyles = []string{"slate", "graphite"}

// NormalizeUIStyle maps current and legacy style names to the active two-theme
// set ("slate" for light, "graphite" for dark). Unknown values return "".
func NormalizeUIStyle(style string) string {
	switch style {
	case "slate", "plonk", "paper", "air":
		return "slate"
	case "graphite", "obsidian":
		return "graphite"
	default:
		return ""
	}
}

// IsValidUIStyle reports whether style is a supported (or legacy-compatible) UI style.
func IsValidUIStyle(style string) bool {
	return NormalizeUIStyle(style) != ""
}

// IsValidUIStyleLight reports whether style may be paired with system light mode.
func IsValidUIStyleLight(style string) bool {
	return NormalizeUIStyle(style) == "slate"
}

// IsValidUIStyleDark reports whether style may be paired with system dark mode.
func IsValidUIStyleDark(style string) bool {
	return IsValidUIStyle(style)
}

// KnownSettings is the single list of keys the app understands. Add a key
// here before reading or writing it anywhere else.
var KnownSettings = []string{
	"open_at_login",
	"tray_title",
	"tray_mode",
	"timezone",
	"auth_password_hash",
	"auth_session_key",
	"device_token_hint",
	"firmware_version",
	"firmware_pending_version",
	"firmware_slot",
	"firmware_pending_slot",
	"update_feed",
	"night_off",
	"night_start",
	"night_end",
	"power_state",
	"localnet_state",
	"localnet_detail",
	"localnet_adhoc",
	"localnet_request",
	"weather_api_key",
	"amap_weather_key",
	"weather_amap_enabled",
	"weather_api_enabled",
	"weather_city",
	"weather_ip_fallback",
	"sound_volume",
	"sound_keys",
	"sound_alarm",
	"alarm_lead_minutes",
	"auto_carry",
	"proxy_mode",
	"proxy_url",
	"update_auto_check",
	"update_auto_download",
	"update_skip_version",
	"update_last_check",
	"update_last_result",
	"backup_icloud",
	"backup_keep_days",
	"trash_keep_days",
	"theme",
	"language",
	"color_blind",
	"ui_style",
	"ui_style_light",
	"ui_style_dark",
	"board_theme",
	"vapid_public_key",
	"vapid_private_key",
	"push_overdue_last_date",
	"push_device_alert_state",
	"badge_mode",
	"capture_token_hash",
	"capture_token_prefix",
	"capture_token_created_at",
	"focus_session",
}

// DefaultSettings returns the values used when a key is absent.
func DefaultSettings() map[string]string {
	return map[string]string{
		"open_at_login":            "false",
		"tray_title":               "false",
		"tray_mode":                "icon",
		"timezone":                 time.Local.String(),
		"auth_password_hash":       "",
		"auth_session_key":         "",
		"device_token_hint":        "",
		"firmware_pending_version": "",
		"night_off":                "true",
		"night_start":              "23:00",
		"night_end":                "07:00",
		"power_state":              "",
		"localnet_state":           "",
		"localnet_detail":          "",
		"localnet_adhoc":           "false",
		"localnet_request":         "",
		"weather_api_key":          "",
		"amap_weather_key":         "",
		"weather_amap_enabled":     "true",
		"weather_api_enabled":      "true",
		"weather_city":             "",
		"weather_ip_fallback":      "true",
		"sound_volume":             "60",
		"sound_keys":               "true",
		"sound_alarm":              "true",
		"alarm_lead_minutes":       "0",
		"auto_carry":               "false",
		"proxy_mode":               "off",
		"proxy_url":                "",
		"update_auto_check":        "true",
		"update_auto_download":     "false",
		"update_skip_version":      "",
		"update_last_check":        "",
		"update_last_result":       "",
		"backup_icloud":            "true",
		"backup_keep_days":         "7",
		"trash_keep_days":          "14",
		"theme":                    "system",
		"language":                 "system",
		"color_blind":              "false",
		"ui_style":                 DefaultUIStyle,
		"ui_style_light":           DefaultUIStyleLight,
		"ui_style_dark":            DefaultUIStyleDark,
		"board_theme":              "desk-split",
		"vapid_public_key":         "",
		"vapid_private_key":        "",
		"push_overdue_last_date":   "",
		"push_device_alert_state":  "",
		"badge_mode":               "today",
		"capture_token_hash":       "",
		"capture_token_prefix":     "",
		"capture_token_created_at": "",
		"focus_session":            "",
	}
}

// deviceCityPrefix scopes a city to one device: weather_city_dev1. The suffix
// is a device id, so the list of known keys cannot name them in advance.
const deviceCityPrefix = "weather_city_"

// IsKnownSetting reports whether the app understands this key. The JSON API
// refuses unknown names so a typo in a front end does not pile up dead rows.
func IsKnownSetting(key string) bool { return knownSetting(key) }

func knownSetting(key string) bool {
	if strings.HasPrefix(key, deviceCityPrefix) && len(key) > len(deviceCityPrefix) {
		return true
	}
	for _, k := range KnownSettings {
		if k == key {
			return true
		}
	}
	return false
}

// cloneSettings returns a shallow copy so callers cannot mutate the cache.
func cloneSettings(src map[string]string) map[string]string {
	out := make(map[string]string, len(src))
	for k, v := range src {
		out[k] = v
	}
	return out
}

func (s *Store) invalidateSettingsCache() {
	s.settingsMu.Lock()
	s.settingsGen++
	s.settingsCache = nil
	s.settingsMu.Unlock()
}

func (s *Store) loadSettingsSnapshot(ctx context.Context) (map[string]string, error) {
	s.settingsMu.RLock()
	if s.settingsCache != nil {
		snap := s.settingsCache
		s.settingsMu.RUnlock()
		return snap, nil
	}
	gen := s.settingsGen
	s.settingsMu.RUnlock()

	out := DefaultSettings()
	rows, err := s.readDB().QueryContext(ctx, `SELECT key, value FROM settings`)
	if err != nil {
		return nil, fmt.Errorf("store: settings: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var k, v string
		if err := rows.Scan(&k, &v); err != nil {
			return nil, fmt.Errorf("store: settings scan: %w", err)
		}
		if knownSetting(k) {
			out[k] = v
		}
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("store: settings: %w", err)
	}

	s.settingsMu.Lock()
	if s.settingsGen == gen {
		s.settingsCache = out
	}
	s.settingsMu.Unlock()
	return out, nil
}

// Settings returns defaults overlaid with stored values.
func (s *Store) Settings(ctx context.Context) (map[string]string, error) {
	snap, err := s.loadSettingsSnapshot(ctx)
	if err != nil {
		return nil, err
	}
	return cloneSettings(snap), nil
}

// Setting reads one value, falling back to the default.
func (s *Store) Setting(ctx context.Context, key string) (string, error) {
	if !knownSetting(key) {
		return "", nil
	}
	snap, err := s.loadSettingsSnapshot(ctx)
	if err != nil {
		return "", err
	}
	return snap[key], nil
}

// PutSettings upserts the given keys atomically.
func (s *Store) PutSettings(ctx context.Context, values map[string]string) error {
	if len(values) == 0 {
		return nil
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("store: settings tx: %w", err)
	}
	defer tx.Rollback()
	now := timeStr(s.Now())
	for k, v := range values {
		if !knownSetting(k) {
			return fmt.Errorf("store: unknown setting %q", k)
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO settings (key, value, updated_at)
			VALUES (?,?,?)
			ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at`,
			k, v, now); err != nil {
			return fmt.Errorf("store: put setting %s: %w", k, err)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("store: settings commit: %w", err)
	}
	s.invalidateSettingsCache()
	s.BumpRev()
	return nil
}

// PutSettingIfUnset writes key=value only when no row for key exists yet.
// Used for container defaults such as TODAY_TZ so later UI changes are kept.
func (s *Store) PutSettingIfUnset(ctx context.Context, key, value string) error {
	if !knownSetting(key) {
		return fmt.Errorf("store: unknown setting %q", key)
	}
	res, err := s.db.ExecContext(ctx, `INSERT OR IGNORE INTO settings (key, value, updated_at)
		VALUES (?,?,?)`, key, value, timeStr(s.Now()))
	if err != nil {
		return fmt.Errorf("store: put setting if unset %s: %w", key, err)
	}
	if n, _ := res.RowsAffected(); n > 0 {
		s.invalidateSettingsCache()
		s.BumpRev()
	}
	return nil
}

// BoolSetting is a small parsing helper for "true"/"1".
func BoolSetting(m map[string]string, key string) bool {
	v := m[key]
	return v == "true" || v == "1" || v == "on"
}

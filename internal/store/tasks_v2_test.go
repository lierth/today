package store

import (
	"context"
	"database/sql"
	"path/filepath"
	"testing"
)

func TestMigrateFromV5PreservesRowsAndAddsV6Columns(t *testing.T) {
	path := filepath.Join(t.TempDir(), "legacy-v5.db")
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	legacyDDL := []string{
		`CREATE TABLE items (
			id TEXT PRIMARY KEY,
			title TEXT NOT NULL,
			description TEXT NOT NULL DEFAULT '',
			all_day INTEGER NOT NULL DEFAULT 0,
			starts_at TEXT,
			due_at TEXT,
			date_local TEXT NOT NULL,
			status TEXT NOT NULL DEFAULT 'open',
			pinned INTEGER NOT NULL DEFAULT 0,
			rrule TEXT NOT NULL DEFAULT '',
			series_id TEXT,
			sort_key INTEGER NOT NULL DEFAULT 0,
			carried_from TEXT NOT NULL DEFAULT '',
			manual_rank INTEGER NOT NULL DEFAULT 0,
			category_id TEXT,
			created_at TEXT NOT NULL,
			updated_at TEXT NOT NULL,
			deleted_at TEXT
		)`,
		`CREATE TABLE devices (
			id TEXT PRIMARY KEY,
			name TEXT NOT NULL DEFAULT '',
			token_hash TEXT NOT NULL DEFAULT '',
			panel_w INTEGER NOT NULL DEFAULT 0,
			panel_h INTEGER NOT NULL DEFAULT 0,
			row_h INTEGER NOT NULL DEFAULT 0,
			font_size INTEGER NOT NULL DEFAULT 0,
			buttons_json TEXT NOT NULL DEFAULT '',
			tz TEXT NOT NULL DEFAULT '',
			battery_mv INTEGER NOT NULL DEFAULT 0,
			temp_c REAL NOT NULL DEFAULT 0,
			humidity REAL NOT NULL DEFAULT 0,
			last_seen_at TEXT,
			revoked_at TEXT,
			created_at TEXT NOT NULL
		)`,
		`CREATE TABLE ops (op_id TEXT PRIMARY KEY, device_id TEXT NOT NULL, item_id TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT '', applied_at TEXT NOT NULL)`,
		`CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL)`,
		`CREATE TABLE auth_fail (id INTEGER PRIMARY KEY AUTOINCREMENT, ip TEXT NOT NULL, at TEXT NOT NULL)`,
		`CREATE TABLE categories (id TEXT PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE)`,
		`CREATE TABLE series_exclusions (series_id TEXT NOT NULL, date_local TEXT NOT NULL, PRIMARY KEY(series_id,date_local))`,
		`INSERT INTO items(id, title, date_local, created_at, updated_at) VALUES('old-1', '旧数据', '2026-11-19', '2026-11-19T00:00:00Z', '2026-11-19T00:00:00Z')`,
		`INSERT INTO devices(id, name, created_at) VALUES('dev-old', '旧屏', '2026-11-19T00:00:00Z')`,
		`PRAGMA user_version = 5`,
	}
	for _, stmt := range legacyDDL {
		if _, err := db.Exec(stmt); err != nil {
			_ = db.Close()
			t.Fatal(err)
		}
	}
	_ = db.Close()

	st, err := Open(path)
	if err != nil {
		t.Fatalf("Open legacy v5 db: %v", err)
	}
	defer st.Close()
	ctx := context.Background()

	it, err := st.Item(ctx, "old-1")
	if err != nil || it.Title != "旧数据" || it.Priority != 0 || it.Inbox || it.Urgent || it.Important {
		t.Fatalf("migrated item = %+v, err=%v", it, err)
	}
	if err := st.SetDeviceTheme(ctx, "dev-old", "bento-ink"); err != nil {
		t.Fatalf("SetDeviceTheme on migrated device: %v", err)
	}
	eff, err := st.EffectiveDeviceTheme(ctx, "dev-old")
	if err != nil || eff != "bento-ink" {
		t.Fatalf("EffectiveDeviceTheme = %q, %v", eff, err)
	}
}

func TestUIStyleSettingDefaultsAndValidation(t *testing.T) {
	if !IsKnownSetting("ui_style") {
		t.Fatal("ui_style must be in KnownSettings")
	}
	if got := DefaultSettings()["ui_style"]; got != "slate" {
		t.Fatalf("default ui_style = %q, want slate", got)
	}
	for _, tc := range []struct {
		in   string
		want string
	}{
		{"slate", "slate"},
		{"graphite", "graphite"},
		{"plonk", "slate"},
		{"paper", "slate"},
		{"air", "slate"},
		{"obsidian", "graphite"},
	} {
		if !IsValidUIStyle(tc.in) {
			t.Fatalf("expected %q to be valid", tc.in)
		}
		if got := NormalizeUIStyle(tc.in); got != tc.want {
			t.Fatalf("NormalizeUIStyle(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}
	for _, bad := range []string{"", "neon", "SLATE", "PLONK", "editorial"} {
		if IsValidUIStyle(bad) {
			t.Fatalf("expected %q to be invalid", bad)
		}
	}
	if !IsKnownSetting("ui_style_light") || !IsKnownSetting("ui_style_dark") {
		t.Fatal("ui_style_light / ui_style_dark must be in KnownSettings")
	}
	if DefaultSettings()["ui_style_light"] != "slate" || DefaultSettings()["ui_style_dark"] != "graphite" {
		t.Fatalf("unexpected paired defaults: light=%q dark=%q", DefaultSettings()["ui_style_light"], DefaultSettings()["ui_style_dark"])
	}
	if IsValidUIStyleLight("graphite") || IsValidUIStyleLight("obsidian") || !IsValidUIStyleLight("slate") || !IsValidUIStyleLight("paper") {
		t.Fatal("light style validator mismatch")
	}
	if !IsValidUIStyleDark("graphite") || !IsValidUIStyleDark("obsidian") || !IsValidUIStyleDark("slate") || !IsValidUIStyleDark("paper") {
		t.Fatal("dark style validator mismatch")
	}
}

func TestProxyModeDefaultOff(t *testing.T) {
	if got := DefaultSettings()["proxy_mode"]; got != "off" {
		t.Fatalf("default proxy_mode = %q, want off", got)
	}
}

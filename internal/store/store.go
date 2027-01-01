// Package store is the single source of truth for Today. It wraps SQLite
// (pure-Go modernc driver, WAL) and contains no HTTP or rendering logic.
package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	_ "modernc.org/sqlite"
)

// ErrNotFound is returned when a row does not exist or is soft-deleted.
var ErrNotFound = errors.New("store: not found")

// Store owns the database handle. A single writer connection serializes writes
// while a separate read-only WAL pool (rdb) serves concurrent reads.
type Store struct {
	db   *sql.DB
	rdb  *sql.DB
	path string
	// now is the clock every derived date and timestamp reads. It exists so a
	// test can pin "today": a literal date in a fixture plus a live clock is a
	// time bomb (the row stops being "today" the day after it was written).
	now func() time.Time

	settingsMu    sync.RWMutex
	settingsCache map[string]string
	settingsGen   uint64

	rev atomic.Uint64
}

// Rev returns the store's monotonically increasing mutation version.
func (s *Store) Rev() uint64 { return s.rev.Load() }

// BumpRev advances the mutation version and clears the settings snapshot so
// HTTP ETags and cached settings invalidate immediately.
func (s *Store) BumpRev() uint64 {
	s.invalidateSettingsCache()
	return s.rev.Add(1)
}

// readDB returns the concurrent read-only pool for file-backed databases, or
// the primary handle for in-memory databases.
func (s *Store) readDB() *sql.DB {
	if s.rdb != nil {
		return s.rdb
	}
	return s.db
}

// Now is the store clock; it never returns nil.
func (s *Store) Now() time.Time {
	if s.now == nil {
		return time.Now()
	}
	return s.now()
}

// SetNow fixes the store clock. Tests use it; production leaves the default.
func (s *Store) SetNow(fn func() time.Time) {
	if fn == nil {
		fn = time.Now
	}
	s.now = fn
}

// Open creates the database file and schema if needed.
func Open(path string) (*Store, error) {
	if dir := filepath.Dir(path); dir != "" && dir != "." {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			return nil, fmt.Errorf("store: create dir: %w", err)
		}
	}
	db, err := sql.Open("sqlite", path)
	if err != nil {
		return nil, fmt.Errorf("store: open: %w", err)
	}
	db.SetMaxOpenConns(1)
	db.SetMaxIdleConns(1)
	ctx := context.Background()
	// busy_timeout comes first: journal_mode needs an exclusive moment, and
	// without a wait window a second opener fails at once with "database is
	// locked" instead of waiting for the first connection.
	for _, pragma := range []string{
		"PRAGMA busy_timeout=5000",
		"PRAGMA journal_mode=WAL",
		"PRAGMA foreign_keys=ON",
		"PRAGMA synchronous=NORMAL",
		"PRAGMA temp_store=MEMORY",
		"PRAGMA cache_size=-16384",
	} {
		if _, err := db.ExecContext(ctx, pragma); err != nil {
			db.Close()
			return nil, fmt.Errorf("store: %s: %w", pragma, err)
		}
	}
	// Best-effort mmap for faster hot reads; some filesystems or sandboxed environments reject it.
	_, _ = db.ExecContext(ctx, "PRAGMA mmap_size=67108864")
	s := &Store{db: db, path: path, now: time.Now}
	s.rev.Store(uint64(time.Now().UnixNano()))
	if err := s.migrate(ctx); err != nil {
		db.Close()
		return nil, err
	}
	// Best-effort query planner statistics maintenance.
	_, _ = db.ExecContext(ctx, "PRAGMA optimize")
	if rdb, err := openReadPool(ctx, path); err == nil && rdb != nil {
		s.rdb = rdb
	} else if err != nil {
		db.Close()
		return nil, err
	}
	return s, nil
}

func isMemoryDSN(path string) bool {
	p := strings.ToLower(strings.TrimSpace(path))
	return p == "" || p == ":memory:" || strings.HasPrefix(p, "file::memory:") || strings.Contains(p, "mode=memory")
}

func openReadPool(ctx context.Context, path string) (*sql.DB, error) {
	if isMemoryDSN(path) {
		return nil, nil
	}
	var dsn string
	if strings.HasPrefix(strings.ToLower(path), "file:") {
		sep := "?"
		if strings.Contains(path, "?") {
			sep = "&"
		}
		dsn = path + sep + "mode=ro&_busy_timeout=5000&_pragma=temp_store(MEMORY)&_pragma=cache_size(-16384)&_pragma=mmap_size(67108864)"
	} else {
		abs, err := filepath.Abs(path)
		if err != nil {
			return nil, fmt.Errorf("store: resolve read path: %w", err)
		}
		u := url.URL{
			Scheme:   "file",
			Path:     filepath.ToSlash(abs),
			RawQuery: "mode=ro&_busy_timeout=5000&_pragma=temp_store(MEMORY)&_pragma=cache_size(-16384)&_pragma=mmap_size(67108864)",
		}
		dsn = u.String()
	}
	rdb, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, fmt.Errorf("store: open read pool: %w", err)
	}
	rdb.SetMaxOpenConns(4)
	rdb.SetMaxIdleConns(4)
	if err := rdb.PingContext(ctx); err != nil {
		_ = rdb.Close()
		return nil, fmt.Errorf("store: ping read pool: %w", err)
	}
	return rdb, nil
}

// Path is the database file location.
func (s *Store) Path() string { return s.path }

// Close closes the database handles.
func (s *Store) Close() error {
	var errR error
	if s.rdb != nil && s.rdb != s.db {
		errR = s.rdb.Close()
	}
	errW := s.db.Close()
	return errors.Join(errR, errW)
}

func (s *Store) migrate(ctx context.Context) error {
	stmts := []string{
		`CREATE TABLE IF NOT EXISTS items (
			id          TEXT PRIMARY KEY,
			title       TEXT NOT NULL,
			description TEXT NOT NULL DEFAULT '',
			all_day     INTEGER NOT NULL DEFAULT 0,
			starts_at   TEXT,
			due_at      TEXT,
			date_local  TEXT NOT NULL,
			status      TEXT NOT NULL DEFAULT 'open',
			pinned      INTEGER NOT NULL DEFAULT 0,
			rrule       TEXT NOT NULL DEFAULT '',
			series_id   TEXT,
			sort_key    INTEGER NOT NULL DEFAULT 0,
			carried_from TEXT NOT NULL DEFAULT '',
			manual_rank INTEGER NOT NULL DEFAULT 0,
			priority    INTEGER NOT NULL DEFAULT 0,
			urgent      INTEGER NOT NULL DEFAULT 0,
			important   INTEGER NOT NULL DEFAULT 0,
			inbox       INTEGER NOT NULL DEFAULT 0,
			reminder_at TEXT,
			reminder_sent_at TEXT,
			created_at  TEXT NOT NULL,
			updated_at  TEXT NOT NULL,
			deleted_at  TEXT
		)`,
		`CREATE INDEX IF NOT EXISTS idx_items_date ON items(date_local, status) WHERE deleted_at IS NULL`,
		`CREATE INDEX IF NOT EXISTS idx_items_series ON items(series_id, date_local) WHERE series_id IS NOT NULL AND deleted_at IS NULL`,
		`CREATE TABLE IF NOT EXISTS devices (
			id           TEXT PRIMARY KEY,
			name         TEXT NOT NULL DEFAULT '',
			token_hash   TEXT NOT NULL DEFAULT '',
			panel_w      INTEGER NOT NULL DEFAULT 0,
			panel_h      INTEGER NOT NULL DEFAULT 0,
			row_h        INTEGER NOT NULL DEFAULT 0,
			font_size    INTEGER NOT NULL DEFAULT 0,
			buttons_json TEXT NOT NULL DEFAULT '',
			tz           TEXT NOT NULL DEFAULT '',
			theme        TEXT NOT NULL DEFAULT '',
			battery_mv   INTEGER NOT NULL DEFAULT 0,
			temp_c       REAL NOT NULL DEFAULT 0,
			humidity     REAL NOT NULL DEFAULT 0,
			last_seen_at TEXT,
			revoked_at   TEXT,
			created_at   TEXT NOT NULL
		)`,
		`CREATE TABLE IF NOT EXISTS ops (
			op_id      TEXT PRIMARY KEY,
			device_id  TEXT NOT NULL,
			item_id    TEXT NOT NULL DEFAULT '',
			status     TEXT NOT NULL DEFAULT '',
			applied_at TEXT NOT NULL
		)`,
		`CREATE INDEX IF NOT EXISTS idx_ops_applied ON ops(applied_at)`,
		`CREATE TABLE IF NOT EXISTS settings (
			key        TEXT PRIMARY KEY,
			value      TEXT NOT NULL DEFAULT '',
			updated_at TEXT NOT NULL
		)`,
		`CREATE TABLE IF NOT EXISTS auth_fail (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			ip TEXT NOT NULL,
			at TEXT NOT NULL
		)`,
		`CREATE INDEX IF NOT EXISTS idx_auth_fail_ip ON auth_fail(ip, at)`,
	}
	for _, stmt := range stmts {
		if _, err := s.db.ExecContext(ctx, stmt); err != nil {
			return fmt.Errorf("store: migrate: %w", err)
		}
	}
	var version int
	if err := s.db.QueryRowContext(ctx, "PRAGMA user_version").Scan(&version); err != nil {
		return fmt.Errorf("store: schema version: %w", err)
	}
	if version < 1 {
		// A deleted recurring occurrence must stay deleted: the unique index
		// has to cover tombstones too, otherwise Materialize recreates it.
		for _, stmt := range []string{
			`DROP INDEX IF EXISTS idx_items_series_date`,
			`DELETE FROM items WHERE series_id IS NOT NULL AND deleted_at IS NOT NULL
				AND EXISTS (SELECT 1 FROM items live
					WHERE live.series_id = items.series_id AND live.date_local = items.date_local
					AND live.deleted_at IS NULL AND live.rowid <> items.rowid)`,
			`DELETE FROM items WHERE series_id IS NOT NULL AND deleted_at IS NOT NULL
				AND rowid NOT IN (SELECT MIN(rowid) FROM items
					WHERE series_id IS NOT NULL AND deleted_at IS NOT NULL
					GROUP BY series_id, date_local)`,
			`CREATE UNIQUE INDEX idx_items_series_date ON items(series_id, date_local)
				WHERE series_id IS NOT NULL`,
			`PRAGMA user_version = 1`,
		} {
			if _, err := s.db.ExecContext(ctx, stmt); err != nil {
				return fmt.Errorf("store: migrate series index: %w", err)
			}
		}
	}
	if version < 2 {
		// Device climate arrives with the acks payload. ALTER TABLE cannot say
		// IF NOT EXISTS, so the duplicate-column error is expected on a fresh
		// database that already has them from the CREATE above.
		for _, stmt := range []string{
			`ALTER TABLE devices ADD COLUMN temp_c REAL NOT NULL DEFAULT 0`,
			`ALTER TABLE devices ADD COLUMN humidity REAL NOT NULL DEFAULT 0`,
			`PRAGMA user_version = 2`,
		} {
			if _, err := s.db.ExecContext(ctx, stmt); err != nil &&
				!strings.Contains(err.Error(), "duplicate column name") {
				return fmt.Errorf("store: migrate device climate: %w", err)
			}
		}
	}
	if version < 3 {
		// A carried item remembers the day it slipped from, so the page can say
		// original slip date and the device can draw the carry mark.
		for _, stmt := range []string{
			`ALTER TABLE items ADD COLUMN carried_from TEXT NOT NULL DEFAULT ''`,
			`PRAGMA user_version = 3`,
		} {
			if _, err := s.db.ExecContext(ctx, stmt); err != nil &&
				!strings.Contains(err.Error(), "duplicate column name") {
				return fmt.Errorf("store: migrate carried_from: %w", err)
			}
		}
	}
	if version < 4 {
		// A manual drag order is a separate axis from the clock: sort_key is
		// the start time, manual_rank is the position a person chose. 0 means
		// "never dragged" and falls back to the time ordering.
		for _, stmt := range []string{
			`ALTER TABLE items ADD COLUMN manual_rank INTEGER NOT NULL DEFAULT 0`,
			`PRAGMA user_version = 4`,
		} {
			if _, err := s.db.ExecContext(ctx, stmt); err != nil &&
				!strings.Contains(err.Error(), "duplicate column name") {
				return fmt.Errorf("store: migrate manual_rank: %w", err)
			}
		}
	}
	if _, err := s.db.ExecContext(ctx, `CREATE TABLE IF NOT EXISTS categories (id TEXT PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE); CREATE TABLE IF NOT EXISTS series_exclusions (series_id TEXT NOT NULL, date_local TEXT NOT NULL, PRIMARY KEY(series_id,date_local))`); err != nil {
		return err
	}
	if version < 5 {
		if _, err := s.db.ExecContext(ctx, `ALTER TABLE items ADD COLUMN category_id TEXT REFERENCES categories(id) ON DELETE SET NULL`); err != nil && !strings.Contains(err.Error(), "duplicate column name") {
			return fmt.Errorf("store: migrate category: %w", err)
		}
		if _, err := s.db.ExecContext(ctx, `PRAGMA user_version = 5`); err != nil {
			return err
		}
	}
	if version < 6 {
		for _, stmt := range []string{
			`ALTER TABLE items ADD COLUMN priority INTEGER NOT NULL DEFAULT 0`,
			`ALTER TABLE items ADD COLUMN urgent INTEGER NOT NULL DEFAULT 0`,
			`ALTER TABLE items ADD COLUMN important INTEGER NOT NULL DEFAULT 0`,
			`ALTER TABLE items ADD COLUMN inbox INTEGER NOT NULL DEFAULT 0`,
			`ALTER TABLE items ADD COLUMN reminder_at TEXT`,
			`ALTER TABLE items ADD COLUMN reminder_sent_at TEXT`,
			`ALTER TABLE devices ADD COLUMN theme TEXT NOT NULL DEFAULT ''`,
			`PRAGMA user_version = 6`,
		} {
			if _, err := s.db.ExecContext(ctx, stmt); err != nil &&
				!strings.Contains(err.Error(), "duplicate column name") {
				return fmt.Errorf("store: migrate v6: %w", err)
			}
		}
	}
	for _, stmt := range []string{
		`CREATE TABLE IF NOT EXISTS tags (
			id    TEXT PRIMARY KEY,
			name  TEXT NOT NULL COLLATE NOCASE UNIQUE,
			color TEXT NOT NULL DEFAULT ''
		)`,
		`CREATE TABLE IF NOT EXISTS item_tags (
			item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
			tag_id  TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
			PRIMARY KEY (item_id, tag_id)
		)`,
		`CREATE INDEX IF NOT EXISTS idx_item_tags_tag ON item_tags(tag_id)`,
		`CREATE TABLE IF NOT EXISTS subtasks (
			id         TEXT PRIMARY KEY,
			item_id    TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
			title      TEXT NOT NULL,
			done       INTEGER NOT NULL DEFAULT 0,
			sort_order INTEGER NOT NULL DEFAULT 0,
			created_at TEXT NOT NULL,
			updated_at TEXT NOT NULL
		)`,
		`CREATE INDEX IF NOT EXISTS idx_subtasks_item ON subtasks(item_id, sort_order, created_at)`,
		`CREATE TABLE IF NOT EXISTS push_subscriptions (
			id            TEXT PRIMARY KEY,
			endpoint      TEXT NOT NULL,
			endpoint_hash TEXT NOT NULL UNIQUE,
			p256dh        TEXT NOT NULL,
			auth          TEXT NOT NULL,
			device_name   TEXT NOT NULL DEFAULT '',
			scopes_json   TEXT NOT NULL DEFAULT '["reminder"]',
			enabled       INTEGER NOT NULL DEFAULT 1,
			last_error    TEXT NOT NULL DEFAULT '',
			created_at    TEXT NOT NULL,
			updated_at    TEXT NOT NULL
		)`,
		`CREATE INDEX IF NOT EXISTS idx_items_inbox ON items(inbox, status) WHERE deleted_at IS NULL`,
		`CREATE INDEX IF NOT EXISTS idx_items_reminder ON items(reminder_at) WHERE deleted_at IS NULL AND status = 'open' AND reminder_at IS NOT NULL AND reminder_sent_at IS NULL`,
	} {
		if _, err := s.db.ExecContext(ctx, stmt); err != nil {
			return fmt.Errorf("store: migrate tables v6: %w", err)
		}
	}

	if version < 7 {
		for _, stmt := range []string{
			`CREATE TABLE IF NOT EXISTS days_events (
				id                 TEXT PRIMARY KEY,
				title              TEXT NOT NULL,
				kind               TEXT NOT NULL DEFAULT 'countdown',
				target_date        TEXT NOT NULL DEFAULT '',
				repeat_rule        TEXT NOT NULL DEFAULT 'none',
				icon               TEXT NOT NULL DEFAULT 'calendar',
				color              TEXT NOT NULL DEFAULT '',
				pinned             INTEGER NOT NULL DEFAULT 0,
				remind_days_before INTEGER NOT NULL DEFAULT -1,
				reminder_sent_for  TEXT NOT NULL DEFAULT '',
				done               INTEGER NOT NULL DEFAULT 0,
				done_at            TEXT,
				notes              TEXT NOT NULL DEFAULT '',
				sort_order         INTEGER NOT NULL DEFAULT 0,
				created_at         TEXT NOT NULL,
				updated_at         TEXT NOT NULL
			)`,
			`CREATE INDEX IF NOT EXISTS idx_days_events_kind ON days_events(kind, done, pinned, target_date)`,
			`CREATE TABLE IF NOT EXISTS habit_groups (
				id         TEXT PRIMARY KEY,
				name       TEXT NOT NULL COLLATE NOCASE UNIQUE,
				sort_order INTEGER NOT NULL DEFAULT 0,
				created_at TEXT NOT NULL
			)`,
			`CREATE TABLE IF NOT EXISTS habits (
				id          TEXT PRIMARY KEY,
				group_id    TEXT NOT NULL DEFAULT '',
				name        TEXT NOT NULL,
				description TEXT NOT NULL DEFAULT '',
				icon        TEXT NOT NULL DEFAULT 'flame',
				color       TEXT NOT NULL DEFAULT '#3b5bdb',
				archived    INTEGER NOT NULL DEFAULT 0,
				sort_order  INTEGER NOT NULL DEFAULT 0,
				created_at  TEXT NOT NULL,
				updated_at  TEXT NOT NULL
			)`,
			`CREATE INDEX IF NOT EXISTS idx_habits_active ON habits(archived, sort_order, created_at)`,
			`CREATE TABLE IF NOT EXISTS habit_subprojects (
				id         TEXT PRIMARY KEY,
				habit_id   TEXT NOT NULL REFERENCES habits(id) ON DELETE CASCADE,
				name       TEXT NOT NULL,
				kind       TEXT NOT NULL DEFAULT 'count',
				unit       TEXT NOT NULL DEFAULT '次',
				step       REAL NOT NULL DEFAULT 1,
				target     REAL NOT NULL DEFAULT 0,
				color      TEXT NOT NULL DEFAULT '#3b5bdb',
				sort_order INTEGER NOT NULL DEFAULT 0,
				created_at TEXT NOT NULL
			)`,
			`CREATE INDEX IF NOT EXISTS idx_habit_subprojects_habit ON habit_subprojects(habit_id, sort_order, created_at)`,
			`CREATE TABLE IF NOT EXISTS habit_logs (
				id            TEXT PRIMARY KEY,
				habit_id      TEXT NOT NULL REFERENCES habits(id) ON DELETE CASCADE,
				subproject_id TEXT NOT NULL REFERENCES habit_subprojects(id) ON DELETE CASCADE,
				date_local    TEXT NOT NULL,
				value         REAL NOT NULL DEFAULT 1,
				duration_sec  INTEGER NOT NULL DEFAULT 0,
				note          TEXT NOT NULL DEFAULT '',
				photo_path    TEXT NOT NULL DEFAULT '',
				logged_at     TEXT NOT NULL
			)`,
			`CREATE INDEX IF NOT EXISTS idx_habit_logs_habit_date ON habit_logs(habit_id, date_local)`,
			`CREATE INDEX IF NOT EXISTS idx_habit_logs_logged_at ON habit_logs(logged_at DESC)`,
			`CREATE TABLE IF NOT EXISTS habit_timers (
				subproject_id TEXT PRIMARY KEY REFERENCES habit_subprojects(id) ON DELETE CASCADE,
				habit_id      TEXT NOT NULL REFERENCES habits(id) ON DELETE CASCADE,
				started_at    TEXT NOT NULL
			)`,
			`PRAGMA user_version = 7`,
		} {
			if _, err := s.db.ExecContext(ctx, stmt); err != nil {
				return fmt.Errorf("store: migrate v7: %w", err)
			}
		}
	}

	if version < 8 {
		for _, stmt := range []string{
			`CREATE TABLE IF NOT EXISTS users (
				id            TEXT PRIMARY KEY,
				username      TEXT NOT NULL COLLATE NOCASE UNIQUE,
				display_name  TEXT NOT NULL DEFAULT '',
				password_hash TEXT NOT NULL,
				role          TEXT NOT NULL DEFAULT 'member',
				disabled      INTEGER NOT NULL DEFAULT 0,
				created_at    TEXT NOT NULL,
				updated_at    TEXT NOT NULL,
				last_login_at TEXT
			)`,
			`CREATE TABLE IF NOT EXISTS invites (
				id           TEXT PRIMARY KEY,
				code         TEXT NOT NULL COLLATE NOCASE UNIQUE,
				note         TEXT NOT NULL DEFAULT '',
				created_by   TEXT NOT NULL,
				max_uses     INTEGER NOT NULL DEFAULT 1,
				used_count   INTEGER NOT NULL DEFAULT 0,
				expires_at   TEXT,
				revoked_at   TEXT,
				last_used_by TEXT NOT NULL DEFAULT '',
				created_at   TEXT NOT NULL
			)`,
			`CREATE INDEX IF NOT EXISTS idx_invites_created ON invites(created_at DESC)`,
			`CREATE TABLE IF NOT EXISTS device_routes (
				device_id TEXT PRIMARY KEY,
				user_id   TEXT NOT NULL
			)`,
			`CREATE INDEX IF NOT EXISTS idx_device_routes_user ON device_routes(user_id)`,
			`PRAGMA user_version = 8`,
		} {
			if _, err := s.db.ExecContext(ctx, stmt); err != nil {
				return fmt.Errorf("store: migrate v8: %w", err)
			}
		}
	}

	if version < 9 {
		if _, err := s.db.ExecContext(ctx, `ALTER TABLE users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 1`); err != nil && !strings.Contains(strings.ToLower(err.Error()), "duplicate column") {
			return fmt.Errorf("store: migrate v9: %w", err)
		}
		if _, err := s.db.ExecContext(ctx, `PRAGMA user_version = 9`); err != nil {
			return fmt.Errorf("store: migrate v9 version: %w", err)
		}
	}

	if version < 10 {
		for _, stmt := range []string{
			`CREATE INDEX IF NOT EXISTS idx_habit_logs_habit_date ON habit_logs(habit_id, date_local)`,
			`CREATE INDEX IF NOT EXISTS idx_habit_logs_subproject_date ON habit_logs(subproject_id, date_local)`,
			`CREATE INDEX IF NOT EXISTS idx_items_deleted_status_date ON items(deleted_at, status, date_local)`,
			`CREATE INDEX IF NOT EXISTS idx_items_deleted_status_quad ON items(deleted_at, status, important, urgent)`,
			`PRAGMA user_version = 10`,
		} {
			if _, err := s.db.ExecContext(ctx, stmt); err != nil {
				return fmt.Errorf("store: migrate v10: %w", err)
			}
		}
	}

	if version < 11 {
		for _, stmt := range []string{
			`CREATE INDEX IF NOT EXISTS idx_items_deleted ON items(deleted_at) WHERE deleted_at IS NOT NULL`,
			`CREATE INDEX IF NOT EXISTS idx_items_status_updated ON items(status, updated_at DESC) WHERE deleted_at IS NULL`,
			`CREATE INDEX IF NOT EXISTS idx_items_category_status ON items(category_id, status) WHERE deleted_at IS NULL`,
			`CREATE INDEX IF NOT EXISTS idx_habit_logs_date ON habit_logs(date_local, habit_id)`,
			`PRAGMA user_version = 11`,
		} {
			if _, err := s.db.ExecContext(ctx, stmt); err != nil {
				return fmt.Errorf("store: migrate v11: %w", err)
			}
		}
	}

	if version < 12 {
		for _, stmt := range []string{
			`CREATE TABLE IF NOT EXISTS subscriptions (
				id TEXT PRIMARY KEY,
				name TEXT NOT NULL,
				amount_cents INTEGER NOT NULL DEFAULT 0,
				currency TEXT NOT NULL DEFAULT 'CNY',
				cycle TEXT NOT NULL DEFAULT 'monthly',
				next_date TEXT NOT NULL,
				auto_renew INTEGER NOT NULL DEFAULT 1,
				remind_days_before INTEGER NOT NULL DEFAULT 3,
				reminder_sent_for TEXT NOT NULL DEFAULT '',
				status TEXT NOT NULL DEFAULT 'active',
				category TEXT NOT NULL DEFAULT 'other',
				manage_url TEXT NOT NULL DEFAULT '',
				notes TEXT NOT NULL DEFAULT '',
				created_at DATETIME NOT NULL,
				updated_at DATETIME NOT NULL
			)`,
			`CREATE INDEX IF NOT EXISTS idx_subscriptions_status ON subscriptions(status)`,
			`PRAGMA user_version = 12`,
		} {
			if _, err := s.db.ExecContext(ctx, stmt); err != nil {
				return fmt.Errorf("store: migrate v12: %w", err)
			}
		}
	}

	if version < 13 {
		for _, stmt := range []string{
			`CREATE TABLE IF NOT EXISTS days_event_logs (
				id            TEXT PRIMARY KEY,
				event_id      TEXT NOT NULL,
				kind          TEXT NOT NULL,
				started_date  TEXT NOT NULL DEFAULT '',
				ended_date    TEXT NOT NULL,
				duration_days INTEGER NOT NULL DEFAULT 0,
				note          TEXT NOT NULL DEFAULT '',
				created_at    TEXT NOT NULL
			)`,
			`CREATE INDEX IF NOT EXISTS idx_days_event_logs_event ON days_event_logs(event_id, ended_date DESC, created_at DESC)`,
			`PRAGMA user_version = 13`,
		} {
			if _, err := s.db.ExecContext(ctx, stmt); err != nil {
				return fmt.Errorf("store: migrate v13: %w", err)
			}
		}
	}

	if version < 14 {
		for _, stmt := range []string{
			`CREATE TABLE IF NOT EXISTS subscription_logs (
				id               TEXT PRIMARY KEY,
				subscription_id  TEXT NOT NULL,
				paid_date        TEXT NOT NULL,
				amount_cents     INTEGER NOT NULL,
				currency         TEXT NOT NULL,
				amount_cny_cents INTEGER NOT NULL,
				cycle            TEXT NOT NULL,
				period_start     TEXT NOT NULL DEFAULT '',
				period_end       TEXT NOT NULL DEFAULT '',
				note             TEXT NOT NULL DEFAULT '',
				created_at       TEXT NOT NULL
			)`,
			`CREATE INDEX IF NOT EXISTS idx_subscription_logs_sub ON subscription_logs(subscription_id, paid_date DESC, created_at DESC)`,
			`PRAGMA user_version = 14`,
		} {
			if _, err := s.db.ExecContext(ctx, stmt); err != nil {
				return fmt.Errorf("store: migrate v14: %w", err)
			}
		}
	}

	if version < 15 {
		if _, err := s.db.ExecContext(ctx, `ALTER TABLE subscriptions ADD COLUMN icon TEXT NOT NULL DEFAULT ''`); err != nil && !strings.Contains(strings.ToLower(err.Error()), "duplicate column") {
			return fmt.Errorf("store: migrate v15: %w", err)
		}
		if _, err := s.db.ExecContext(ctx, `PRAGMA user_version = 15`); err != nil {
			return fmt.Errorf("store: migrate v15 version: %w", err)
		}
	}

	return nil
}

// timeLayout keeps sub-second precision and the original offset.
const timeLayout = time.RFC3339Nano

func timeStr(t time.Time) string { return t.Format(timeLayout) }

func nullTime(t *time.Time) any {
	if t == nil || t.IsZero() {
		return nil
	}
	return timeStr(*t)
}

func parseTime(s string) *time.Time {
	if s == "" {
		return nil
	}
	t, err := time.Parse(timeLayout, s)
	if err != nil {
		return nil
	}
	return &t
}

func scanTime(s sql.NullString) *time.Time {
	if !s.Valid {
		return nil
	}
	return parseTime(s.String)
}

func boolInt(b bool) int {
	if b {
		return 1
	}
	return 0
}

package store

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
)

// DefaultBoardTheme is the default ESP32 RLCD theme.
const DefaultBoardTheme = "desk-split"

// ValidBoardThemes lists the allowed device screen themes.
var ValidBoardThemes = []string{
	"desk-split",
	"swiss-clock",
	"bento-ink",
	"timeline",
	"life-board",
	"zen-paper",
	"dense-list",
}

// IsValidBoardTheme reports whether theme is one of the supported board themes.
func IsValidBoardTheme(theme string) bool {
	for _, t := range ValidBoardThemes {
		if t == theme {
			return true
		}
	}
	return false
}

// SetDeviceTheme sets a device's theme override (or "" to inherit settings.board_theme).
func (s *Store) SetDeviceTheme(ctx context.Context, id, theme string) error {
	theme = strings.TrimSpace(theme)
	if theme != "" && !IsValidBoardTheme(theme) {
		return errors.New("不支持的墨水屏主题")
	}
	res, err := s.db.ExecContext(ctx, `UPDATE devices SET theme=? WHERE id=?`, theme, id)
	if err != nil {
		return fmt.Errorf("store: set device theme: %w", err)
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// EffectiveDeviceTheme returns the resolved theme for one device.
func (s *Store) EffectiveDeviceTheme(ctx context.Context, id string) (string, error) {
	if id != "" {
		if d, err := s.Device(ctx, id); err == nil && IsValidBoardTheme(d.Theme) {
			return d.Theme, nil
		}
	}
	if global, err := s.Setting(ctx, "board_theme"); err == nil && IsValidBoardTheme(global) {
		return global, nil
	}
	return DefaultBoardTheme, nil
}

// Tag is a lightweight label attached to items.
type Tag struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Color string `json:"color,omitempty"`
}

// Subtask is one checklist step inside an item.
type Subtask struct {
	ID        string    `json:"id"`
	ItemID    string    `json:"item_id"`
	Title     string    `json:"title"`
	Done      bool      `json:"done"`
	SortOrder int       `json:"sort_order"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`
}

// SubtaskPatch updates selected fields of a subtask.
type SubtaskPatch struct {
	Title     *string `json:"title"`
	Done      *bool   `json:"done"`
	SortOrder *int    `json:"sort_order"`
}

// Tags returns all tags sorted alphabetically.
func (s *Store) Tags(ctx context.Context) ([]Tag, error) {
	rows, err := s.readDB().QueryContext(ctx, `SELECT id, name, color FROM tags ORDER BY name COLLATE NOCASE`)
	if err != nil {
		return nil, fmt.Errorf("store: tags: %w", err)
	}
	defer rows.Close()
	out := make([]Tag, 0, 8)
	for rows.Next() {
		var t Tag
		if err := rows.Scan(&t.ID, &t.Name, &t.Color); err != nil {
			return nil, fmt.Errorf("store: scan tag: %w", err)
		}
		out = append(out, t)
	}
	return out, rows.Err()
}

// SaveTag creates (when id is empty) or updates a tag.
func (s *Store) SaveTag(ctx context.Context, id, name, color string) (Tag, error) {
	name = strings.TrimSpace(name)
	color = strings.TrimSpace(color)
	if name == "" || len([]rune(name)) > 24 {
		return Tag{}, errors.New("标签名称需要 1–24 个字")
	}
	if len(color) > 32 {
		return Tag{}, errors.New("标签颜色格式无效")
	}
	var exists string
	err := s.db.QueryRowContext(ctx, `SELECT id FROM tags WHERE name=? COLLATE NOCASE AND id<>?`, name, id).Scan(&exists)
	if err == nil {
		return Tag{}, errors.New("这个标签已存在")
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return Tag{}, fmt.Errorf("store: check tag: %w", err)
	}
	if id == "" {
		id = uuid.NewString()
		_, err = s.db.ExecContext(ctx, `INSERT INTO tags(id, name, color) VALUES(?,?,?)`, id, name, color)
		if err != nil {
			return Tag{}, fmt.Errorf("store: create tag: %w", err)
		}
		return Tag{ID: id, Name: name, Color: color}, nil
	}
	res, err := s.db.ExecContext(ctx, `UPDATE tags SET name=?, color=? WHERE id=?`, name, color, id)
	if err != nil {
		return Tag{}, fmt.Errorf("store: update tag: %w", err)
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return Tag{}, ErrNotFound
	}
	return Tag{ID: id, Name: name, Color: color}, nil
}

// DeleteTag removes a tag and its item links.
func (s *Store) DeleteTag(ctx context.Context, id string) error {
	res, err := s.db.ExecContext(ctx, `DELETE FROM tags WHERE id=?`, id)
	if err != nil {
		return fmt.Errorf("store: delete tag: %w", err)
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

func replaceItemTagsTx(ctx context.Context, tx *sql.Tx, itemID string, tagIDs []string) error {
	seen := make(map[string]bool, len(tagIDs))
	dedup := make([]string, 0, len(tagIDs))
	for _, raw := range tagIDs {
		id := strings.TrimSpace(raw)
		if id == "" || seen[id] {
			continue
		}
		seen[id] = true
		var n int
		if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM tags WHERE id=?`, id).Scan(&n); err != nil {
			return fmt.Errorf("store: check tag %s: %w", id, err)
		}
		if n == 0 {
			return errors.New("所选标签不存在，请刷新后重试")
		}
		dedup = append(dedup, id)
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM item_tags WHERE item_id=?`, itemID); err != nil {
		return fmt.Errorf("store: clear item tags: %w", err)
	}
	for _, id := range dedup {
		if _, err := tx.ExecContext(ctx, `INSERT INTO item_tags(item_id, tag_id) VALUES(?,?)`, itemID, id); err != nil {
			return fmt.Errorf("store: link item tag: %w", err)
		}
	}
	return nil
}

// CreateSubtask appends a subtask to an existing live item.
func (s *Store) CreateSubtask(ctx context.Context, itemID, title string, sortOrder int) (Subtask, error) {
	title = strings.TrimSpace(title)
	if title == "" {
		return Subtask{}, errors.New("子任务标题不能为空")
	}
	if len([]rune(title)) > 200 {
		return Subtask{}, errors.New("子任务标题不能超过 200 个字")
	}
	var exists int
	if err := s.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM items WHERE id=? AND deleted_at IS NULL`, itemID).Scan(&exists); err != nil {
		return Subtask{}, fmt.Errorf("store: check parent item: %w", err)
	}
	if exists == 0 {
		return Subtask{}, ErrNotFound
	}
	if sortOrder == 0 {
		var maxOrder int
		_ = s.db.QueryRowContext(ctx, `SELECT COALESCE(MAX(sort_order), 0) FROM subtasks WHERE item_id=?`, itemID).Scan(&maxOrder)
		sortOrder = maxOrder + 1
	}
	now := s.Now()
	st := Subtask{
		ID:        uuid.NewString(),
		ItemID:    itemID,
		Title:     title,
		Done:      false,
		SortOrder: sortOrder,
		CreatedAt: now,
		UpdatedAt: now,
	}
	_, err := s.db.ExecContext(ctx, `INSERT INTO subtasks(id, item_id, title, done, sort_order, created_at, updated_at)
		VALUES(?,?,?,?,?,?,?)`,
		st.ID, st.ItemID, st.Title, 0, st.SortOrder, timeStr(now), timeStr(now))
	if err != nil {
		return Subtask{}, fmt.Errorf("store: create subtask: %w", err)
	}
	return st, nil
}

// UpdateSubtask applies a partial update to a subtask.
func (s *Store) UpdateSubtask(ctx context.Context, itemID, subtaskID string, p SubtaskPatch) (Subtask, error) {
	var (
		st                   Subtask
		done                 int
		createdAt, updatedAt string
	)
	err := s.db.QueryRowContext(ctx, `SELECT id, item_id, title, done, sort_order, created_at, updated_at
		FROM subtasks WHERE id=? AND item_id=?`, subtaskID, itemID).
		Scan(&st.ID, &st.ItemID, &st.Title, &done, &st.SortOrder, &createdAt, &updatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return Subtask{}, ErrNotFound
	}
	if err != nil {
		return Subtask{}, fmt.Errorf("store: load subtask: %w", err)
	}
	st.Done = done != 0
	if t := parseTime(createdAt); t != nil {
		st.CreatedAt = *t
	}
	if p.Title != nil {
		title := strings.TrimSpace(*p.Title)
		if title == "" {
			return Subtask{}, errors.New("子任务标题不能为空")
		}
		if len([]rune(title)) > 200 {
			return Subtask{}, errors.New("子任务标题不能超过 200 个字")
		}
		st.Title = title
	}
	if p.Done != nil {
		st.Done = *p.Done
	}
	if p.SortOrder != nil {
		st.SortOrder = *p.SortOrder
	}
	st.UpdatedAt = s.Now()
	_, err = s.db.ExecContext(ctx, `UPDATE subtasks SET title=?, done=?, sort_order=?, updated_at=?
		WHERE id=? AND item_id=?`,
		st.Title, boolInt(st.Done), st.SortOrder, timeStr(st.UpdatedAt), st.ID, st.ItemID)
	if err != nil {
		return Subtask{}, fmt.Errorf("store: update subtask: %w", err)
	}
	return st, nil
}

// DeleteSubtask removes one subtask.
func (s *Store) DeleteSubtask(ctx context.Context, itemID, subtaskID string) error {
	res, err := s.db.ExecContext(ctx, `DELETE FROM subtasks WHERE id=? AND item_id=?`, subtaskID, itemID)
	if err != nil {
		return fmt.Errorf("store: delete subtask: %w", err)
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// enrichItems batch-loads tags and subtasks for the given slice in 2 queries.
func (s *Store) enrichItems(ctx context.Context, items []Item) error {
	if len(items) == 0 {
		return nil
	}
	index := make(map[string][]int, len(items))
	placeholders := make([]string, len(items))
	args := make([]any, len(items))
	for i, it := range items {
		items[i].Tags = nil
		items[i].Subtasks = nil
		placeholders[i] = "?"
		args[i] = it.ID
		index[it.ID] = append(index[it.ID], i)
	}
	inClause := strings.Join(placeholders, ",")

	// Tags
	tRows, err := s.readDB().QueryContext(ctx, `SELECT it.item_id, t.id, t.name, t.color
		FROM item_tags it JOIN tags t ON t.id = it.tag_id
		WHERE it.item_id IN (`+inClause+`)
		ORDER BY t.name COLLATE NOCASE`, args...)
	if err != nil {
		return fmt.Errorf("store: load item tags: %w", err)
	}
	for tRows.Next() {
		var itemID string
		var tag Tag
		if err := tRows.Scan(&itemID, &tag.ID, &tag.Name, &tag.Color); err != nil {
			tRows.Close()
			return fmt.Errorf("store: scan item tag: %w", err)
		}
		for _, idx := range index[itemID] {
			items[idx].Tags = append(items[idx].Tags, tag)
		}
	}
	if err := tRows.Err(); err != nil {
		tRows.Close()
		return fmt.Errorf("store: item tags: %w", err)
	}
	tRows.Close()

	// Subtasks
	sRows, err := s.readDB().QueryContext(ctx, `SELECT id, item_id, title, done, sort_order, created_at, updated_at
		FROM subtasks WHERE item_id IN (`+inClause+`)
		ORDER BY sort_order ASC, created_at ASC`, args...)
	if err != nil {
		return fmt.Errorf("store: load subtasks: %w", err)
	}
	for sRows.Next() {
		var st Subtask
		var done int
		var createdAt, updatedAt string
		if err := sRows.Scan(&st.ID, &st.ItemID, &st.Title, &done, &st.SortOrder, &createdAt, &updatedAt); err != nil {
			sRows.Close()
			return fmt.Errorf("store: scan subtask: %w", err)
		}
		st.Done = done != 0
		if t := parseTime(createdAt); t != nil {
			st.CreatedAt = *t
		}
		if t := parseTime(updatedAt); t != nil {
			st.UpdatedAt = *t
		}
		for _, idx := range index[st.ItemID] {
			items[idx].Subtasks = append(items[idx].Subtasks, st)
		}
	}
	if err := sRows.Err(); err != nil {
		sRows.Close()
		return fmt.Errorf("store: subtasks: %w", err)
	}
	sRows.Close()
	return nil
}

// InboxItems lists open unscheduled items (inbox=1 or empty date_local).
func (s *Store) InboxItems(ctx context.Context) ([]Item, error) {
	rows, err := s.readDB().QueryContext(ctx, `SELECT `+itemSelect+` FROM items
		WHERE deleted_at IS NULL AND status = 'open' AND (inbox = 1 OR date_local = '')
		ORDER BY pinned DESC, priority DESC, created_at ASC`)
	if err != nil {
		return nil, fmt.Errorf("store: inbox items: %w", err)
	}
	items, err := collectItems(rows)
	if err != nil {
		return nil, err
	}
	if err := s.enrichItems(ctx, items); err != nil {
		return nil, err
	}
	return items, nil
}

// Matrix groups items into the four Eisenhower quadrants.
type Matrix struct {
	Q1 []Item `json:"q1"` // important && urgent
	Q2 []Item `json:"q2"` // important && !urgent
	Q3 []Item `json:"q3"` // !important && urgent
	Q4 []Item `json:"q4"` // !important && !urgent
}

// MatrixItems returns all live non-cancelled items bucketed into Q1..Q4.
func (s *Store) MatrixItems(ctx context.Context, includeDone bool, categoryID string) (Matrix, error) {
	q := `SELECT ` + itemSelect + ` FROM items WHERE deleted_at IS NULL AND status != 'cancelled'`
	var args []any
	if !includeDone {
		q += ` AND status = 'open'`
	}
	if categoryID != "" {
		q += ` AND COALESCE(category_id, 'none') = ?`
		args = append(args, categoryID)
	}
	q += ` ORDER BY pinned DESC, priority DESC, (status = 'done') ASC, date_local ASC, sort_key ASC, created_at ASC`
	rows, err := s.readDB().QueryContext(ctx, q, args...)
	if err != nil {
		return Matrix{}, fmt.Errorf("store: matrix items: %w", err)
	}
	items, err := collectItems(rows)
	if err != nil {
		return Matrix{}, err
	}
	if err := s.enrichItems(ctx, items); err != nil {
		return Matrix{}, err
	}
	m := Matrix{
		Q1: make([]Item, 0),
		Q2: make([]Item, 0),
		Q3: make([]Item, 0),
		Q4: make([]Item, 0),
	}
	for _, it := range items {
		switch {
		case it.Important && it.Urgent:
			m.Q1 = append(m.Q1, it)
		case it.Important && !it.Urgent:
			m.Q2 = append(m.Q2, it)
		case !it.Important && it.Urgent:
			m.Q3 = append(m.Q3, it)
		default:
			m.Q4 = append(m.Q4, it)
		}
	}
	return m, nil
}

// CalendarItems lists live non-cancelled items within [start, end] inclusive.
func (s *Store) CalendarItems(ctx context.Context, start, end string) ([]Item, error) {
	rows, err := s.readDB().QueryContext(ctx, `SELECT `+itemSelect+` FROM items
		WHERE deleted_at IS NULL AND status != 'cancelled'
		  AND date_local >= ? AND date_local <= ?
		ORDER BY date_local ASC, pinned DESC, (status = 'done') ASC, sort_key ASC, created_at ASC`,
		start, end)
	if err != nil {
		return nil, fmt.Errorf("store: calendar items: %w", err)
	}
	items, err := collectItems(rows)
	if err != nil {
		return nil, err
	}
	if err := s.enrichItems(ctx, items); err != nil {
		return nil, err
	}
	return items, nil
}

// DueReminders lists open items whose reminder_at has arrived and has not been sent.
func (s *Store) DueReminders(ctx context.Context, now time.Time, limit int) ([]Item, error) {
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	rows, err := s.db.QueryContext(ctx, `SELECT `+itemSelect+` FROM items
		WHERE deleted_at IS NULL AND status = 'open'
		  AND reminder_at IS NOT NULL AND reminder_sent_at IS NULL
		  AND julianday(reminder_at) <= julianday(?)
		ORDER BY julianday(reminder_at) ASC LIMIT ?`, timeStr(now), limit)
	if err != nil {
		return nil, fmt.Errorf("store: due reminders: %w", err)
	}
	items, err := collectItems(rows)
	if err != nil {
		return nil, err
	}
	due := make([]Item, 0, len(items))
	for _, it := range items {
		if it.ReminderAt != nil && !it.ReminderAt.After(now) {
			due = append(due, it)
		}
	}
	return due, nil
}

// MarkReminderSent marks an item's current reminder_at as sent if it has not changed.
func (s *Store) MarkReminderSent(ctx context.Context, id string, reminderAt, sentAt time.Time) error {
	_, err := s.db.ExecContext(ctx, `UPDATE items SET reminder_sent_at=?
		WHERE id=? AND reminder_sent_at IS NULL AND reminder_at=?`,
		timeStr(sentAt), id, timeStr(reminderAt))
	if err != nil {
		return fmt.Errorf("store: mark reminder sent: %w", err)
	}
	return nil
}

// EndpointHash returns the non-reversible 16-hex-char identifier for a push endpoint.
func EndpointHash(endpoint string) string {
	sum := sha256.Sum256([]byte(endpoint))
	return hex.EncodeToString(sum[:])[:16]
}

// PushSubscription is the full server-side subscription record (never returned via API).
type PushSubscription struct {
	ID           string
	Endpoint     string
	EndpointHash string
	P256DH       string
	Auth         string
	DeviceName   string
	Scopes       []string
	Enabled      bool
	LastError    string
	CreatedAt    time.Time
	UpdatedAt    time.Time
}

// PushSubscriptionSummary is the safe public view returned by /api/v2/push/subscriptions.
type PushSubscriptionSummary struct {
	ID           string    `json:"id"`
	EndpointHash string    `json:"endpoint_hash"`
	DeviceName   string    `json:"device_name"`
	Scopes       []string  `json:"scopes"`
	Enabled      bool      `json:"enabled"`
	UpdatedAt    time.Time `json:"updated_at"`
}

// Summary strips all push secrets before serialization.
func (p PushSubscription) Summary() PushSubscriptionSummary {
	scopes := normalizeScopes(p.Scopes)
	return PushSubscriptionSummary{
		ID:           p.ID,
		EndpointHash: p.EndpointHash,
		DeviceName:   p.DeviceName,
		Scopes:       scopes,
		Enabled:      p.Enabled,
		UpdatedAt:    p.UpdatedAt,
	}
}

// PushSubPatch updates mutable metadata on a push subscription.
type PushSubPatch struct {
	DeviceName *string
	Scopes     *[]string
	Enabled    *bool
}

func normalizeScopes(scopes []string) []string {
	if len(scopes) == 0 {
		return []string{"reminder"}
	}
	seen := map[string]bool{}
	out := make([]string, 0, len(scopes))
	for _, s := range scopes {
		s = strings.TrimSpace(strings.ToLower(s))
		if s == "reminders" {
			s = "reminder"
		}
		if s == "" || seen[s] || len(s) > 32 {
			continue
		}
		seen[s] = true
		out = append(out, s)
	}
	if len(out) == 0 {
		return []string{"reminder"}
	}
	return out
}

func scanPushSub(row interface{ Scan(...any) error }) (PushSubscription, error) {
	var (
		sub                  PushSubscription
		scopesJSON           string
		enabled              int
		createdAt, updatedAt string
	)
	if err := row.Scan(&sub.ID, &sub.Endpoint, &sub.EndpointHash, &sub.P256DH, &sub.Auth,
		&sub.DeviceName, &scopesJSON, &enabled, &sub.LastError, &createdAt, &updatedAt); err != nil {
		return PushSubscription{}, err
	}
	sub.Enabled = enabled != 0
	_ = json.Unmarshal([]byte(scopesJSON), &sub.Scopes)
	sub.Scopes = normalizeScopes(sub.Scopes)
	if t := parseTime(createdAt); t != nil {
		sub.CreatedAt = *t
	}
	if t := parseTime(updatedAt); t != nil {
		sub.UpdatedAt = *t
	}
	return sub, nil
}

const pushSubCols = `id, endpoint, endpoint_hash, p256dh, auth, device_name, scopes_json, enabled, last_error, created_at, updated_at`

// UpsertPushSubscription inserts or updates a subscription keyed by endpoint_hash.
func (s *Store) UpsertPushSubscription(ctx context.Context, sub PushSubscription) (PushSubscription, error) {
	sub.Endpoint = strings.TrimSpace(sub.Endpoint)
	sub.P256DH = strings.TrimSpace(sub.P256DH)
	sub.Auth = strings.TrimSpace(sub.Auth)
	sub.DeviceName = strings.TrimSpace(sub.DeviceName)
	if len([]rune(sub.DeviceName)) > 64 {
		sub.DeviceName = string([]rune(sub.DeviceName)[:64])
	}
	if sub.Endpoint == "" || sub.P256DH == "" || sub.Auth == "" {
		return PushSubscription{}, errors.New("推送订阅信息不完整")
	}
	sub.EndpointHash = EndpointHash(sub.Endpoint)
	sub.Scopes = normalizeScopes(sub.Scopes)
	scopesBytes, _ := json.Marshal(sub.Scopes)
	now := s.Now()
	if sub.ID == "" {
		sub.ID = uuid.NewString()
	}
	sub.Enabled = true
	sub.CreatedAt, sub.UpdatedAt = now, now
	_, err := s.db.ExecContext(ctx, `INSERT INTO push_subscriptions (`+pushSubCols+`)
		VALUES (?,?,?,?,?,?,?,?,?,?,?)
		ON CONFLICT(endpoint_hash) DO UPDATE SET
			endpoint=excluded.endpoint,
			p256dh=excluded.p256dh,
			auth=excluded.auth,
			device_name=CASE WHEN excluded.device_name <> '' THEN excluded.device_name ELSE push_subscriptions.device_name END,
			scopes_json=excluded.scopes_json,
			enabled=1,
			last_error='',
			updated_at=excluded.updated_at`,
		sub.ID, sub.Endpoint, sub.EndpointHash, sub.P256DH, sub.Auth,
		sub.DeviceName, string(scopesBytes), 1, "", timeStr(now), timeStr(now))
	if err != nil {
		return PushSubscription{}, fmt.Errorf("store: upsert push subscription: %w", err)
	}
	row := s.db.QueryRowContext(ctx, `SELECT `+pushSubCols+` FROM push_subscriptions WHERE endpoint_hash=?`, sub.EndpointHash)
	return scanPushSub(row)
}

// PushSubscriptions returns all stored subscriptions. Callers serving HTTP must convert with Summary().
func (s *Store) PushSubscriptions(ctx context.Context) ([]PushSubscription, error) {
	rows, err := s.readDB().QueryContext(ctx, `SELECT `+pushSubCols+` FROM push_subscriptions ORDER BY updated_at DESC`)
	if err != nil {
		return nil, fmt.Errorf("store: list push subscriptions: %w", err)
	}
	defer rows.Close()
	out := make([]PushSubscription, 0)
	for rows.Next() {
		sub, err := scanPushSub(rows)
		if err != nil {
			return nil, fmt.Errorf("store: scan push subscription: %w", err)
		}
		out = append(out, sub)
	}
	return out, rows.Err()
}

// EnabledPushSubscriptions returns active subscriptions optionally filtered by scope and/or hash.
func (s *Store) EnabledPushSubscriptions(ctx context.Context, scope, endpointHash string) ([]PushSubscription, error) {
	all, err := s.PushSubscriptions(ctx)
	if err != nil {
		return nil, err
	}
	out := make([]PushSubscription, 0, len(all))
	for _, sub := range all {
		if !sub.Enabled {
			continue
		}
		if endpointHash != "" && sub.EndpointHash != endpointHash {
			continue
		}
		if scope != "" && !hasScope(sub.Scopes, scope) {
			continue
		}
		out = append(out, sub)
	}
	return out, nil
}

func hasScope(scopes []string, want string) bool {
	want = strings.TrimSpace(strings.ToLower(want))
	if want == "reminders" {
		want = "reminder"
	}
	for _, s := range scopes {
		s = strings.TrimSpace(strings.ToLower(s))
		if s == "reminders" {
			s = "reminder"
		}
		if s == want || s == "*" {
			return true
		}
	}
	return false
}

// UpdatePushSubscription updates metadata/enabled state for one subscription.
func (s *Store) UpdatePushSubscription(ctx context.Context, id string, p PushSubPatch) (PushSubscription, error) {
	row := s.db.QueryRowContext(ctx, `SELECT `+pushSubCols+` FROM push_subscriptions WHERE id=?`, id)
	sub, err := scanPushSub(row)
	if errors.Is(err, sql.ErrNoRows) {
		return PushSubscription{}, ErrNotFound
	}
	if err != nil {
		return PushSubscription{}, fmt.Errorf("store: load push subscription: %w", err)
	}
	if p.DeviceName != nil {
		name := strings.TrimSpace(*p.DeviceName)
		if len([]rune(name)) > 64 {
			name = string([]rune(name)[:64])
		}
		sub.DeviceName = name
	}
	if p.Scopes != nil {
		sub.Scopes = normalizeScopes(*p.Scopes)
	}
	if p.Enabled != nil {
		sub.Enabled = *p.Enabled
	}
	scopesBytes, _ := json.Marshal(sub.Scopes)
	sub.UpdatedAt = s.Now()
	_, err = s.db.ExecContext(ctx, `UPDATE push_subscriptions SET device_name=?, scopes_json=?, enabled=?, updated_at=? WHERE id=?`,
		sub.DeviceName, string(scopesBytes), boolInt(sub.Enabled), timeStr(sub.UpdatedAt), sub.ID)
	if err != nil {
		return PushSubscription{}, fmt.Errorf("store: update push subscription: %w", err)
	}
	return sub, nil
}

// DisablePushSubscription marks a subscription disabled after a 404/410 response.
func (s *Store) DisablePushSubscription(ctx context.Context, id, reason string) error {
	if len(reason) > 200 {
		reason = reason[:200]
	}
	_, err := s.db.ExecContext(ctx, `UPDATE push_subscriptions SET enabled=0, last_error=?, updated_at=? WHERE id=?`,
		reason, timeStr(s.Now()), id)
	if err != nil {
		return fmt.Errorf("store: disable push subscription: %w", err)
	}
	return nil
}

// DeletePushSubscription permanently deletes a subscription.
func (s *Store) DeletePushSubscription(ctx context.Context, id string) error {
	res, err := s.db.ExecContext(ctx, `DELETE FROM push_subscriptions WHERE id=?`, id)
	if err != nil {
		return fmt.Errorf("store: delete push subscription: %w", err)
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

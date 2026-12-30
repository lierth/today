package store

import (
	"context"
	"crypto/rand"
	"database/sql"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"

	"github.com/google/uuid"
)

// OwnerUserID is the stable ID of the primary administrator account whose data
// lives in the root today.db for seamless upgrade compatibility.
const OwnerUserID = "owner"

// UserRole distinguishes server administrators from invited members.
type UserRole string

const (
	RoleAdmin  UserRole = "admin"
	RoleMember UserRole = "member"
)

// User represents a Today account in the central registry.
type User struct {
	ID           string     `json:"id"`
	Username     string     `json:"username"`
	DisplayName  string     `json:"display_name"`
	PasswordHash string     `json:"-"`
	Role         UserRole   `json:"role"`
	Disabled     bool       `json:"disabled"`
	TokenVersion int        `json:"-"`
	CreatedAt    time.Time  `json:"created_at"`
	UpdatedAt    time.Time  `json:"updated_at"`
	LastLoginAt  *time.Time `json:"last_login_at,omitempty"`
}

// Invite is an invitation code gating new user registration.
type Invite struct {
	ID         string     `json:"id"`
	Code       string     `json:"code"`
	Note       string     `json:"note"`
	CreatedBy  string     `json:"created_by"`
	MaxUses    int        `json:"max_uses"`
	UsedCount  int        `json:"used_count"`
	ExpiresAt  *time.Time `json:"expires_at,omitempty"`
	RevokedAt  *time.Time `json:"revoked_at,omitempty"`
	LastUsedBy string     `json:"last_used_by,omitempty"`
	CreatedAt  time.Time  `json:"created_at"`
}

// Active reports whether an invite can still be redeemed at now.
func (inv Invite) Active(now time.Time) bool {
	if inv.RevokedAt != nil {
		return false
	}
	if inv.ExpiresAt != nil && !now.Before(*inv.ExpiresAt) {
		return false
	}
	if inv.MaxUses > 0 && inv.UsedCount >= inv.MaxUses {
		return false
	}
	return true
}

var validUsernameRe = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9._-]{1,31}$`)

// ValidateUsername enforces safe, readable ASCII usernames.
func ValidateUsername(raw string) (string, error) {
	u := strings.TrimSpace(raw)
	if !validUsernameRe.MatchString(u) {
		return "", errors.New("用户名需为 2~32 位字母或数字（可含 . _ -），且以字母或数字开头")
	}
	return strings.ToLower(u), nil
}

const inviteAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"

func randomInviteCode() string {
	buf := make([]byte, 12)
	if _, err := rand.Read(buf); err != nil {
		panic("store: crypto/rand: " + err.Error())
	}
	out := make([]byte, 12)
	for i, b := range buf {
		out[i] = inviteAlphabet[int(b)%len(inviteAlphabet)]
	}
	return string(out[:4]) + "-" + string(out[4:8]) + "-" + string(out[8:12])
}

func scanUser(s dayRowScanner) (User, error) {
	var u User
	var role, created, updated string
	var lastLogin sql.NullString
	var disabled int
	err := s.Scan(
		&u.ID, &u.Username, &u.DisplayName, &u.PasswordHash,
		&role, &disabled, &u.TokenVersion, &created, &updated, &lastLogin,
	)
	if err != nil {
		return User{}, err
	}
	u.Role = UserRole(role)
	u.Disabled = disabled != 0
	if u.TokenVersion <= 0 {
		u.TokenVersion = 1
	}
	if t := parseTime(created); t != nil {
		u.CreatedAt = *t
	}
	if t := parseTime(updated); t != nil {
		u.UpdatedAt = *t
	}
	if lastLogin.Valid && lastLogin.String != "" {
		u.LastLoginAt = parseTime(lastLogin.String)
	}
	return u, nil
}

func scanInvite(s dayRowScanner) (Invite, error) {
	var inv Invite
	var created string
	var exp, rev sql.NullString
	err := s.Scan(
		&inv.ID, &inv.Code, &inv.Note, &inv.CreatedBy,
		&inv.MaxUses, &inv.UsedCount, &exp, &rev, &inv.LastUsedBy, &created,
	)
	if err != nil {
		return Invite{}, err
	}
	if t := parseTime(created); t != nil {
		inv.CreatedAt = *t
	}
	if exp.Valid && exp.String != "" {
		inv.ExpiresAt = parseTime(exp.String)
	}
	if rev.Valid && rev.String != "" {
		inv.RevokedAt = parseTime(rev.String)
	}
	return inv, nil
}

// EnsureOwnerUser ensures the primary administrator account exists in users
// and stays synced with the legacy auth_password_hash setting.
func (s *Store) EnsureOwnerUser(ctx context.Context, defaultUsername, passwordHash string) (User, error) {
	cur, err := s.GetUserByID(ctx, OwnerUserID)
	if err == nil {
		if passwordHash != "" && cur.PasswordHash != passwordHash {
			now := s.Now().UTC()
			if _, err := s.db.ExecContext(ctx,
				`UPDATE users SET password_hash=?, updated_at=? WHERE id=?`,
				passwordHash, timeStr(now), OwnerUserID,
			); err != nil {
				return User{}, fmt.Errorf("store: sync owner password: %w", err)
			}
			cur.PasswordHash = passwordHash
			cur.UpdatedAt = now
		}
		return cur, nil
	}
	if !errors.Is(err, ErrNotFound) {
		return User{}, err
	}
	username, err := ValidateUsername(defaultUsername)
	if err != nil {
		username = "admin"
	}
	now := s.Now().UTC()
	u := User{
		ID:           OwnerUserID,
		Username:     username,
		DisplayName:  "管理员",
		PasswordHash: passwordHash,
		Role:         RoleAdmin,
		Disabled:     false,
		CreatedAt:    now,
		UpdatedAt:    now,
	}
	_, err = s.db.ExecContext(ctx, `
		INSERT INTO users (id, username, display_name, password_hash, role, disabled, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, 0, ?, ?)`,
		u.ID, u.Username, u.DisplayName, u.PasswordHash, string(u.Role), timeStr(now), timeStr(now),
	)
	if err != nil {
		return User{}, fmt.Errorf("store: create owner user: %w", err)
	}
	return u, nil
}

// GetUserByID fetches a user by ID.
func (s *Store) GetUserByID(ctx context.Context, id string) (User, error) {
	row := s.readDB().QueryRowContext(ctx, `
		SELECT id, username, display_name, password_hash, role, disabled, token_version, created_at, updated_at, last_login_at
		FROM users WHERE id=?`, id)
	u, err := scanUser(row)
	if errors.Is(err, sql.ErrNoRows) {
		return User{}, ErrNotFound
	}
	if err != nil {
		return User{}, fmt.Errorf("store: get user by id: %w", err)
	}
	return u, nil
}

// GetUserByUsername fetches a user case-insensitively by username.
func (s *Store) GetUserByUsername(ctx context.Context, username string) (User, error) {
	username = strings.TrimSpace(strings.ToLower(username))
	if username == "" {
		return User{}, ErrNotFound
	}
	row := s.readDB().QueryRowContext(ctx, `
		SELECT id, username, display_name, password_hash, role, disabled, token_version, created_at, updated_at, last_login_at
		FROM users WHERE username=? COLLATE NOCASE`, username)
	u, err := scanUser(row)
	if errors.Is(err, sql.ErrNoRows) {
		return User{}, ErrNotFound
	}
	if err != nil {
		return User{}, fmt.Errorf("store: get user by username: %w", err)
	}
	return u, nil
}

// ListUsers returns all registered users, admins first then newest members.
func (s *Store) ListUsers(ctx context.Context) ([]User, error) {
	rows, err := s.readDB().QueryContext(ctx, `
		SELECT id, username, display_name, password_hash, role, disabled, token_version, created_at, updated_at, last_login_at
		FROM users
		ORDER BY CASE WHEN id = 'owner' THEN 0 WHEN role = 'admin' THEN 1 ELSE 2 END, created_at ASC`)
	if err != nil {
		return nil, fmt.Errorf("store: list users: %w", err)
	}
	defer rows.Close()
	out := make([]User, 0)
	for rows.Next() {
		u, err := scanUser(rows)
		if err != nil {
			return nil, fmt.Errorf("store: scan user: %w", err)
		}
		out = append(out, u)
	}
	return out, rows.Err()
}

// TouchUserLogin records a user's most recent successful login timestamp.
func (s *Store) TouchUserLogin(ctx context.Context, id string) {
	now := s.Now().UTC()
	_, _ = s.db.ExecContext(ctx, `UPDATE users SET last_login_at=? WHERE id=?`, timeStr(now), id)
}

// UserPatch carries optional updates to a User record.
type UserPatch struct {
	Username     *string
	DisplayName  *string
	PasswordHash *string
	Role         *UserRole
	Disabled     *bool
}

// UpdateUser updates an existing user record.
func (s *Store) UpdateUser(ctx context.Context, id string, patch UserPatch) (User, error) {
	cur, err := s.GetUserByID(ctx, id)
	if err != nil {
		return User{}, err
	}
	if patch.Username != nil {
		u, err := ValidateUsername(*patch.Username)
		if err != nil {
			return User{}, err
		}
		cur.Username = u
	}
	if patch.DisplayName != nil {
		cur.DisplayName = strings.TrimSpace(*patch.DisplayName)
	}
	if patch.PasswordHash != nil && *patch.PasswordHash != "" {
		cur.PasswordHash = *patch.PasswordHash
	}
	if patch.Role != nil {
		if *patch.Role != RoleAdmin && *patch.Role != RoleMember {
			return User{}, errors.New("角色无效")
		}
		if cur.ID == OwnerUserID && *patch.Role != RoleAdmin {
			return User{}, errors.New("主管理员角色不可降级")
		}
		cur.Role = *patch.Role
	}
	if patch.Disabled != nil {
		if cur.ID == OwnerUserID && *patch.Disabled {
			return User{}, errors.New("主管理员账号不可禁用")
		}
		cur.Disabled = *patch.Disabled
	}
	cur.UpdatedAt = s.Now().UTC()
	_, err = s.db.ExecContext(ctx, `
		UPDATE users SET username=?, display_name=?, password_hash=?, role=?, disabled=?, updated_at=?
		WHERE id=?`,
		cur.Username, cur.DisplayName, cur.PasswordHash, string(cur.Role),
		boolInt(cur.Disabled), timeStr(cur.UpdatedAt), cur.ID,
	)
	if err != nil {
		if strings.Contains(strings.ToLower(err.Error()), "unique") {
			return User{}, errors.New("该用户名已被使用")
		}
		return User{}, fmt.Errorf("store: update user: %w", err)
	}
	return cur, nil
}

// DeleteUser removes a non-owner user and their device route entries.
func (s *Store) DeleteUser(ctx context.Context, id string) error {
	if id == OwnerUserID {
		return errors.New("主管理员账号不可删除")
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, `DELETE FROM device_routes WHERE user_id=?`, id); err != nil {
		return err
	}
	res, err := tx.ExecContext(ctx, `DELETE FROM users WHERE id=?`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return tx.Commit()
}

// CreateInvite creates a new invitation code with configurable max uses and expiry.
func (s *Store) CreateInvite(ctx context.Context, createdBy, note string, maxUses int, expiresInDays int) (Invite, error) {
	if maxUses < 0 || maxUses > 1000 {
		return Invite{}, errors.New("使用次数需在 0（不限）到 1000 之间")
	}
	if expiresInDays < 0 || expiresInDays > 3650 {
		return Invite{}, errors.New("有效期天数无效")
	}
	now := s.Now().UTC()
	var exp *time.Time
	if expiresInDays > 0 {
		t := now.Add(time.Duration(expiresInDays) * 24 * time.Hour)
		exp = &t
	}
	inv := Invite{
		ID:        uuid.NewString(),
		Code:      randomInviteCode(),
		Note:      strings.TrimSpace(note),
		CreatedBy: createdBy,
		MaxUses:   maxUses,
		UsedCount: 0,
		ExpiresAt: exp,
		CreatedAt: now,
	}
	_, err := s.db.ExecContext(ctx, `
		INSERT INTO invites (id, code, note, created_by, max_uses, used_count, expires_at, revoked_at, last_used_by, created_at)
		VALUES (?, ?, ?, ?, ?, 0, ?, NULL, '', ?)`,
		inv.ID, inv.Code, inv.Note, inv.CreatedBy, inv.MaxUses, nullTime(inv.ExpiresAt), timeStr(now),
	)
	if err != nil {
		return Invite{}, fmt.Errorf("store: create invite: %w", err)
	}
	return inv, nil
}

// ListInvites returns all invitation codes newest first.
func (s *Store) ListInvites(ctx context.Context) ([]Invite, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT id, code, note, created_by, max_uses, used_count, expires_at, revoked_at, last_used_by, created_at
		FROM invites
		ORDER BY created_at DESC`)
	if err != nil {
		return nil, fmt.Errorf("store: list invites: %w", err)
	}
	defer rows.Close()
	out := make([]Invite, 0)
	for rows.Next() {
		inv, err := scanInvite(rows)
		if err != nil {
			return nil, fmt.Errorf("store: scan invite: %w", err)
		}
		out = append(out, inv)
	}
	return out, rows.Err()
}

// GetInviteByCode fetches an invite by code (case-insensitive, trimmed).
func (s *Store) GetInviteByCode(ctx context.Context, code string) (Invite, error) {
	code = strings.ToUpper(strings.TrimSpace(code))
	if code == "" {
		return Invite{}, ErrNotFound
	}
	row := s.db.QueryRowContext(ctx, `
		SELECT id, code, note, created_by, max_uses, used_count, expires_at, revoked_at, last_used_by, created_at
		FROM invites WHERE code=? COLLATE NOCASE`, code)
	inv, err := scanInvite(row)
	if errors.Is(err, sql.ErrNoRows) {
		return Invite{}, ErrNotFound
	}
	if err != nil {
		return Invite{}, fmt.Errorf("store: get invite: %w", err)
	}
	return inv, nil
}

// RevokeInvite revokes an invite immediately.
func (s *Store) RevokeInvite(ctx context.Context, id string) error {
	now := s.Now().UTC()
	res, err := s.db.ExecContext(ctx,
		`UPDATE invites SET revoked_at=? WHERE id=? AND revoked_at IS NULL`,
		timeStr(now), id,
	)
	if err != nil {
		return fmt.Errorf("store: revoke invite: %w", err)
	}
	if n, _ := res.RowsAffected(); n == 0 {
		// Check if it exists at all.
		var exists int
		if err := s.db.QueryRowContext(ctx, `SELECT 1 FROM invites WHERE id=?`, id).Scan(&exists); errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
	}
	return nil
}

// RegisterWithInvite atomically validates and consumes an invitation code and creates a new member account.
func (s *Store) RegisterWithInvite(ctx context.Context, code, username, displayName, passwordHash string) (User, error) {
	normUser, err := ValidateUsername(username)
	if err != nil {
		return User{}, err
	}
	code = strings.ToUpper(strings.TrimSpace(code))
	if code == "" {
		return User{}, errors.New("请输入邀请码")
	}
	if passwordHash == "" {
		return User{}, errors.New("密码无效")
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return User{}, err
	}
	defer tx.Rollback()

	row := tx.QueryRowContext(ctx, `
		SELECT id, code, note, created_by, max_uses, used_count, expires_at, revoked_at, last_used_by, created_at
		FROM invites WHERE code=? COLLATE NOCASE`, code)
	inv, err := scanInvite(row)
	if errors.Is(err, sql.ErrNoRows) {
		return User{}, errors.New("邀请码无效")
	}
	if err != nil {
		return User{}, err
	}
	now := s.Now().UTC()
	if inv.RevokedAt != nil {
		return User{}, errors.New("该邀请码已被撤销")
	}
	if inv.ExpiresAt != nil && !now.Before(*inv.ExpiresAt) {
		return User{}, errors.New("该邀请码已过期")
	}
	if inv.MaxUses > 0 && inv.UsedCount >= inv.MaxUses {
		return User{}, errors.New("该邀请码已用完")
	}

	disp := strings.TrimSpace(displayName)
	if disp == "" {
		disp = normUser
	}
	u := User{
		ID:           uuid.NewString(),
		Username:     normUser,
		DisplayName:  disp,
		PasswordHash: passwordHash,
		Role:         RoleMember,
		Disabled:     false,
		CreatedAt:    now,
		UpdatedAt:    now,
	}
	_, err = tx.ExecContext(ctx, `
		INSERT INTO users (id, username, display_name, password_hash, role, disabled, created_at, updated_at)
		VALUES (?, ?, ?, ?, 'member', 0, ?, ?)`,
		u.ID, u.Username, u.DisplayName, u.PasswordHash, timeStr(now), timeStr(now),
	)
	if err != nil {
		if strings.Contains(strings.ToLower(err.Error()), "unique") {
			return User{}, errors.New("该用户名已被注册")
		}
		return User{}, fmt.Errorf("store: register user: %w", err)
	}

	_, err = tx.ExecContext(ctx, `
		UPDATE invites SET used_count = used_count + 1, last_used_by = ? WHERE id = ?`,
		u.Username, inv.ID,
	)
	if err != nil {
		return User{}, fmt.Errorf("store: consume invite: %w", err)
	}

	if err := tx.Commit(); err != nil {
		return User{}, err
	}
	return u, nil
}

// ErrDeviceOwnedByOther is returned when a user tries to bind or rotate a
// device ID that is already claimed by another account.
var ErrDeviceOwnedByOther = errors.New("该设备 ID 已被其他账号绑定，请更换设备 ID")

// BumpUserTokenVersion increments token_version for one user, immediately
// revoking all of that user's existing cookies and Bearer tokens without
// affecting any other account.
func (s *Store) BumpUserTokenVersion(ctx context.Context, userID string) error {
	res, err := s.db.ExecContext(ctx, `UPDATE users SET token_version = token_version + 1, updated_at = ? WHERE id = ?`, timeStr(s.Now().UTC()), userID)
	if err != nil {
		return fmt.Errorf("store: bump token version: %w", err)
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// SetDeviceOwner records which user owns a paired ESP32 board ID, refusing to
// overwrite an existing route belonging to a different user.
func (s *Store) SetDeviceOwner(ctx context.Context, deviceID, userID string) error {
	if deviceID == "" || userID == "" {
		return nil
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	var existing string
	err = tx.QueryRowContext(ctx, `SELECT user_id FROM device_routes WHERE device_id=?`, deviceID).Scan(&existing)
	if err == nil && existing != "" && existing != userID {
		return ErrDeviceOwnedByOther
	}
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO device_routes (device_id, user_id) VALUES (?, ?)
		ON CONFLICT(device_id) DO UPDATE SET user_id = excluded.user_id`,
		deviceID, userID,
	); err != nil {
		return err
	}
	return tx.Commit()
}

// DeviceRouteOwner returns the explicitly recorded owner for deviceID, or ""
// when no route entry exists yet.
func (s *Store) DeviceRouteOwner(ctx context.Context, deviceID string) string {
	var userID string
	if err := s.readDB().QueryRowContext(ctx, `SELECT user_id FROM device_routes WHERE device_id=?`, deviceID).Scan(&userID); err != nil {
		return ""
	}
	return userID
}

// DeleteDeviceRoute removes a device route entry.
func (s *Store) DeleteDeviceRoute(ctx context.Context, deviceID string) {
	if deviceID == "" {
		return
	}
	_, _ = s.db.ExecContext(ctx, `DELETE FROM device_routes WHERE device_id=?`, deviceID)
}

// DeviceOwner returns the user ID owning deviceID, defaulting to OwnerUserID
// for pre-existing or locally paired boards.
func (s *Store) DeviceOwner(ctx context.Context, deviceID string) string {
	var userID string
	err := s.readDB().QueryRowContext(ctx, `SELECT user_id FROM device_routes WHERE device_id=?`, deviceID).Scan(&userID)
	if err != nil || userID == "" {
		return OwnerUserID
	}
	return userID
}

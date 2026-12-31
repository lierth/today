package server

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"today/internal/store"
)

type tenantCtxKey struct{}

// tenantHandle bundles one user's isolated SQLite Store, Service, and media dir.
// The primary administrator ("owner") reuses Server.st and Server.svc directly.
type tenantHandle struct {
	user     store.User
	st       *store.Store
	svc      *Service
	mediaDir string
}

func passwordTag(hash string, tokenVersion int) string {
	if tokenVersion <= 0 {
		tokenVersion = 1
	}
	sum := sha256.Sum256([]byte(fmt.Sprintf("%s#v%d", hash, tokenVersion)))
	return hex.EncodeToString(sum[:6])
}

func defaultAdminUsername() string {
	if raw := strings.TrimSpace(os.Getenv("TODAY_ADMIN_USER")); raw != "" {
		if norm, err := store.ValidateUsername(raw); err == nil {
			return norm
		}
	}
	return "admin"
}

func (s *Server) usersRootDir() string {
	if s.cfg.DataDir != "" {
		return filepath.Join(s.cfg.DataDir, "users")
	}
	if s.cfg.Paths.Root != "" {
		return filepath.Join(s.cfg.Paths.Root, "users")
	}
	if p := s.st.Path(); p != "" && p != ":memory:" {
		return filepath.Join(filepath.Dir(p), "users")
	}
	return filepath.Join(os.TempDir(), "today-users")
}

const userCacheTTL = 30 * time.Second

type cachedUser struct {
	user      store.User
	expiresAt time.Time
}

func (s *Server) cachedUserByID(ctx context.Context, id string) (store.User, error) {
	if id == "" {
		return store.User{}, store.ErrNotFound
	}
	now := time.Now()
	rev := s.sharedRev.Load()
	s.userCacheMu.RLock()
	if s.userCacheRev == rev && s.userCache != nil {
		if entry, ok := s.userCache[id]; ok && now.Before(entry.expiresAt) {
			s.userCacheMu.RUnlock()
			return entry.user, nil
		}
	}
	var gen uint64
	if s.userCacheGen != nil {
		gen = s.userCacheGen[id]
	}
	s.userCacheMu.RUnlock()

	u, err := s.st.GetUserByID(ctx, id)
	if err != nil {
		return store.User{}, err
	}
	s.userCacheMu.Lock()
	curRev := s.sharedRev.Load()
	if s.userCacheRev != curRev {
		s.userCache = make(map[string]cachedUser)
		s.userCacheRev = curRev
	}
	if s.userCache == nil {
		s.userCache = make(map[string]cachedUser)
	}
	if s.userCacheGen == nil {
		s.userCacheGen = make(map[string]uint64)
	}
	if curRev == rev && s.userCacheGen[id] == gen {
		s.userCache[id] = cachedUser{user: u, expiresAt: now.Add(userCacheTTL)}
	}
	s.userCacheMu.Unlock()
	return u, nil
}

func (s *Server) invalidateUserCache(id string) {
	if id == "" {
		return
	}
	s.sharedRev.Add(1)
	s.userCacheMu.Lock()
	if s.userCacheGen == nil {
		s.userCacheGen = make(map[string]uint64)
	}
	s.userCacheGen[id]++
	delete(s.userCache, id)
	s.userCacheMu.Unlock()
}

func (s *Server) ownerUser(ctx context.Context) store.User {
	if u, err := s.cachedUserByID(ctx, store.OwnerUserID); err == nil {
		return u
	}
	hash, _ := s.st.Setting(ctx, "auth_password_hash")
	if u, err := s.st.EnsureOwnerUser(ctx, defaultAdminUsername(), hash); err == nil {
		s.invalidateUserCache(store.OwnerUserID)
		return u
	}
	return store.User{
		ID:           store.OwnerUserID,
		Username:     defaultAdminUsername(),
		DisplayName:  "管理员",
		PasswordHash: hash,
		Role:         store.RoleAdmin,
	}
}

func (s *Server) tenantByUser(ctx context.Context, u store.User) (*tenantHandle, error) {
	if u.ID == "" || u.ID == store.OwnerUserID {
		return &tenantHandle{
			user:     u,
			st:       s.st,
			svc:      s.svc,
			mediaDir: s.mediaDir(),
		}, nil
	}

	s.tenantsMu.RLock()
	if cached, ok := s.tenants[u.ID]; ok {
		s.tenantsMu.RUnlock()
		copyHandle := *cached
		copyHandle.user = u
		return &copyHandle, nil
	}
	s.tenantsMu.RUnlock()

	s.tenantsMu.Lock()
	defer s.tenantsMu.Unlock()
	if cached, ok := s.tenants[u.ID]; ok {
		copyHandle := *cached
		copyHandle.user = u
		return &copyHandle, nil
	}

	userDir := filepath.Join(s.usersRootDir(), u.ID)
	if err := os.MkdirAll(userDir, 0o700); err != nil {
		return nil, err
	}
	st, err := store.Open(filepath.Join(userDir, "today.db"))
	if err != nil {
		return nil, err
	}
	st.SetNow(func() time.Time { return s.clock() })
	svc := newService(ServiceOptions{
		Store:   st,
		Logger:  s.log,
		Clock:   func() time.Time { return s.clock() },
		Weather: s.weather,
		Paths:   Paths{Root: userDir},
		RefreshAll: func() {
			s.ForceFullRefresh()
		},
		RefreshOne: func(deviceID string) {
			s.ForceRefresh(deviceID)
		},
		SharedWeatherSettings: func(c context.Context) (map[string]string, error) {
			return s.st.Settings(c)
		},
	})
	h := &tenantHandle{
		user:     u,
		st:       st,
		svc:      svc,
		mediaDir: filepath.Join(userDir, "media"),
	}
	if s.tenants == nil {
		s.tenants = make(map[string]*tenantHandle)
	}
	s.tenants[u.ID] = h
	copyHandle := *h
	return &copyHandle, nil
}

func (s *Server) tenantByUserID(ctx context.Context, userID string) (*tenantHandle, error) {
	if userID == "" || userID == store.OwnerUserID {
		return s.tenantByUser(ctx, s.ownerUser(ctx))
	}
	u, err := s.st.GetUserByID(ctx, userID)
	if err != nil {
		return nil, err
	}
	if u.Disabled {
		return nil, errors.New("账号已被禁用")
	}
	return s.tenantByUser(ctx, u)
}

func (s *Server) tenantForDevice(ctx context.Context, deviceID string) (*tenantHandle, error) {
	ownerID := s.st.DeviceOwner(ctx, deviceID)
	return s.tenantByUserID(ctx, ownerID)
}

func (s *Server) tenantFor(r *http.Request) *tenantHandle {
	if r != nil {
		if h, ok := r.Context().Value(tenantCtxKey{}).(*tenantHandle); ok && h != nil {
			return h
		}
	}
	ctx := context.Background()
	if r != nil {
		ctx = r.Context()
	}
	return &tenantHandle{
		user:     s.ownerUser(ctx),
		st:       s.st,
		svc:      s.svc,
		mediaDir: s.mediaDir(),
	}
}

func (s *Server) closeTenant(userID string) {
	if userID == "" || userID == store.OwnerUserID {
		return
	}
	s.tenantsMu.Lock()
	h, ok := s.tenants[userID]
	if ok {
		delete(s.tenants, userID)
	}
	s.tenantsMu.Unlock()
	if ok && h != nil && h.st != nil {
		_ = h.st.Close()
	}
}

func (s *Server) closeTenants() {
	s.tenantsMu.Lock()
	all := s.tenants
	s.tenants = nil
	s.tenantsMu.Unlock()
	for _, h := range all {
		if h != nil && h.st != nil {
			_ = h.st.Close()
		}
	}
}

func (s *Server) activeTenants(ctx context.Context) []*tenantHandle {
	out := []*tenantHandle{{
		user:     s.ownerUser(ctx),
		st:       s.st,
		svc:      s.svc,
		mediaDir: s.mediaDir(),
	}}
	users, err := s.st.ListUsers(ctx)
	if err != nil {
		return out
	}
	for _, u := range users {
		if u.ID == store.OwnerUserID || u.Disabled {
			continue
		}
		dbPath := filepath.Join(s.usersRootDir(), u.ID, "today.db")
		if _, err := os.Stat(dbPath); err != nil {
			continue
		}
		if h, err := s.tenantByUser(ctx, u); err == nil {
			out = append(out, h)
		}
	}
	return out
}

func (s *Server) requireAdmin(next http.HandlerFunc) http.HandlerFunc {
	return s.requireSession(func(w http.ResponseWriter, r *http.Request) {
		t := s.tenantFor(r)
		if t.user.Role != store.RoleAdmin {
			writeAPIError(w, http.StatusForbidden, "仅管理员可执行此操作")
			return
		}
		next(w, r)
	})
}

func (s *Server) removeTenantMediaFile(t *tenantHandle, name string) {
	if !validMediaName.MatchString(name) {
		return
	}
	_ = os.Remove(filepath.Join(t.mediaDir, name))
}

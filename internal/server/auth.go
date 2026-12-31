package server

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"golang.org/x/crypto/argon2"

	"today/internal/store"
)

const (
	sessionCookie  = "today_session"
	sessionUser    = "owner"
	bearerTokenTag = "api"
	sessionTTL     = 30 * 24 * time.Hour

	// Argon2id parameters for password hashing.
	argonMemory  = 64 * 1024
	argonTime    = 3
	argonThreads = 2
	argonSaltLen = 16
	argonKeyLen  = 32
)

func b64(b []byte) string { return base64.RawStdEncoding.EncodeToString(b) }

func randomBytes(n int) []byte {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		panic("server: crypto/rand: " + err.Error())
	}
	return b
}

// hashPassword returns a PHC argon2id string.
func hashPassword(pw string) (string, error) {
	if pw == "" {
		return "", errors.New("server: empty password")
	}
	salt := randomBytes(argonSaltLen)
	key := argon2.IDKey([]byte(pw), salt, argonTime, argonMemory, argonThreads, argonKeyLen)
	return fmt.Sprintf("$argon2id$v=19$m=%d,t=%d,p=%d$%s$%s",
		argonMemory, argonTime, argonThreads, b64(salt), b64(key)), nil
}

// verifyPassword compares a password with a PHC argon2id string.
func verifyPassword(encoded, pw string) bool {
	parts := strings.Split(encoded, "$")
	if len(parts) != 6 || parts[1] != "argon2id" {
		return false
	}
	var memory uint32
	var iter uint32
	var threads uint8
	if _, err := fmt.Sscanf(parts[3], "m=%d,t=%d,p=%d", &memory, &iter, &threads); err != nil {
		return false
	}
	salt, err := base64.RawStdEncoding.DecodeString(parts[4])
	if err != nil {
		return false
	}
	want, err := base64.RawStdEncoding.DecodeString(parts[5])
	if err != nil {
		return false
	}
	got := argon2.IDKey([]byte(pw), salt, iter, memory, threads, uint32(len(want)))
	return subtle.ConstantTimeCompare(got, want) == 1
}

const passwordAlphabet = "abcdefghijkmnpqrstuvwxyz23456789"

func randomPassword(n int) string {
	out := make([]byte, n)
	buf := randomBytes(n)
	for i := range out {
		out[i] = passwordAlphabet[int(buf[i])%len(passwordAlphabet)]
	}
	return string(out)
}

// EnsureAuth makes sure a password hash and a session key exist. It returns
// the generated plaintext password once, or "" when one was already set.
func (s *Server) EnsureAuth(ctx context.Context) (string, error) {
	return s.EnsureAuthWithPassword(ctx, "")
}

// EnsureAuthWithPassword initializes the auth password hash when unset.
// When initialPassword is provided it is used silently (never returned or
// logged); when empty, a random password is generated and returned once.
// If a password hash already exists, initialPassword is ignored.
func (s *Server) EnsureAuthWithPassword(ctx context.Context, initialPassword string) (string, error) {
	return s.EnsureAuthWithAccount(ctx, "", initialPassword)
}

// EnsureAuthWithAccount initializes the auth password hash and owner admin
// username when unset. When username is empty it falls back to
// defaultAdminUsername().
func (s *Server) EnsureAuthWithAccount(ctx context.Context, username, initialPassword string) (string, error) {
	ownerUser := defaultAdminUsername()
	if strings.TrimSpace(username) != "" {
		norm, err := store.ValidateUsername(username)
		if err != nil {
			return "", err
		}
		ownerUser = norm
	}
	hash, err := s.st.Setting(ctx, "auth_password_hash")
	if err != nil {
		return "", err
	}
	generated := ""
	if hash == "" {
		pw := initialPassword
		if pw != "" {
			if len([]rune(strings.TrimSpace(pw))) < MinPasswordLength {
				return "", fmt.Errorf("initial password must be at least %d characters", MinPasswordLength)
			}
		} else {
			pw = randomPassword(12)
			generated = pw
		}
		h, err := hashPassword(pw)
		if err != nil {
			return "", err
		}
		if err := s.st.PutSettings(ctx, map[string]string{"auth_password_hash": h}); err != nil {
			return "", err
		}
		hash = h
	}
	if _, err := s.st.EnsureOwnerUser(ctx, ownerUser, hash); err != nil {
		return "", err
	}
	s.invalidateUserCache(store.OwnerUserID)
	if _, err := s.loadSessionKey(ctx); err != nil {
		return "", err
	}
	return generated, nil
}

// SetPasswordHook registers the callback that mirrors the plaintext to the
// keychain. It is a hook, not an import, so the server never depends on a
// platform keychain and the tests never touch the real one.
func (s *Server) SetPasswordHook(fn func(pw string)) {
	s.sessionMu.Lock()
	s.onPassword = fn
	s.sessionMu.Unlock()
}

func (s *Server) passwordHook() func(string) {
	s.sessionMu.RLock()
	defer s.sessionMu.RUnlock()
	return s.onPassword
}

// CheckPassword verifies a plaintext password against the stored hash without
// touching the database. It exists so the host can tell whether its keychain
// copy is still the current one.
func (s *Server) CheckPassword(ctx context.Context, pw string) (bool, error) {
	hash, err := s.st.Setting(ctx, "auth_password_hash")
	if err != nil {
		return false, err
	}
	return hash != "" && verifyPassword(hash, pw), nil
}

// SetPassword replaces the password and rotates the session key, which
// invalidates every existing cookie.
func (s *Server) SetPassword(ctx context.Context, pw string) error {
	if len([]rune(strings.TrimSpace(pw))) < MinPasswordLength {
		return fmt.Errorf("密码至少 %d 位", MinPasswordLength)
	}
	h, err := hashPassword(pw)
	if err != nil {
		return err
	}
	if err := s.st.PutSettings(ctx, map[string]string{"auth_password_hash": h}); err != nil {
		return err
	}
	_, _ = s.st.EnsureOwnerUser(ctx, defaultAdminUsername(), h)
	s.invalidateUserCache(store.OwnerUserID)
	if hook := s.passwordHook(); hook != nil {
		hook(pw)
	}
	return s.RotateSessionKey(ctx)
}

// RotateSessionKey logs every browser session out.
func (s *Server) RotateSessionKey(ctx context.Context) error {
	key := base64.RawURLEncoding.EncodeToString(randomBytes(32))
	if err := s.st.PutSettings(ctx, map[string]string{"auth_session_key": key}); err != nil {
		return err
	}
	s.sessionMu.Lock()
	s.sessionKey = nil
	s.sessionMu.Unlock()
	return nil
}

func (s *Server) loadSessionKey(ctx context.Context) ([]byte, error) {
	s.sessionMu.RLock()
	key := s.sessionKey
	s.sessionMu.RUnlock()
	if key != nil {
		return key, nil
	}
	raw, err := s.st.Setting(ctx, "auth_session_key")
	if err != nil {
		return nil, err
	}
	if raw == "" {
		raw = base64.RawURLEncoding.EncodeToString(randomBytes(32))
		if err := s.st.PutSettings(ctx, map[string]string{"auth_session_key": raw}); err != nil {
			return nil, err
		}
	}
	key, err = base64.RawURLEncoding.DecodeString(raw)
	if err != nil {
		return nil, fmt.Errorf("server: session key: %w", err)
	}
	s.sessionMu.Lock()
	s.sessionKey = key
	s.sessionMu.Unlock()
	return key, nil
}

func signSession(key []byte, payload string) string {
	mac := hmac.New(sha256.New, key)
	mac.Write([]byte(payload))
	return base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
}

func (s *Server) setSessionCookie(w http.ResponseWriter, r *http.Request) {
	s.setSessionCookieForUser(w, r, s.ownerUser(r.Context()))
}

func (s *Server) setSessionCookieForUser(w http.ResponseWriter, r *http.Request, u store.User) {
	token, exp, err := s.issueSignedTokenForUser(r.Context(), sessionUser, u, time.Now())
	if err != nil {
		s.log.Printf("server: session key: %v", err)
		return
	}
	http.SetCookie(w, &http.Cookie{
		Name:     sessionCookie,
		Value:    token,
		Path:     "/",
		Expires:  exp,
		MaxAge:   int(sessionTTL.Seconds()),
		HttpOnly: true,
		Secure:   s.secureCookie(r),
		SameSite: http.SameSiteLaxMode,
	})
}

// secureCookie marks the cookie Secure over TLS directly, when TODAY_ORIGIN
// is HTTPS, or when a reverse proxy passes X-Forwarded-Proto: https.
// Dev mode always forces Secure off so local HTTP development still works.
func (s *Server) secureCookie(r *http.Request) bool {
	if s.cfg.Dev {
		return false
	}
	if r.TLS != nil {
		return true
	}
	if strings.HasPrefix(strings.ToLower(strings.TrimSpace(s.cfg.Origin)), "https://") {
		return true
	}
	proto := strings.TrimSpace(strings.Split(r.Header.Get("X-Forwarded-Proto"), ",")[0])
	return strings.EqualFold(proto, "https")
}

func (s *Server) clearSessionCookie(w http.ResponseWriter, r *http.Request) {
	http.SetCookie(w, &http.Cookie{
		Name:     sessionCookie,
		Value:    "",
		Path:     "/",
		MaxAge:   -1,
		HttpOnly: true,
		Secure:   s.secureCookie(r),
		SameSite: http.SameSiteLaxMode,
	})
}

func (s *Server) issueSignedToken(ctx context.Context, tag string, now time.Time) (string, time.Time, error) {
	return s.issueSignedTokenForUser(ctx, tag, s.ownerUser(ctx), now)
}

func (s *Server) issueSignedTokenForUser(ctx context.Context, tag string, u store.User, now time.Time) (string, time.Time, error) {
	key, err := s.loadSessionKey(ctx)
	if err != nil {
		return "", time.Time{}, err
	}
	uid := u.ID
	if uid == "" {
		uid = store.OwnerUserID
	}
	exp := now.Add(sessionTTL)
	payload := tag + "|" + uid + "|" + passwordTag(u.PasswordHash, u.TokenVersion) + "|" + strconv.FormatInt(exp.Unix(), 10)
	sig := signSession(key, payload)
	return payload + "|" + sig, exp, nil
}

func (s *Server) authenticateSignedToken(ctx context.Context, raw, wantTag string) (store.User, int64, bool) {
	key, err := s.loadSessionKey(ctx)
	if err != nil {
		return store.User{}, 0, false
	}
	parts := strings.Split(raw, "|")
	// Legacy 3-part format: tag|exp|sig -> resolves to owner.
	if len(parts) == 3 && parts[0] == wantTag {
		exp, err := strconv.ParseInt(parts[1], 10, 64)
		if err != nil || time.Now().Unix() >= exp {
			return store.User{}, 0, false
		}
		want := signSession(key, parts[0]+"|"+parts[1])
		if !hmac.Equal([]byte(want), []byte(parts[2])) {
			return store.User{}, 0, false
		}
		u := s.ownerUser(ctx)
		if u.Disabled {
			return store.User{}, 0, false
		}
		return u, exp, true
	}
	// Multi-user 5-part format: tag|userID|pwTag|exp|sig.
	if len(parts) != 5 || parts[0] != wantTag {
		return store.User{}, 0, false
	}
	exp, err := strconv.ParseInt(parts[3], 10, 64)
	if err != nil || time.Now().Unix() >= exp {
		return store.User{}, 0, false
	}
	payload := parts[0] + "|" + parts[1] + "|" + parts[2] + "|" + parts[3]
	want := signSession(key, payload)
	if !hmac.Equal([]byte(want), []byte(parts[4])) {
		return store.User{}, 0, false
	}
	var u store.User
	if parts[1] == store.OwnerUserID {
		u = s.ownerUser(ctx)
	} else {
		u, err = s.cachedUserByID(ctx, parts[1])
		if err != nil {
			return store.User{}, 0, false
		}
	}
	if u.Disabled {
		return store.User{}, 0, false
	}
	if passwordTag(u.PasswordHash, u.TokenVersion) != parts[2] {
		return store.User{}, 0, false
	}
	return u, exp, true
}

func (s *Server) verifySignedToken(ctx context.Context, raw, wantTag string) bool {
	_, _, ok := s.authenticateSignedToken(ctx, raw, wantTag)
	return ok
}

func (s *Server) authenticateBearer(r *http.Request) (store.User, bool) {
	if !strings.HasPrefix(r.URL.Path, "/api/") {
		return store.User{}, false
	}
	authz := strings.TrimSpace(r.Header.Get("Authorization"))
	if len(authz) < 8 || !strings.EqualFold(authz[:7], "Bearer ") {
		return store.User{}, false
	}
	token := strings.TrimSpace(authz[7:])
	if token == "" {
		return store.User{}, false
	}
	u, _, ok := s.authenticateSignedToken(r.Context(), token, bearerTokenTag)
	return u, ok
}

func (s *Server) validBearerToken(r *http.Request) bool {
	_, ok := s.authenticateBearer(r)
	return ok
}

func (s *Server) authenticateSession(r *http.Request) (store.User, int64, bool) {
	c, err := r.Cookie(sessionCookie)
	if err != nil {
		return store.User{}, 0, false
	}
	return s.authenticateSignedToken(r.Context(), c.Value, sessionUser)
}

func (s *Server) validSession(r *http.Request) bool {
	_, _, ok := s.authenticateSession(r)
	return ok
}

// renewSession slides the 30-day cookie forward once it is halfway through
// its life using the exp already verified by authenticateSession.
func (s *Server) renewSession(w http.ResponseWriter, r *http.Request, u store.User, exp int64) {
	if exp > 0 && time.Until(time.Unix(exp, 0)) < sessionTTL/2 {
		s.setSessionCookieForUser(w, r, u)
	}
}

func (s *Server) requireSession(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var (
			u          store.User
			exp        int64
			fromCookie bool
		)
		if bu, ok := s.authenticateBearer(r); ok {
			u = bu
		} else if su, sexp, ok := s.authenticateSession(r); ok {
			u = su
			exp = sexp
			fromCookie = true
		} else {
			if strings.HasPrefix(r.URL.Path, "/api/") {
				if r.Header.Get("HX-Request") == "true" {
					w.Header().Set("HX-Redirect", "/login")
				}
				http.Error(w, "unauthorized", http.StatusUnauthorized)
				return
			}
			http.Redirect(w, r, "/login", http.StatusFound)
			return
		}
		h, err := s.tenantByUser(r.Context(), u)
		if err != nil {
			if strings.HasPrefix(r.URL.Path, "/api/") {
				writeAPIError(w, http.StatusInternalServerError, "账号数据初始化失败")
				return
			}
			http.Error(w, "service unavailable", http.StatusInternalServerError)
			return
		}
		if fromCookie {
			s.renewSession(w, r, u, exp)
		}
		req := r.WithContext(context.WithValue(r.Context(), tenantCtxKey{}, h))
		if r.Method == http.MethodGet && etagEligiblePath(r.URL.Path) {
			etag := s.computeAPIETag(req, h)
			w.Header().Set("Cache-Control", "private, no-cache")
			w.Header().Add("Vary", "Cookie")
			w.Header().Add("Vary", "Authorization")
			w.Header().Add("Vary", "Accept-Encoding")
			w.Header().Set("ETag", etag)
			if apiIfNoneMatch(r.Header.Get("If-None-Match"), etag) {
				w.WriteHeader(http.StatusNotModified)
				return
			}
			if entry, ok := s.getAPICache(etag); ok {
				ct := entry.ct
				if ct == "" {
					ct = "application/json; charset=utf-8"
				}
				w.Header().Set("Content-Type", ct)
				if acceptsGzip(r.Header.Get("Accept-Encoding")) && len(entry.gz) > 0 {
					w.Header().Set("Content-Encoding", "gzip")
					w.Header().Set("Content-Length", strconv.Itoa(len(entry.gz)))
					w.WriteHeader(http.StatusOK)
					_, _ = w.Write(entry.gz)
				} else {
					w.Header().Set("Content-Length", strconv.Itoa(len(entry.raw)))
					w.WriteHeader(http.StatusOK)
					_, _ = w.Write(entry.raw)
				}
				return
			}
			rec := newAPICacheRecorder(w)
			next(rec, req)
			s.putAPICache(etag, rec)
			return
		}
		next(w, req)
		if isWriteMethod(r.Method) {
			h.st.BumpRev()
			if r.URL.Path == "/api/v2/settings" || strings.HasPrefix(r.URL.Path, "/api/v2/admin/") {
				s.sharedRev.Add(1)
			}
		}
	}
}

func (s *Server) authenticateCredentials(ctx context.Context, username, password string) (store.User, string, bool) {
	if password == "" {
		return store.User{}, "密码不对", false
	}
	uname := strings.TrimSpace(username)
	var (
		u   store.User
		err error
	)
	if uname == "" {
		u = s.ownerUser(ctx)
	} else {
		_ = s.ownerUser(ctx)
		u, err = s.st.GetUserByUsername(ctx, uname)
		if err != nil {
			return store.User{}, "用户名或密码不对", false
		}
	}
	if u.Disabled {
		return store.User{}, "该账号已被管理员禁用", false
	}
	if u.PasswordHash == "" || !verifyPassword(u.PasswordHash, password) {
		if uname == "" {
			return store.User{}, "密码不对", false
		}
		return store.User{}, "用户名或密码不对", false
	}
	return u, "", true
}

// handleAuthToken authenticates with username + password (username optional for owner)
// and returns a signed Bearer token for remote clients.
func (s *Server) handleAuthToken(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Username string `json:"username"`
		Password string `json:"password"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	ip := clientIP(r)
	now := time.Now()
	if !s.limiter.allow(ip, now) {
		w.Header().Set("Retry-After", "60")
		writeAPIError(w, http.StatusTooManyRequests, "尝试太频繁，请稍后再试")
		return
	}
	ctx := r.Context()
	u, errMsg, ok := s.authenticateCredentials(ctx, body.Username, body.Password)
	if !ok {
		delay := s.limiter.fail(ip, now)
		_ = s.st.RecordAuthFail(ctx, ip, now)
		if delay > 0 {
			s.sleep(delay)
		}
		writeAPIError(w, http.StatusUnauthorized, errMsg)
		return
	}
	s.limiter.success(ip)
	s.st.TouchUserLogin(ctx, u.ID)
	token, exp, err := s.issueSignedTokenForUser(ctx, bearerTokenTag, u, now)
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "无法签发令牌")
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, map[string]any{
		"token":      token,
		"expires_at": exp.UTC().Format(time.RFC3339),
		"user": map[string]any{
			"id":           u.ID,
			"username":     u.Username,
			"display_name": u.DisplayName,
			"role":         u.Role,
		},
	})
}

const (
	handoffTTL     = 30 * time.Second
	handoffMaxSize = 64
)

type handoffEntry struct {
	userID    string
	next      string
	expiresAt time.Time
}

// sanitizeHandoffNext permits only same-origin relative paths starting with "/".
func sanitizeHandoffNext(raw string) string {
	next := strings.TrimSpace(raw)
	if next == "" || !strings.HasPrefix(next, "/") || strings.HasPrefix(next, "//") || strings.Contains(next, "\\") {
		return "/"
	}
	for _, r := range next {
		if r < 0x20 || r == 0x7f {
			return "/"
		}
	}
	return next
}

// handleCreateHandoff mints a short-lived single-use handoff URL so an embedded
// desktop window can exchange its Bearer token for an HttpOnly browser session.
func (s *Server) handleCreateHandoff(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Next string `json:"next"`
	}
	if r.Body != nil {
		dec := json.NewDecoder(io.LimitReader(r.Body, 4096))
		if err := dec.Decode(&body); err != nil && !errors.Is(err, io.EOF) {
			writeAPIError(w, http.StatusBadRequest, "请求格式无效")
			return
		}
	}
	next := sanitizeHandoffNext(body.Next)
	t := s.tenantFor(r)
	uid := t.user.ID
	if uid == "" {
		uid = store.OwnerUserID
	}
	code := base64.RawURLEncoding.EncodeToString(randomBytes(32))
	now := s.clock()

	s.handoffMu.Lock()
	if s.handoffCodes == nil {
		s.handoffCodes = make(map[string]handoffEntry)
	}
	for k, e := range s.handoffCodes {
		if !now.Before(e.expiresAt) {
			delete(s.handoffCodes, k)
		}
	}
	for len(s.handoffCodes) >= handoffMaxSize {
		var oldestKey string
		var oldestAt time.Time
		first := true
		for k, e := range s.handoffCodes {
			if first || e.expiresAt.Before(oldestAt) {
				oldestKey = k
				oldestAt = e.expiresAt
				first = false
			}
		}
		if oldestKey == "" {
			break
		}
		delete(s.handoffCodes, oldestKey)
	}
	s.handoffCodes[code] = handoffEntry{
		userID:    uid,
		next:      next,
		expiresAt: now.Add(handoffTTL),
	}
	s.handoffMu.Unlock()

	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, map[string]string{
		"url": "/auth/handoff?code=" + code,
	})
}

// handleAuthHandoff consumes a single-use code atomically, issues a session
// cookie for its user, and redirects to the validated in-app path.
func (s *Server) handleAuthHandoff(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	code := strings.TrimSpace(r.URL.Query().Get("code"))
	now := s.clock()

	var (
		entry handoffEntry
		ok    bool
	)
	if code != "" {
		s.handoffMu.Lock()
		entry, ok = s.handoffCodes[code]
		if ok {
			delete(s.handoffCodes, code)
		}
		s.handoffMu.Unlock()
	}
	if !ok || !now.Before(entry.expiresAt) {
		http.Redirect(w, r, "/login", http.StatusSeeOther)
		return
	}
	var (
		u   store.User
		err error
	)
	if entry.userID == "" || entry.userID == store.OwnerUserID {
		u = s.ownerUser(r.Context())
	} else {
		u, err = s.cachedUserByID(r.Context(), entry.userID)
		if err != nil {
			http.Redirect(w, r, "/login", http.StatusSeeOther)
			return
		}
	}
	if u.Disabled {
		http.Redirect(w, r, "/login", http.StatusSeeOther)
		return
	}
	s.setSessionCookieForUser(w, r, u)
	http.Redirect(w, r, sanitizeHandoffNext(entry.next), http.StatusSeeOther)
}

func (s *Server) handleLoginPage(w http.ResponseWriter, r *http.Request) {
	if s.validSession(r) {
		http.Redirect(w, r, "/", http.StatusFound)
		return
	}
	lang := s.pageLang(w, r)
	s.renderLogin(w, http.StatusOK, "", "", lang)
}

func (s *Server) handleLoginPost(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	lang := s.reqLang(r, nil)
	if r.URL.Query().Get("logout") == "1" {
		s.clearSessionCookie(w, r)
		http.Redirect(w, r, "/login", http.StatusFound)
		return
	}
	ip := clientIP(r)
	now := time.Now()
	username := strings.TrimSpace(r.FormValue("username"))
	if !s.limiter.allow(ip, now) {
		msg := "尝试太频繁，请稍后再试。"
		if lang == "en" {
			msg = "Too many attempts. Please try again later."
		}
		s.renderLogin(w, http.StatusTooManyRequests, username, msg, lang)
		return
	}
	pw := r.FormValue("password")
	u, errMsg, ok := s.authenticateCredentials(ctx, username, pw)
	if !ok {
		delay := s.limiter.fail(ip, now)
		_ = s.st.RecordAuthFail(ctx, ip, now)
		if delay > 0 {
			select {
			case <-time.After(delay):
			case <-r.Context().Done():
			}
		}
		msg := errMsg + "。"
		if lang == "en" {
			msg = "Invalid username or password."
		}
		s.renderLogin(w, http.StatusUnauthorized, username, msg, lang)
		return
	}
	s.limiter.success(ip)
	s.st.TouchUserLogin(ctx, u.ID)
	s.setSessionCookieForUser(w, r, u)
	http.Redirect(w, r, "/", http.StatusFound)
}

// MinPasswordLength is the one length rule: the login form, the web settings
// page, the Mac app and SetPassword all quote this number, so a password is
// never accepted by one door and refused by another.
const MinPasswordLength = 8

// loginLimiter slows password guessing: 5 attempts per minute per address,
// an increasing delay after each failure (1s, 2s, 4s, capped at 8s), and a
// global ceiling so a remote attacker cannot dodge the per-address rule by
// changing addresses.
type loginLimiter struct {
	mu     sync.Mutex
	fails  map[string][]time.Time
	global []time.Time
}

// globalFailCap is how many failures a minute the whole process absorbs
// before every address has to wait. A household that mistypes its password a
// few times stays far below it; a script spraying addresses does not.
const globalFailCap = 30

func newLoginLimiter() *loginLimiter {
	return &loginLimiter{fails: make(map[string][]time.Time)}
}

func (l *loginLimiter) allow(ip string, now time.Time) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	if len(l.recent(ip, now)) >= 5 {
		return false
	}
	return len(l.recentGlobal(now)) < globalFailCap
}

// fail records one failure and returns the delay the caller should wait.
func (l *loginLimiter) fail(ip string, now time.Time) time.Duration {
	l.mu.Lock()
	defer l.mu.Unlock()
	list := append(l.recent(ip, now), now)
	l.fails[ip] = list
	l.global = append(l.recentGlobal(now), now)
	return l.delayLocked(list)
}

// delay is the wait the next failure from this address would earn, without
// recording one: the password-change route rejects and then sleeps, so it can
// use the same curve as the login form.
func (l *loginLimiter) delay(ip string, now time.Time) time.Duration {
	l.mu.Lock()
	defer l.mu.Unlock()
	list := l.recent(ip, now)
	next := append(list, now)
	return l.delayLocked(next)
}

func (l *loginLimiter) delayLocked(list []time.Time) time.Duration {
	delay := time.Second << min(len(list)-1, 3)
	if delay > 8*time.Second {
		delay = 8 * time.Second
	}
	if delay < 0 {
		return 0
	}
	return delay
}

func (l *loginLimiter) success(ip string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	delete(l.fails, ip)
}

func (l *loginLimiter) recent(ip string, now time.Time) []time.Time {
	cutoff := now.Add(-time.Minute)
	list := l.fails[ip]
	kept := list[:0]
	for _, t := range list {
		if t.After(cutoff) {
			kept = append(kept, t)
		}
	}
	l.fails[ip] = kept
	return kept
}

func (l *loginLimiter) recentGlobal(now time.Time) []time.Time {
	cutoff := now.Add(-time.Minute)
	kept := l.global[:0]
	for _, t := range l.global {
		if t.After(cutoff) {
			kept = append(kept, t)
		}
	}
	l.global = kept
	return kept
}

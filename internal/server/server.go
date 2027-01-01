// Package server exposes the Today API, the React page, the menu-bar app's
// bindings and the device frame endpoint. It depends on store and frame; it
// never imports host.
package server

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"

	"today/internal/boardlink"
	"today/internal/config"
	"today/internal/frame"
	"today/internal/push"
	"today/internal/server/webapp"
	"today/internal/store"
	"today/internal/weather"
)

// Config configures the HTTP listener.
type Config struct {
	Addr    string
	DataDir string
	Origin  string // public origin (e.g. https://today.example.com) for Web Push VAPID sub and CSRF checks
	WebDist string // explicit web bundle directory override
	Dev     bool
	Logger  *log.Logger
	// FallbackPort picks a free port when Addr is taken. The menu-bar app
	// wants that (an app that never starts has no settings page); the CLI
	// leaves it off so a wrong port fails loudly in the terminal.
	FallbackPort bool
	LogKeepDays  int
	PruneLogs    func()
	// Paths is the resolved data layout (~/.today): backups, firmware, and
	// the note the migration left for the settings page.
	Paths Paths
}

// Paths mirrors datahome.Paths for the parts the server uses. It is a plain
// struct so the server package does not import the data layout package.
type Paths struct {
	Root     string
	DB       string
	Backups  string
	Logs     string
	Firmware string
	Run      string // runtime directory for active listen address file (addr)
	// CloudDocs is the resolved iCloud Drive folder, or "" for "no iCloud".
	// It is injected rather than discovered here on purpose: a test that calls
	// backup code must never be able to write into the person's real iCloud,
	// and app.Boot is the only place that looks the folder up.
	CloudDocs string
	// DataNote explains a failed or conflicting migration; empty when normal.
	DataNote string
}

// Server is the long-lived HTTP service.
type Server struct {
	st   *store.Store
	cfg  Config
	log  *log.Logger
	mux  *http.ServeMux
	http *http.Server

	// svc is the rulebook the pages, the /api/v2 JSON API and the Mac app's
	// mygo bindings all call. It holds no *http.Request, so a rule can be
	// tested once and reused by every front end.
	svc *Service

	listenMu       sync.Mutex
	ln             net.Listener
	addr           string
	runAddrWritten string
	onAddr         func(string)
	bindNote       string

	// now is the server's clock. It defaults to the store's, so a test that
	// pins the store clock also pins "today" for pages, frames and backups;
	// two clocks would be a fresh time bomb in every hand-written date.
	now func() time.Time

	startedAt   time.Time
	frameSeq    atomic.Uint64
	instanceID  string
	buildIDOnce sync.Once
	buildIDVal  string

	settingsMu sync.Mutex
	onSettings func(old, new map[string]string)
	firmwareMu sync.RWMutex

	// onPassword runs after SetPassword committed the new hash. The host uses
	// it to keep its keychain copy in step; the server stays platform-neutral.
	onPassword func(pw string)

	sessionMu  sync.RWMutex
	sessionKey []byte

	tenantsMu sync.RWMutex
	tenants   map[string]*tenantHandle
	sharedRev atomic.Uint64

	userCacheMu  sync.RWMutex
	userCache    map[string]cachedUser
	userCacheGen map[string]uint64
	userCacheRev uint64

	apiCacheMu sync.RWMutex
	apiCache   map[string]apiCacheEntry

	frameCacheMu sync.RWMutex
	frameCache   map[string]*frameCacheEntry

	vapidMu     sync.Mutex
	pushSender  *push.Sender // optional override for tests
	updateCache updateCheckCache

	localTokens  localTokenStore
	handoffMu    sync.Mutex
	handoffCodes map[string]handoffEntry
	limiter      *loginLimiter
	sleep       func(time.Duration)

	holidayMu        sync.Mutex
	holidayOverrides map[string]frame.HolidayOverride
	holidayURLs      []string // optional override for tests

	fxSources []fxSourceSpec // optional override for tests

	weather *weather.Client
	// outbound is the one client for requests that leave this machine. It
	// follows the proxy settings; local traffic uses its own clients.
	outbound *http.Client
	preview  previewSet

	refreshMu      sync.Mutex
	refreshAll     bool
	refreshDone    map[string]bool
	refreshOne     map[string]bool // one-off per device, set by ForceRefresh
	factoryResetMu sync.Mutex
	factoryReset   map[string]bool

	carryMu         sync.Mutex
	lastCarry       string            // local date the owner auto-carry last ran
	lastCarryByUser map[string]string // local date auto-carry last ran per tenant

	backups backupState

	diagMu        sync.Mutex
	lastHealthLog time.Time
	lastLogPrune  time.Time

	// The ticker owns a context derived from the caller's, and Shutdown
	// cancels it and waits for tick to return. Without that, the first
	// maintain keeps querying the database after the app closed it, and the
	// next process (or the next Boot in a test) sees "database is locked".
	tickMu     sync.Mutex
	tickCancel context.CancelFunc
	tickDone   chan struct{}

	boardMu   sync.Mutex
	boards    map[string]boardlink.Board
	boardScan func(context.Context) ([]boardlink.Board, error)
	boardHTTP *http.Client
	pairMu    sync.Mutex
}

// New wires the router. Call Start to listen.
func New(st *store.Store, cfg Config) (*Server, error) {
	if cfg.Logger == nil {
		cfg.Logger = log.Default()
	}
	s := &Server{
		st:           st,
		cfg:          cfg,
		refreshAll:   true,
		refreshDone:  map[string]bool{},
		factoryReset: map[string]bool{},
		log:          cfg.Logger,
		mux:          http.NewServeMux(),
		weather:      weather.New(),
		// Outbound HTTP (WeatherAPI now, the update feed later) goes through
		// the configured proxy; loopback and LAN traffic never does.
		outbound:   newOutboundClient(st, cfg.Logger),
		startedAt:  time.Now(),
		addr:       cfg.Addr,
		instanceID: b64(randomBytes(9)),
		limiter:    newLoginLimiter(),
		sleep:      time.Sleep,
		now:        st.Now,
	}
	// WeatherAPI is the one request a frame makes to the internet; it must
	// honour the proxy setting like every other outbound call.
	s.weather.HTTP = s.outbound
	s.svc = newService(ServiceOptions{
		Store:   st,
		Logger:  cfg.Logger,
		Clock:   func() time.Time { return s.clock() },
		Weather: s.weather,
		Paths:   cfg.Paths,
		RefreshAll: func() {
			s.ForceFullRefresh()
		},
		RefreshOne: func(deviceID string) {
			s.ForceRefresh(deviceID)
		},
	})
	s.sharedRev.Store(uint64(time.Now().UnixNano()))
	s.routes()
	s.http = &http.Server{
		Handler:           s.withDiagnostics(s.withOriginCheck(withGzip(s.mux))),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      30 * time.Second,
		IdleTimeout:       60 * time.Second,
	}
	return s, nil
}

// Handler exposes the router for tests.
func (s *Server) Handler() http.Handler {
	return s.withDiagnostics(s.withOriginCheck(withGzip(s.mux)))
}

// withOriginCheck rejects a state-changing request that a browser made from
// another origin. See checkWriteOrigin for the rule.
func (s *Server) withOriginCheck(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// A browser must not re-interpret a JSON error or a PNG as HTML, and
		// the value is harmless for the pages, so it goes on every answer.
		w.Header().Set("X-Content-Type-Options", "nosniff")
		if strings.HasPrefix(r.URL.Path, "/api/") {
			if bid := s.currentBuildID(); bid != "" {
				w.Header().Set("X-Today-Build", bid)
			}
		}
		if !checkWriteOriginWithAllowed(r, s.cfg.Origin) {
			// The React page and the app's fetch both send one of the headers
			// checkWriteOrigin accepts, so this only fires for a stranger's
			// form post.
			http.Error(w, "cross-origin request refused", http.StatusForbidden)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) routes() {
	s.mux.HandleFunc("GET /healthz", s.handleHealthz)
	s.mux.HandleFunc("GET /api/version", s.handleVersion)
	s.mux.HandleFunc("GET /manifest.webmanifest", s.handleManifest)
	s.mux.HandleFunc("GET /local", s.handleLocalLogin)
	s.mux.HandleFunc("GET /auth/handoff", s.handleAuthHandoff)
	s.mux.HandleFunc("GET /login", s.handleLoginPage)
	s.mux.HandleFunc("POST /login", s.handleLoginPost)
	s.mux.HandleFunc("GET /register", s.handleRegisterPage)
	s.mux.HandleFunc("POST /register", s.handleRegisterPost)
	// The login page and PWA manifest name these icons before a session exists.
	for _, name := range loginIcons {
		s.mux.HandleFunc("GET /"+name, s.handleIcon)
	}
	for _, name := range pwaIcons {
		s.mux.HandleFunc("GET /"+name, s.handleIcon)
	}
	s.mux.HandleFunc("GET /splash/{name}", s.handleSplash)
	for _, name := range swScripts {
		s.mux.HandleFunc("GET /"+name, s.handleSWScript)
	}

	s.mux.HandleFunc("GET /v1/devices/{id}/frame", s.handleFrame)
	s.mux.HandleFunc("GET /v1/devices/{id}/firmware", s.handleFirmware)
	s.mux.HandleFunc("POST /v1/devices/{id}/acks", s.handleAcks)
	s.mux.HandleFunc("POST /api/v1/devices/{id}/theme", s.apiDeviceThemeV1)

	s.routesV2()

	// The React app owns everything else. The explicit routes above win over
	// this pattern, so /login stays the inline form and /api/v2 keeps its
	// JSON errors; everything else is a page, and a page needs a session.
	app := webapp.HandlerForDir(s.cfg.WebDist, s.cfg.Dev)
	protectedApp := s.requireSession(func(w http.ResponseWriter, r *http.Request) {
		app.ServeHTTP(w, r)
	})
	s.mux.HandleFunc("GET /", func(w http.ResponseWriter, r *http.Request) {
		if webapp.IsMissingAsset(s.cfg.WebDist, s.cfg.Dev, r.URL.Path) {
			webapp.WriteMissingAsset(w)
			return
		}
		protectedApp(w, r)
	})
}

func (s *Server) handleHealthz(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Today-Instance", s.instanceID)
	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
	defer cancel()
	if _, err := s.st.Setting(ctx, "timezone"); err != nil {
		w.WriteHeader(http.StatusServiceUnavailable)
		_, _ = w.Write([]byte("db unavailable"))
		return
	}
	_, _ = w.Write([]byte("ok"))
}

// InstanceID identifies this process. The shell probes candidate loopback
// addresses and keeps the one that answers with a matching id, so a foreign
// listener squatting on 127.0.0.1:18680 cannot hijack the tray's links.
func (s *Server) InstanceID() string { return s.instanceID }

// Start listens on the configured address and serves in the background. When
// the port is taken by another program it falls back to a free port on the
// same interface instead of exiting: an app that never starts cannot even show
// the settings page that fixes the port. BindNote reports what happened.
func (s *Server) Start(ctx context.Context) error {
	s.ForceFullRefresh()
	// Backups run on the same five-minute ticker as materialisation; installing
	// the hook here means both entry points (the app and todayd) get it.
	s.installBackupHook()
	s.loadHolidayCache()
	s.loadFXCache()
	if err := s.listen(s.Addr(), s.cfg.FallbackPort); err != nil {
		return err
	}
	s.logBootDiagnostics()
	tickCtx, cancel := context.WithCancel(ctx)
	done := make(chan struct{})
	s.tickMu.Lock()
	prev := s.tickCancel
	s.tickCancel, s.tickDone = cancel, done
	s.tickMu.Unlock()
	if prev != nil {
		prev()
	}
	go func() {
		defer close(done)
		var wg sync.WaitGroup
		wg.Add(3)
		go func() {
			defer wg.Done()
			s.reminderLoop(tickCtx)
		}()
		go func() {
			defer wg.Done()
			s.holidayLoop(tickCtx)
		}()
		go func() {
			defer wg.Done()
			s.fxLoop(tickCtx)
		}()
		s.tick(tickCtx)
		wg.Wait()
	}()
	return nil
}

// nextFreeListener walks the ports just above the busy one on the same interface.
// A deterministic neighbour beats a random port: the firmware stores the
// server URL, and a random port would change on every launch.
func nextFreeListener(addr string) (net.Listener, error) {
	host, port, err := net.SplitHostPort(NormalizeAddr(addr))
	if err != nil {
		return nil, err
	}
	n, err := strconv.Atoi(port)
	if err != nil {
		return nil, err
	}
	if n <= 0 {
		// Port 0 already means "any free port"; the kernel picked one, so
		// rebinding to 0 is the fix and the caller supplies its own label.
		return listenTCP(net.JoinHostPort(host, "0"))
	}
	for i := 1; i <= 20 && n+i <= 65535; i++ {
		cand := net.JoinHostPort(host, strconv.Itoa(n+i))
		ln, err := listenTCP(cand)
		if err == nil {
			return ln, nil
		}
	}
	return nil, errors.New("no free port nearby")
}

func listenTCP(addr string) (net.Listener, error) {
	host, port, err := net.SplitHostPort(addr)
	if err == nil && wildcardHost(host) == "*" && port != "" && port != "0" {
		// macOS can bind a wildcard socket even when a more specific listener
		// already receives loopback traffic, including local proxy requests.
		for _, loopback := range []string{"127.0.0.1", "::1"} {
			probe, err := net.Listen("tcp", net.JoinHostPort(loopback, port))
			if errors.Is(err, syscall.EADDRINUSE) {
				return nil, err
			}
			if err == nil {
				_ = probe.Close()
			}
		}
	}
	return net.Listen("tcp", addr)
}

// BindNote is empty unless the configured port was busy at boot.
func (s *Server) BindNote() string {
	s.listenMu.Lock()
	defer s.listenMu.Unlock()
	return s.bindNote
}

// DataNote explains a failed or conflicting data-directory migration; empty
// when the layout is normal.
func (s *Server) DataNote() string { return s.cfg.Paths.DataNote }

func (s *Server) listen(addr string, fallback bool) error {
	ln, err := listenTCP(addr)
	var bindNote string
	if err != nil {
		if !fallback {
			return err
		}
		var fallbackErr error
		ln, fallbackErr = nextFreeListener(addr)
		if fallbackErr != nil {
			return err
		}
		bindNote = err.Error()
		addr = ln.Addr().String()
		s.log.Printf("server: %v; using %s instead (fix the port in %s or with --addr)", err, addr, config.FileName)
	}
	s.listenMu.Lock()
	if s.ln != nil {
		_ = s.ln.Close()
	}
	s.addr = addr
	s.ln = ln
	s.bindNote = bindNote
	s.listenMu.Unlock()
	s.writeRunAddr(ln.Addr().String())
	go s.serve(ln)
	return nil
}

func (s *Server) runAddrFile() string {
	if s.cfg.Paths.Run == "" {
		return ""
	}
	return filepath.Join(s.cfg.Paths.Run, "addr")
}

func (s *Server) writeRunAddr(addr string) {
	path := s.runAddrFile()
	if path == "" || strings.TrimSpace(addr) == "" {
		return
	}
	if err := os.MkdirAll(s.cfg.Paths.Run, 0o700); err != nil {
		s.log.Printf("server: run dir: %v", err)
		return
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, []byte(addr+"\n"), 0o600); err != nil {
		s.log.Printf("server: write run addr: %v", err)
		return
	}
	if err := os.Chmod(tmp, 0o600); err != nil {
		_ = os.Remove(tmp)
		s.log.Printf("server: chmod run addr: %v", err)
		return
	}
	if err := os.Rename(tmp, path); err != nil {
		_ = os.Remove(tmp)
		s.log.Printf("server: rename run addr: %v", err)
		return
	}
	s.listenMu.Lock()
	s.runAddrWritten = addr
	s.listenMu.Unlock()
}

func (s *Server) removeRunAddr() {
	path := s.runAddrFile()
	if path == "" {
		return
	}
	s.listenMu.Lock()
	written := s.runAddrWritten
	s.runAddrWritten = ""
	s.listenMu.Unlock()
	if written == "" {
		return
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		return
	}
	if strings.TrimSpace(string(raw)) == written {
		_ = os.Remove(path)
	}
}

func (s *Server) serve(ln net.Listener) {
	if err := s.http.Serve(ln); err != nil && !errors.Is(err, http.ErrServerClosed) && !errors.Is(err, net.ErrClosed) {
		s.log.Printf("server: serve: %v", err)
	}
}

// Addr is the actual listen address (useful with :0 in tests).
func (s *Server) Addr() string {
	s.listenMu.Lock()
	defer s.listenMu.Unlock()
	if s.ln == nil {
		return s.addr
	}
	return s.ln.Addr().String()
}

// OnAddrChanged registers one callback fired after a successful rebind. The
// shell uses it to drop cached links.
func (s *Server) OnAddrChanged(fn func(addr string)) {
	s.listenMu.Lock()
	s.onAddr = fn
	s.listenMu.Unlock()
}

// Rebind moves the listener to addr. Existing requests finish on the old
// listener; new connections go to the new one.
func (s *Server) Rebind(addr string) error {
	if err := ValidateAddr(addr); err != nil {
		return err
	}
	if sameListen(addr, s.Addr()) {
		return nil
	}
	if err := s.listen(addr, false); err != nil {
		return err
	}
	s.listenMu.Lock()
	fn := s.onAddr
	s.listenMu.Unlock()
	if fn != nil {
		fn(s.Addr())
	}
	return nil
}

// sameListen reports whether two spellings would serve the same socket, so
// that saving the settings page without touching the port does not bounce the
// listener. Wildcard spellings (":18680", "0.0.0.0:18680", "[::]:18680") match
// each other; 127.0.0.1:18680 does not.
func sameListen(a, b string) bool {
	ah, ap, errA := net.SplitHostPort(NormalizeAddr(a))
	bh, bp, errB := net.SplitHostPort(NormalizeAddr(b))
	if errA != nil || errB != nil {
		return a == b
	}
	if ap != bp {
		return false
	}
	return wildcardHost(ah) == wildcardHost(bh)
}

func wildcardHost(h string) string {
	switch h {
	case "", "0.0.0.0", "::", "[::]":
		return "*"
	}
	return h
}

// ExpandAddr fills a bare port with the host currently in use, so typing "8892"
// in the settings page keeps serving on the same interface instead of
// silently widening the listener to every interface.
func ExpandAddr(current, input string) string {
	input = strings.TrimSpace(input)
	if input == "" || strings.Contains(input, ":") {
		return NormalizeAddr(input)
	}
	host, _, err := net.SplitHostPort(NormalizeAddr(current))
	if err != nil {
		return NormalizeAddr(input)
	}
	if host == "" {
		return NormalizeAddr(input)
	}
	return net.JoinHostPort(host, input)
}

// SetListenAddr rebinds and records the address in config.json, so the choice
// survives a restart even when the old port is taken by another program.
func (s *Server) SetListenAddr(addr string) error {
	addr = ExpandAddr(s.Addr(), addr)
	if err := ValidateAddr(addr); err != nil {
		return err
	}
	if err := s.Rebind(addr); err != nil {
		return err
	}
	file, err := config.Load(s.cfg.DataDir)
	if err != nil {
		return err
	}
	file.ListenAddr = addr
	return config.Save(s.cfg.DataDir, file)
}

// Port is the port currently served, without the host part. An unstarted
// server (or one bound to :0) reports "" because there is no real port yet.
func (s *Server) Port() string {
	_, port, err := net.SplitHostPort(s.Addr())
	if err != nil || port == "" || port == "0" {
		return ""
	}
	return port
}

// ListenLabel is what the settings page shows in the port field: the bare port
// when there is one, otherwise the whole address.
func (s *Server) ListenLabel() string {
	if p := s.Port(); p != "" {
		return p
	}
	return s.Addr()
}

// ValidateAddr accepts "port", ":port", "host:port" and "[v6]:port".
func ValidateAddr(addr string) error {
	if strings.TrimSpace(addr) == "" {
		return errors.New("监听地址不能为空")
	}
	addr = NormalizeAddr(addr)
	_, port, err := net.SplitHostPort(addr)
	if err != nil {
		return fmt.Errorf("监听地址要写成 18680 或 0.0.0.0:18680：%s", addr)
	}
	n, err := strconv.Atoi(port)
	if err != nil || n < 1 || n > 65535 {
		return fmt.Errorf("端口无效：%s", port)
	}
	return nil
}

// NormalizeAddr turns a bare port into a wildcard listen address so the
// settings field can accept "8788" and mean the same as ":8788".
func NormalizeAddr(addr string) string {
	addr = strings.TrimSpace(addr)
	if addr == "" {
		return addr
	}
	if _, _, err := net.SplitHostPort(addr); err != nil {
		return ":" + strings.TrimPrefix(addr, ":")
	}
	return addr
}

// Shutdown stops the ticker and the listener gracefully. The ticker is waited
// for: it owns the database connection, and returning before its current
// maintain finishes would close the store underneath it.
func (s *Server) Shutdown(ctx context.Context) error {
	s.tickMu.Lock()
	cancel, done := s.tickCancel, s.tickDone
	s.tickCancel, s.tickDone = nil, nil
	s.tickMu.Unlock()
	if cancel != nil {
		cancel()
	}
	var tickErr error
	if done != nil {
		select {
		case <-done:
		case <-ctx.Done():
			tickErr = ctx.Err()
		}
	}
	defer s.removeRunAddr()
	defer s.closeTenants()
	if s.http == nil {
		return tickErr
	}
	if err := s.http.Shutdown(ctx); err != nil {
		return err
	}
	return tickErr
}

func (s *Server) tick(ctx context.Context) {
	s.maintain(ctx)
	t := time.NewTicker(5 * time.Minute)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			s.maintain(ctx)
		}
	}
}

func (s *Server) maintain(ctx context.Context) {
	loc, err := s.Location(ctx)
	if err != nil {
		s.log.Printf("server: timezone: %v", err)
		return
	}
	now := s.clock().In(loc)
	for _, th := range s.activeTenants(ctx) {
		if th == nil || th.st == nil {
			continue
		}
		tLoc := loc
		if tz, err := th.st.Setting(ctx, "timezone"); err == nil && tz != "" {
			if loaded, lerr := time.LoadLocation(tz); lerr == nil {
				tLoc = loaded
			}
		}
		tNow := s.clock().In(tLoc)
		if err := th.st.PurgeTrash(ctx); err != nil {
			s.log.Printf("server: trash (%s): %v", th.user.ID, err)
		}
		if n, err := th.st.Materialize(ctx, tLoc, tNow, 31); err != nil {
			s.log.Printf("server: materialize (%s): %v", th.user.ID, err)
		} else if n > 0 {
			s.log.Printf("server: materialized %d recurring items (%s)", n, th.user.ID)
		}
		s.autoCarryFor(ctx, th, tLoc, tNow)
		if n, err := th.st.PruneOps(ctx, tNow.AddDate(0, 0, -30)); err == nil && n > 0 {
			s.log.Printf("server: pruned %d op records (%s)", n, th.user.ID)
		}
	}
	s.runDailyHook(now, loc)
	if n, err := s.st.PruneAuthFails(ctx, now.AddDate(0, 0, -1)); err == nil && n > 0 {
		s.log.Printf("server: pruned %d auth failures", n)
	}
	s.maybeLogHealthAndPrune(now)
}

// autoCarry is the 00:05 rule for the owner store (kept for callers/tests).
func (s *Server) autoCarry(ctx context.Context, loc *time.Location, now time.Time) {
	if th, err := s.tenantByUserID(ctx, store.OwnerUserID); err == nil {
		s.autoCarryFor(ctx, th, loc, now)
	}
}

func (s *Server) autoCarryFor(ctx context.Context, th *tenantHandle, loc *time.Location, now time.Time) {
	if th == nil || th.st == nil {
		return
	}
	settings, err := th.st.Settings(ctx)
	if err != nil || !store.BoolSetting(settings, "auto_carry") {
		return
	}
	today := now.Format(store.DateLayout)
	// The 00:00-00:05 tick belongs to the previous day's sleep; the maintain
	// loop runs again within five minutes. This check must come *before* the
	// day is marked, or the early return would burn the whole day and the
	// carry would never run.
	if now.Hour() == 0 && now.Minute() < 5 {
		return
	}
	uid := th.user.ID
	s.carryMu.Lock()
	if uid == store.OwnerUserID && s.lastCarry == today {
		s.carryMu.Unlock()
		return
	}
	if s.lastCarryByUser != nil && s.lastCarryByUser[uid] == today {
		s.carryMu.Unlock()
		return
	}
	s.carryMu.Unlock()
	n, err := th.st.AutoCarry(ctx, today, loc)
	if err != nil {
		// Not marked as done: a transient failure retries on the next tick.
		s.log.Printf("server: auto carry (%s): %v", uid, err)
		return
	}
	s.carryMu.Lock()
	if uid == store.OwnerUserID {
		s.lastCarry = today
	}
	if s.lastCarryByUser == nil {
		s.lastCarryByUser = make(map[string]string)
	}
	s.lastCarryByUser[uid] = today
	s.carryMu.Unlock()
	if n > 0 {
		s.log.Printf("server: auto carried %d items to %s (%s)", n, today, uid)
		s.ForceFullRefresh()
	}
}

// Clock exposes the server clock to tests that build dates by hand.
func (s *Server) Clock() time.Time { return s.clock() }

// clock is the server's wall clock, shared with the store.
func (s *Server) clock() time.Time {
	if s.now == nil {
		return time.Now()
	}
	return s.now()
}

// Location resolves the configured timezone, falling back to the host zone.
func (s *Server) Location(ctx context.Context) (*time.Location, error) {
	name, err := s.st.Setting(ctx, "timezone")
	if err != nil {
		return time.Local, err
	}
	if name == "" {
		return time.Local, nil
	}
	loc, err := time.LoadLocation(name)
	if err != nil {
		return time.Local, nil
	}
	return loc, nil
}

// Today returns the local calendar date used by pages and frames.
func (s *Server) Today(ctx context.Context) (time.Time, *time.Location, error) {
	loc, err := s.Location(ctx)
	if err != nil {
		return time.Time{}, loc, err
	}
	now := s.clock().In(loc)
	return time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, loc), loc, nil
}

// Settings returns the merged settings map for the host.
func (s *Server) Settings(ctx context.Context) (map[string]string, error) {
	return s.st.Settings(ctx)
}

// OnSettingsChanged registers the host hook. Only one host exists.
func (s *Server) OnSettingsChanged(fn func(old, new map[string]string)) {
	s.settingsMu.Lock()
	defer s.settingsMu.Unlock()
	s.onSettings = fn
}

// UpdateSettings persists a diff and notifies the host once.
func (s *Server) UpdateSettings(ctx context.Context, diff map[string]string) (map[string]string, error) {
	if len(diff) == 0 {
		return s.st.Settings(ctx)
	}
	old, err := s.st.Settings(ctx)
	if err != nil {
		return nil, err
	}
	if err := s.st.PutSettings(ctx, diff); err != nil {
		return nil, err
	}
	next, err := s.st.Settings(ctx)
	if err != nil {
		return nil, err
	}
	s.settingsMu.Lock()
	fn := s.onSettings
	s.settingsMu.Unlock()
	if fn != nil {
		fn(old, next)
	}
	if _, changed := diff["backup_keep_days"]; changed {
		s.pruneBackups(ctx)
	}
	return next, nil
}

// TodaySummary powers the menu bar title.
func (s *Server) TodaySummary(ctx context.Context) (total, done int, err error) {
	day, _, err := s.Today(ctx)
	if err != nil {
		return 0, 0, err
	}
	return s.st.TodaySummary(ctx, day.Format(store.DateLayout))
}

// Stats powers the settings/diagnostics block.
func (s *Server) Stats(ctx context.Context) (store.Stats, error) {
	day, _, err := s.Today(ctx)
	if err != nil {
		return store.Stats{}, err
	}
	return s.st.Stats(ctx, day.Format(store.DateLayout))
}

// Store exposes the store to the host (devices page uses it too).
func (s *Server) Store() *store.Store { return s.st }

// Service is the rules layer the page, the API and the app's bindings all
// share. Returning it keeps those three on one implementation instead of
// three copies that drift.
func (s *Server) Service() *Service { return s.svc }

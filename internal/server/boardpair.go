package server

import (
	"context"
	"errors"
	"net"
	"os"
	"regexp"
	"runtime"
	"strings"

	"today/internal/boardlink"
	"today/internal/store"
)

var localHostnamePattern = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,62}\.local$`)

func normalizeLocalHostname(hostname string) string {
	hostname = strings.TrimSuffix(strings.ToLower(strings.TrimSpace(hostname)), ".")
	if hostname != "" && !strings.Contains(hostname, ".") {
		hostname += ".local"
	}
	if !localHostnamePattern.MatchString(hostname) {
		return ""
	}
	return hostname
}

func localHostname() string {
	hostname, err := os.Hostname()
	if err != nil {
		return ""
	}
	return normalizeLocalHostname(hostname)
}

// DiscoverBoards is host-only: browser visitors cannot scan the person's LAN.
func (s *Server) DiscoverBoards(ctx context.Context) ([]boardlink.Board, error) {
	scan := s.boardScan
	if scan == nil {
		scan = boardlink.Scan
	}
	boards, err := scan(ctx)
	if err != nil {
		return nil, err
	}
	s.boardMu.Lock()
	defer s.boardMu.Unlock()
	s.boards = make(map[string]boardlink.Board, len(boards))
	for _, board := range boards {
		s.boards[board.ID] = board
	}
	return boards, nil
}

// PairBoard pairs a discovered display into the owner tenant.
func (s *Server) PairBoard(ctx context.Context, id, code, name string) (store.Device, error) {
	return s.PairBoardFor(ctx, s.st, store.OwnerUserID, id, code, name)
}

// PairBoardFor first proves that the person can read the physical display,
// verifies ownership, and only then writes the device into targetStore and
// records its route under userID.
func (s *Server) PairBoardFor(ctx context.Context, targetStore *store.Store, userID, id, code, name string) (store.Device, error) {
	if !boardlink.ValidID(id) || !boardlink.PairCodePattern.MatchString(code) {
		return store.Device{}, errors.New("请输入屏幕上的 6 位配对码")
	}
	if s.deviceOwnedByOther(ctx, id, userID) {
		return store.Device{}, store.ErrDeviceOwnedByOther
	}
	s.pairMu.Lock()
	defer s.pairMu.Unlock()
	s.boardMu.Lock()
	board, ok := s.boards[id]
	s.boardMu.Unlock()
	if !ok {
		return store.Device{}, errors.New("请先刷新设备列表后重试")
	}
	if !board.Pairable {
		return store.Device{}, errors.New("请按住板子的 BOOT 键 3 秒，打开配对码")
	}
	client := s.boardHTTP
	if client == nil {
		var cleanup func()
		client, cleanup = boardlink.NewPairHTTPClient(board.LocalIP)
		defer cleanup()
	}
	claim := boardlink.NewClaim()
	// A cached address is only a hint; every pairing verifies the display ID and
	// its current on-screen code before writing credentials.
	verification, err := boardlink.Verify(ctx, client, board, id, code, claim)
	if err != nil {
		return store.Device{}, err
	}
	name = strings.TrimSpace(name)
	if existing, err := targetStore.Device(ctx, id); err == nil && name == "" {
		name = existing.Name
	} else if err != nil && !errors.Is(err, store.ErrNotFound) {
		return store.Device{}, err
	}
	if name == "" {
		name = board.Name
	}
	if len(name) > 120 {
		return store.Device{}, errors.New("设备名称过长")
	}
	if err := s.st.SetDeviceOwner(ctx, id, userID); err != nil {
		return store.Device{}, err
	}
	token := newDeviceToken()
	device, err := targetStore.PairDevice(ctx, id, name, tokenHash(token))
	if err != nil {
		return store.Device{}, err
	}
	serverURL := strings.TrimRight(strings.TrimSpace(s.cfg.Origin), "/")
	if serverURL == "" {
		_, port, err := net.SplitHostPort(s.Addr())
		if err != nil {
			return store.Device{}, err
		}
		host := board.LocalIP
		if runtime.GOOS == "darwin" {
			if hostname := localHostname(); hostname != "" {
				host = hostname
			}
		}
		serverURL = "http://" + net.JoinHostPort(host, port)
	}
	if _, err := boardlink.Commit(ctx, client, board, id, verification.Ticket, claim, serverURL, token); err != nil {
		return store.Device{}, err
	}
	s.boardMu.Lock()
	delete(s.boards, id)
	s.boardMu.Unlock()
	return device, nil
}

func (s *Server) deviceOwnedByOther(ctx context.Context, deviceID, userID string) bool {
	if existing := s.st.DeviceRouteOwner(ctx, deviceID); existing != "" && existing != userID {
		return true
	}
	if userID != store.OwnerUserID {
		if d, err := s.st.Device(ctx, deviceID); err == nil && d.RevokedAt == nil {
			return true
		}
	}
	return false
}

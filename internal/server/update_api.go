package server

import (
	"context"
	"net/http"
	"strings"
	"sync"
	"time"

	"today/internal/release"
)

const updateCacheTTL = 10 * time.Minute

type updateCheckCache struct {
	mu      sync.Mutex
	cached  UpdateStatus
	fetched time.Time
	feed    string
}

// UpdateStatus is the read-only update state returned by /api/v2/update/status
// and POST /api/v2/update/check.
type UpdateStatus struct {
	Version    string `json:"version"`
	Latest     string `json:"latest"`
	HasUpdate  bool   `json:"has_update"`
	URL        string `json:"url"`
	CheckedAt  string `json:"checked_at"`
	Status     string `json:"status"`
	Error      string `json:"error,omitempty"`
	DeployMode string `json:"deploy_mode"`
}

func (s *Server) registerUpdateAPI(m *http.ServeMux) {
	m.HandleFunc("GET /api/v2/update/status", s.requireAdmin(s.apiUpdateStatus))
	m.HandleFunc("POST /api/v2/update/check", s.requireAdmin(s.apiUpdateCheck))
}

func (s *Server) apiUpdateStatus(w http.ResponseWriter, r *http.Request) {
	st := s.checkServerUpdate(r.Context(), false)
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, st)
}

func (s *Server) apiUpdateCheck(w http.ResponseWriter, r *http.Request) {
	st := s.checkServerUpdate(r.Context(), true)
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, st)
}

func (s *Server) checkServerUpdate(ctx context.Context, force bool) UpdateStatus {
	feed := ""
	if raw, err := s.st.Setting(ctx, "update_feed"); err == nil {
		feed = strings.TrimSpace(raw)
	}
	if feed == "" {
		feed = release.DefaultUpdateFeed
	}
	now := s.clock()
	deployMode := release.DetectDeployMode()

	s.updateCache.mu.Lock()
	if !force && !s.updateCache.fetched.IsZero() && s.updateCache.feed == feed && now.Sub(s.updateCache.fetched) < updateCacheTTL {
		out := s.updateCache.cached
		out.Version = BuildVersion
		out.DeployMode = deployMode
		s.updateCache.mu.Unlock()
		return out
	}
	s.updateCache.mu.Unlock()

	checkCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	rel, err := release.FetchLatestRelease(checkCtx, s.OutboundAPIClient(), feed)

	out := UpdateStatus{
		Version:    BuildVersion,
		CheckedAt:  now.UTC().Format(time.RFC3339),
		DeployMode: deployMode,
	}
	if err != nil {
		s.log.Printf("server: update check (%s): %v", feed, err)
		friendly := release.ExplainUpdateError(err)
		out.Error = friendly
		out.Status = friendly
	} else {
		out.Latest = rel.Version
		out.URL = rel.PageURL
		out.HasUpdate = release.IsNewer(rel.Version, BuildVersion, false)
		if out.HasUpdate {
			out.Status = "发现新版本 " + rel.Version
		} else {
			out.Status = "已是最新版本"
		}
	}

	s.updateCache.mu.Lock()
	s.updateCache.cached = out
	s.updateCache.fetched = now
	s.updateCache.feed = feed
	s.updateCache.mu.Unlock()
	return out
}

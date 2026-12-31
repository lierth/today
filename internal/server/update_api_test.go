package server

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
)

func TestUpdateStatusAndCheckAPI(t *testing.T) {
	prevVer := BuildVersion
	BuildVersion = "0.1.0"
	t.Cleanup(func() { BuildVersion = prevVer })

	var hits atomic.Int32
	var statusCode atomic.Int32
	statusCode.Store(http.StatusOK)
	feed := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		hits.Add(1)
		code := int(statusCode.Load())
		if code != http.StatusOK {
			w.WriteHeader(code)
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]any{
			"tag_name": "v0.2.0",
			"html_url": "https://github.com/lierth/today/releases/tag/v0.2.0",
		})
	}))
	defer feed.Close()

	t.Setenv("TODAY_DOCKER", "1")
	e := newTestEnv(t)
	e.login(e.password())
	if err := e.st.PutSettings(context.Background(), map[string]string{"update_feed": feed.URL}); err != nil {
		t.Fatal(err)
	}

	// First GET populates cache.
	var st UpdateStatus
	e.apiJSON("GET", "/api/v2/update/status", nil, &st)
	if !st.HasUpdate || st.Latest != "v0.2.0" || st.Version != "0.1.0" || st.DeployMode != "docker" {
		t.Fatalf("unexpected update status: %+v", st)
	}
	if hits.Load() != 1 {
		t.Fatalf("expected 1 feed hit, got %d", hits.Load())
	}

	// Second GET hits 10-minute cache.
	e.apiJSON("GET", "/api/v2/update/status", nil, &st)
	if hits.Load() != 1 {
		t.Fatalf("expected cached response (1 hit), got %d", hits.Load())
	}

	// POST check forces refresh and returns friendly Chinese error on 404.
	statusCode.Store(http.StatusNotFound)
	e.apiJSON("POST", "/api/v2/update/check", map[string]any{}, &st)
	if hits.Load() != 2 || st.Error != "仓库暂未发布正式版本" {
		t.Fatalf("forced check = %+v (hits=%d)", st, hits.Load())
	}
}

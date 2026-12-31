package host

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestRemoteClientTransportAndETag304Cache(t *testing.T) {
	var seenINM []string
	version := "v1"
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/api/v2/today":
			inm := r.Header.Get("If-None-Match")
			seenINM = append(seenINM, inm)
			etag := `W/"today-` + version + `"`
			if inm == etag {
				w.WriteHeader(http.StatusNotModified)
				return
			}
			w.Header().Set("ETag", etag)
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]any{
				"total": 1,
				"done":  0,
				"items": []map[string]any{{"id": "1", "title": "task-" + version, "status": "open"}},
			})
		case r.Method == http.MethodPost && r.URL.Path == "/api/v2/items":
			version = "v2"
			_ = json.NewEncoder(w).Encode(map[string]any{"id": "2", "title": "new"})
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer ts.Close()

	dir := t.TempDir()
	if err := saveRemoteToken(dir, "tok-123"); err != nil {
		t.Fatal(err)
	}
	c := newRemoteClient(ts.URL, dir)
	tr, ok := c.http.Transport.(*http.Transport)
	if !ok || tr.MaxIdleConns != 16 || tr.MaxIdleConnsPerHost != 8 || !tr.ForceAttemptHTTP2 {
		t.Fatalf("unexpected transport config: %#v", c.http.Transport)
	}

	ctx := context.Background()
	// First call fetches 200 and stores ETag.
	t1, err := c.Today(ctx)
	if err != nil || len(t1.Items) != 1 || t1.Items[0].Title != "task-v1" {
		t.Fatalf("Today #1 = %+v err=%v", t1, err)
	}
	// Second call sends If-None-Match, gets 304, returns cached payload.
	t2, err := c.Today(ctx)
	if err != nil || len(t2.Items) != 1 || t2.Items[0].Title != "task-v1" {
		t.Fatalf("Today #2 (304) = %+v err=%v", t2, err)
	}
	if seenINM[0] != "" || seenINM[1] != `W/"today-v1"` {
		t.Fatalf("unexpected If-None-Match headers: %v", seenINM)
	}

	// Non-GET write clears ETag cache immediately.
	if _, err := c.CreateItem(ctx, "new"); err != nil {
		t.Fatal(err)
	}
	t3, err := c.Today(ctx)
	if err != nil || len(t3.Items) != 1 || t3.Items[0].Title != "task-v2" {
		t.Fatalf("Today #3 after write = %+v err=%v", t3, err)
	}
	if seenINM[2] != "" {
		t.Fatalf("expected empty If-None-Match after write, got %q", seenINM[2])
	}
}

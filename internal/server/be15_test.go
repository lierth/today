package server

import (
	"bytes"
	"context"
	"net/http"
	"strings"
	"testing"

	"today/internal/store"
)

func TestLoginPagePolishAndBrandMark(t *testing.T) {
	e := newTestEnv(t)
	body := string(e.body("/login"))
	for _, want := range []string{
		`<span>Today</span>`,
		`viewBox="0 0 44 44"`,
		`#e7e9ee`,
		`#101217`,
		`#3250d2`,
		`#7da8ff`,
		`#52596b`,
		`#8e96ac`,
		`#c5cbd8`,
		`#181c24`,
		`#2a2f3d`,
		`rgba(50,80,210,.12)`,
		`cursor:pointer`,
		`height:38px`,
		`height:42px`,
		`aria-label="显示密码"`,
		`<link rel="manifest" href="/manifest.webmanifest">`,
		`apple-mobile-web-app-capable`,
		`fill="currentColor"`,
		`有邀请码？<a href="/register">注册新账号</a>`,
	} {
		if !strings.Contains(body, want) {
			t.Fatalf("login page missing %q", want)
		}
	}
	for _, banned := range []string{
		`placeholder="admin"`,
		`可在桌面端「设置 → 网络」或服务端环境变量中查看密码`,
		`忘记密码请联系管理员重置`,
	} {
		if strings.Contains(body, banned) {
			t.Fatalf("login page must not contain %q", banned)
		}
	}
}

func TestPreviewPNGThemesDoNotMutateDB(t *testing.T) {
	e := newTestEnv(t)
	e.login(e.password())
	ctx := context.Background()
	if err := e.st.PutSettings(ctx, map[string]string{"board_theme": "desk-split"}); err != nil {
		t.Fatal(err)
	}

	seen := map[string]string{}
	allThemes := []string{
		"desk-split", "swiss-clock", "bento-ink", "timeline", "life-board", "zen-paper", "dense-list",
	}
	for _, theme := range append(append([]string(nil), allThemes...), "invalid-theme") {
		resp := e.get("/api/v2/devices/preview.png?theme=" + theme)
		raw := e.readBody(resp)
		if resp.StatusCode != http.StatusOK || !strings.HasPrefix(resp.Header.Get("Content-Type"), "image/png") {
			t.Fatalf("preview.png?theme=%s = %d ct=%q", theme, resp.StatusCode, resp.Header.Get("Content-Type"))
		}
		if len(raw) < 100 || !bytes.HasPrefix([]byte(raw), []byte{0x89, 0x50, 0x4e, 0x47}) {
			t.Fatalf("preview.png?theme=%s returned invalid PNG (%d bytes)", theme, len(raw))
		}
		seen[theme] = raw
	}
	for i := range allThemes {
		for j := i + 1; j < len(allThemes); j++ {
			if seen[allThemes[i]] == seen[allThemes[j]] {
				t.Fatalf("expected distinct PNG previews for %s and %s", allThemes[i], allThemes[j])
			}
		}
	}
	if seen["invalid-theme"] != seen["desk-split"] {
		t.Fatal("expected invalid theme param to fall back to current desk-split theme")
	}
	if after, _ := e.st.Setting(ctx, "board_theme"); after != "desk-split" {
		t.Fatalf("preview mutated board_theme to %q", after)
	}
}

func TestSearchFilterByTag(t *testing.T) {
	e := newTestEnv(t)
	e.login(e.password())
	ctx := context.Background()

	tagA, err := e.st.SaveTag(ctx, "", "重要项目", "#e2532f")
	if err != nil {
		t.Fatal(err)
	}
	tagB, err := e.st.SaveTag(ctx, "", "日常", "#2d6ce0")
	if err != nil {
		t.Fatal(err)
	}

	if _, err := e.srv.Service().CreateItem(ctx, ItemInput{
		Title: "写年度总结", Date: "2026-12-30", Tags: []string{tagA.ID},
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := e.srv.Service().CreateItem(ctx, ItemInput{
		Title: "买牛奶", Date: "2026-12-30", Tags: []string{tagB.ID},
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := e.srv.Service().CreateItem(ctx, ItemInput{
		Title: "无标签事项", Date: "2026-12-30",
	}); err != nil {
		t.Fatal(err)
	}

	var res struct {
		Groups []struct {
			Items []store.Item `json:"items"`
		} `json:"groups"`
	}
	e.apiJSON("GET", "/api/v2/search?tag="+tagA.ID, nil, &res)
	var titles []string
	for _, g := range res.Groups {
		for _, it := range g.Items {
			titles = append(titles, it.Title)
		}
	}
	if len(titles) != 1 || titles[0] != "写年度总结" {
		t.Fatalf("GET /api/v2/search?tag=%s returned %v, want [写年度总结]", tagA.ID, titles)
	}

	// Combine tag + q.
	e.apiJSON("GET", "/api/v2/search?tag="+tagA.ID+"&q=不存在", nil, &res)
	count := 0
	for _, g := range res.Groups {
		count += len(g.Items)
	}
	if count != 0 {
		t.Fatalf("expected 0 items for tag+nonmatching q, got %d", count)
	}
}

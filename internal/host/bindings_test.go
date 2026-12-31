package host

import (
	"context"
	"io"
	"log"
	"net"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"today/internal/release"
	"today/internal/server"
	"today/internal/store"
)

// newPanelEnv builds the real server (and its temp database) under a Host, so
// the bindings are exercised through the same code the app runs. Nothing here
// touches the tray, the keychain or the network.
func newPanelEnv(t *testing.T) (*Host, *Panel, *store.Store) {
	t.Helper()
	dir := t.TempDir()
	st, err := store.Open(filepath.Join(dir, "today.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })
	srv, err := server.New(st, server.Config{
		Addr: "127.0.0.1:0", DataDir: dir, Dev: true,
		Logger: log.New(io.Discard, "", 0),
		Paths: server.Paths{
			Root: dir, DB: filepath.Join(dir, "today.db"),
			Backups: filepath.Join(dir, "backups"), Firmware: filepath.Join(dir, "firmware"),
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	loc, err := time.LoadLocation("Asia/Shanghai")
	if err != nil {
		t.Fatal(err)
	}
	if err := st.PutSettings(context.Background(), map[string]string{"timezone": "Asia/Shanghai"}); err != nil {
		t.Fatal(err)
	}
	pin := time.Date(2026, 11, 19, 10, 0, 0, 0, loc)
	st.SetNow(func() time.Time { return pin })
	h := New(srv, true, log.New(io.Discard, "", 0))
	return h, NewPanel(h), st
}

func TestPanelCheckUpdateReportsProgressAndResult(t *testing.T) {
	h, panel, st := newPanelEnv(t)
	respond := make(chan struct{})
	feed := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		<-respond
		_, _ = io.WriteString(w, `{"tag_name":"v0.0.0","html_url":"https://example.com/release"}`)
	}))
	t.Cleanup(feed.Close)
	h.settings = map[string]string{"update_feed": feed.URL}
	ctx := context.Background()
	if err := panel.CheckUpdate(ctx); err != nil {
		t.Fatal(err)
	}
	view, err := panel.SettingsData(ctx)
	if err != nil || !view.Update.Updating || view.Update.Status != "正在检查更新" {
		close(respond)
		t.Fatalf("check progress = %+v, error %v", view.Update, err)
	}
	close(respond)
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		view, err = panel.SettingsData(ctx)
		if err != nil {
			t.Fatal(err)
		}
		if !view.Update.Updating {
			if view.Update.Status != "已是最新版本" {
				t.Fatalf("completed check = %+v", view.Update)
			}
			if view.Update.LastCheck == "" {
				t.Fatalf("last check time missing: %+v", view.Update)
			}
			saved, err := st.Settings(ctx)
			if err != nil {
				t.Fatal(err)
			}
			if saved["update_last_check"] == "" || saved["update_last_result"] != "已是最新版本" {
				t.Fatalf("check outcome not persisted: %q / %q", saved["update_last_check"], saved["update_last_result"])
			}
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("update check did not finish")
}

func TestPanelDownloadUsesCheckedRelease(t *testing.T) {
	h, panel, _ := newPanelEnv(t)
	h.updater.State = release.StateAvailable
	h.updater.Version = "v99.0.0"
	panel.DownloadUpdate()
	if h.updater.State != release.StateFailed || h.updater.Err != "没有可下载的版本" {
		t.Fatalf("download did not validate the checked asset: %+v", h.updater)
	}
}

func TestPanelTodayShape(t *testing.T) {
	_, p, st := newPanelEnv(t)
	ctx := context.Background()
	if _, err := st.CreateItem(ctx, store.Item{Title: "写周报", AllDay: true, DateLocal: "2026-11-19"}, time.UTC); err != nil {
		t.Fatal(err)
	}
	if _, err := st.CreateItem(ctx, store.Item{Title: "站会", DateLocal: "2026-11-19", StartsAt: new(time.Date(2026, 11, 19, 10, 30, 0, 0, time.UTC))}, time.UTC); err != nil {
		t.Fatal(err)
	}
	view, err := p.Today(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if view.Date != "11月19日" || view.Weekday != "周四" {
		t.Fatalf("day = %q %q, want 11月19日 周四", view.Date, view.Weekday)
	}
	if !strings.HasPrefix(view.Lunar, "农历") {
		t.Fatalf("lunar = %q, want 农历…", view.Lunar)
	}
	if view.Total != 2 || view.Done != 0 {
		t.Fatalf("progress = %d/%d, want 0/2", view.Done, view.Total)
	}
	if len(view.Items) != 2 {
		t.Fatalf("items = %d, want 2", len(view.Items))
	}
	// The timed row carries its clock; the all-day one must not pretend to.
	times := map[string]string{}
	for _, it := range view.Items {
		times[it.Title] = it.Time
	}
	if times["站会"] != "10:30" {
		t.Fatalf("站会 time = %q, want 10:30", times["站会"])
	}
	if times["写周报"] != "" {
		t.Fatalf("all-day time = %q, want empty", times["写周报"])
	}
}

func TestTrayProgressUsesDoneOverTotalWithEvenSpacing(t *testing.T) {
	h, _, st := newPanelEnv(t)
	ctx := context.Background()
	h.settings = map[string]string{"tray_mode": "progress"}
	for _, status := range []string{store.StatusDone, store.StatusOpen} {
		if _, err := st.CreateItem(ctx, store.Item{Title: "事项", AllDay: true, Status: status}, time.UTC); err != nil {
			t.Fatal(err)
		}
	}
	if got := h.title(); got != "1/2" {
		t.Fatalf("tray progress = %q, want 1/2", got)
	}
}

func TestPanelSetDoneAndAdd(t *testing.T) {
	_, p, _ := newPanelEnv(t)
	ctx := context.Background()
	it, err := p.Add(ctx, "明天 10:30 站会")
	if err != nil {
		t.Fatal(err)
	}
	if it.Title != "站会" || it.Time != "10:30" {
		t.Fatalf("add = %+v, want 站会 at 10:30 tomorrow", it)
	}
	if err := p.SetDone(ctx, it.ID, true); err != nil {
		t.Fatal(err)
	}
	view, err := p.Today(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if view.Total != 0 {
		t.Fatalf("today has %d rows, want 0: the item was added for tomorrow", view.Total)
	}
	if err := p.SetDone(ctx, "", true); err == nil {
		t.Fatal("empty id must be refused")
	}
	if err := p.SetDone(ctx, "nope", true); err == nil {
		t.Fatal("unknown id must be refused")
	}
}

func TestPanelParseTags(t *testing.T) {
	_, p, _ := newPanelEnv(t)
	tags, err := p.Parse(context.Background(), "明天 10:30 站会")
	if err != nil {
		t.Fatal(err)
	}
	if len(tags) != 2 || tags[0] != "11月20日" || tags[1] != "10:30" {
		t.Fatalf("tags = %v, want [11月20日 10:30]", tags)
	}
	tags, err = p.Parse(context.Background(), "每天 背单词")
	if err != nil {
		t.Fatal(err)
	}
	if len(tags) != 1 || tags[0] != "重复" {
		t.Fatalf("tags = %v, want [重复]", tags)
	}
}

func TestPanelSettingsRejectUnknownKey(t *testing.T) {
	_, p, _ := newPanelEnv(t)
	ctx := context.Background()
	if err := p.UpdateSettings(ctx, map[string]string{"nope": "1"}); err == nil {
		t.Fatal("unknown key must be refused")
	}
	if err := p.UpdateSettings(ctx, map[string]string{"night_off": "true"}); err != nil {
		t.Fatal(err)
	}
	st, err := p.Settings(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if st["night_off"] != "true" {
		t.Fatalf("night_off = %q, want true", st["night_off"])
	}
}

func TestPanelPreviewSoundMarksTheBoard(t *testing.T) {
	h, p, st := newPanelEnv(t)
	ctx := context.Background()
	if _, err := st.CreateDevice(ctx, "dev1", "书桌", ""); err != nil {
		t.Fatal(err)
	}
	if err := p.PreviewSound(ctx, "dev1"); err != nil {
		t.Fatal(err)
	}
	if !previewPending(t, h.srv, "dev1") {
		t.Fatal("preview flag was not set for dev1")
	}
	if err := p.PreviewSound(ctx, ""); err == nil {
		t.Fatal("empty device id must be refused")
	}
}

// previewPending asks the server whether the one-shot flag is queued. The
// server keeps the check unexported; the frame request consumes it, so the test
// reads it from the same package's test hook instead of racing a frame.
func previewPending(t *testing.T, srv *server.Server, id string) bool {
	t.Helper()
	return srv.PreviewPendingForTest(id)
}

func TestPanelVersion(t *testing.T) {
	_, p, _ := newPanelEnv(t)
	old := Version
	Version = "9.9.9"
	t.Cleanup(func() { Version = old })
	cfg := p.Version()
	if cfg.Version != "9.9.9" || !cfg.Dev {
		t.Fatalf("version = %+v, want 9.9.9 dev", cfg)
	}
}

// The settings window moves the server to another port when the default one
// collides with another service; the field must report the live port and an
// invalid value must leave the listener where it was.
func TestPanelChangesListenPort(t *testing.T) {
	_, panel, _ := newPanelEnv(t)
	ctx := context.Background()
	t.Cleanup(func() {
		sctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		_ = panel.h.srv.Shutdown(sctx)
	})

	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	port := strconv.Itoa(ln.Addr().(*net.TCPAddr).Port)
	if err := ln.Close(); err != nil {
		t.Fatal(err)
	}

	view, err := panel.SettingsData(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if view.ListenPort == port {
		t.Skipf("kernel handed back the current port %s", port)
	}
	if err := panel.SetListenPort(ctx, port); err != nil {
		t.Fatalf("SetListenPort(%q): %v", port, err)
	}
	view, err = panel.SettingsData(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if view.ListenPort != port || view.ListenNote != "" {
		t.Fatalf("after change: port=%q note=%q, want %q and no note", view.ListenPort, view.ListenNote, port)
	}
	resp, err := (&http.Client{Timeout: 2 * time.Second}).Get("http://127.0.0.1:" + port + "/healthz")
	if err != nil {
		t.Fatalf("new port unreachable: %v", err)
	}
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("healthz on new port: %d", resp.StatusCode)
	}

	if err := panel.SetListenPort(ctx, "99999"); err == nil {
		t.Fatal("invalid port was accepted")
	}
	if got := panel.h.srv.Port(); got != port {
		t.Fatalf("failed change moved listener to %q, want %q", got, port)
	}
}

func TestPanelPrefsAndSetSettingUIStyle(t *testing.T) {
	_, panel, _ := newPanelEnv(t)
	ctx := context.Background()

	prefs, err := panel.Prefs(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if prefs.UIStyle != "slate" {
		t.Fatalf("default Prefs.UIStyle = %q, want slate", prefs.UIStyle)
	}
	if err := panel.SetSetting(ctx, "ui_style", "graphite"); err != nil {
		t.Fatalf("SetSetting(ui_style, graphite): %v", err)
	}
	prefs, err = panel.Prefs(ctx)
	if err != nil || prefs.UIStyle != "graphite" {
		t.Fatalf("Prefs after update = %+v, err=%v", prefs, err)
	}
	// Legacy values normalize cleanly without error.
	if err := panel.SetSetting(ctx, "ui_style", "obsidian"); err != nil {
		t.Fatalf("SetSetting(ui_style, obsidian): %v", err)
	}
	prefs, err = panel.Prefs(ctx)
	if err != nil || prefs.UIStyle != "graphite" {
		t.Fatalf("Prefs after legacy obsidian = %+v, err=%v", prefs, err)
	}
	if err := panel.SetSetting(ctx, "ui_style", "plonk"); err != nil {
		t.Fatalf("SetSetting(ui_style, plonk): %v", err)
	}
	prefs, err = panel.Prefs(ctx)
	if err != nil || prefs.UIStyle != "slate" {
		t.Fatalf("Prefs after legacy plonk = %+v, err=%v", prefs, err)
	}
	if err := panel.SetSetting(ctx, "ui_style", "badstyle"); err == nil {
		t.Fatal("expected invalid ui_style to be rejected")
	}
	if prefs.UIStyleLight != "slate" || prefs.UIStyleDark != "graphite" {
		t.Fatalf("default paired Prefs = %q / %q", prefs.UIStyleLight, prefs.UIStyleDark)
	}
	if err := panel.SetSetting(ctx, "ui_style_light", "graphite"); err == nil {
		t.Fatal("expected graphite rejected for ui_style_light")
	}
	if err := panel.SetSetting(ctx, "ui_style_light", "obsidian"); err == nil {
		t.Fatal("expected obsidian rejected for ui_style_light")
	}
	if err := panel.SetSetting(ctx, "ui_style_light", "paper"); err != nil {
		t.Fatalf("SetSetting(ui_style_light, paper): %v", err)
	}
	if err := panel.SetSetting(ctx, "ui_style_dark", "plonk"); err != nil {
		t.Fatalf("SetSetting(ui_style_dark, plonk): %v", err)
	}
	prefs, err = panel.Prefs(ctx)
	if err != nil || prefs.UIStyleLight != "slate" || prefs.UIStyleDark != "slate" {
		t.Fatalf("Prefs after paired update = %+v, err=%v", prefs, err)
	}
}

func TestPanelInstallAndRestartAndMenuLabel(t *testing.T) {
	h, panel, _ := newPanelEnv(t)
	ctx := context.Background()

	// Not ready -> concise Chinese error.
	if err := panel.InstallAndRestart(ctx); err == nil || !strings.Contains(err.Error(), "就绪") {
		t.Fatalf("InstallAndRestart when idle = %v", err)
	}

	// When ready -> menu label is the install-and-restart action with no ellipsis.
	h.mu.Lock()
	h.updater.State = release.StateReady
	h.updater.Version = "v1.2.3"
	h.mu.Unlock()
	item := h.updateMenuItem()
	if item.Label != "立即安装并重启" {
		t.Fatalf("ready menu label = %q, want 立即安装并重启", item.Label)
	}
}

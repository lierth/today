package host

import (
	"context"
	"net/url"
	"strings"
	"time"

	"github.com/egoist/mygo"
)

func normalizeWebPath(path string) string {
	p := strings.TrimSpace(path)
	if p == "" || strings.HasPrefix(p, "//") || strings.Contains(p, "\\") {
		return "/"
	}
	for _, r := range p {
		if r < 0x20 || r == 0x7f {
			return "/"
		}
	}
	if !strings.HasPrefix(p, "/") {
		p = "/" + p
	}
	return p
}

const ensureMacTitlebarDragScript = `(function(){if(document.querySelector('.mac-titlebar-drag,#__today_mac_drag_fallback'))return;var root=document.body||document.documentElement;if(!root)return;var el=document.createElement('div');el.id='__today_mac_drag_fallback';el.setAttribute('aria-hidden','true');el.style.cssText='position:fixed;top:0;left:76px;right:0;height:max(38px,var(--mygo-titlebar-height,38px));--app-region:drag;-webkit-app-region:drag;z-index:2147483647;pointer-events:auto;';root.appendChild(el);})();`

func isAuthStuckURL(rawURL string) bool {
	u, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil {
		return false
	}
	switch u.Path {
	case "/local", "/auth/handoff", "/login":
		return true
	}
	return false
}

func sameOrigin(rawURL, baseOrigin string) bool {
	u, err := url.Parse(rawURL)
	if err != nil || u.Scheme == "" || u.Host == "" {
		return false
	}
	b, err := url.Parse(baseOrigin)
	if err != nil || b.Scheme == "" || b.Host == "" {
		return false
	}
	return strings.EqualFold(u.Scheme, b.Scheme) && strings.EqualFold(u.Host, b.Host)
}

func (h *Host) resolveWebTargetURL(path string) (targetURL, baseOrigin string) {
	path = normalizeWebPath(path)
	baseOrigin = strings.TrimRight(h.baseURL(), "/")
	if baseOrigin == "" {
		return path, ""
	}
	if h.isRemote() {
		if h.remote == nil {
			return baseOrigin + path, baseOrigin
		}
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		handoffURL, err := h.remote.CreateHandoff(ctx, path)
		if err != nil {
			if h.log != nil {
				h.log.Printf("host: remote handoff failed: %v", err)
			}
			return baseOrigin + path, baseOrigin
		}
		return baseOrigin + handoffURL, baseOrigin
	}
	if h.srv == nil {
		return baseOrigin + path, baseOrigin
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	link, err := h.srv.LocalLoginToken(ctx, path, time.Now())
	if err != nil {
		if h.log != nil {
			h.log.Printf("host: local link failed: %v", err)
		}
		return baseOrigin + path, baseOrigin
	}
	return baseOrigin + link, baseOrigin
}

func (h *Host) closeWebWindow() {
	if h == nil {
		return
	}
	h.mu.Lock()
	win := h.webWindow
	h.webWindow = nil
	h.webWindowOrigin = ""
	h.mu.Unlock()
	if win != nil {
		win.Close()
	}
}

func (h *Host) openWebWindow(path string) {
	if h == nil {
		return
	}
	path = normalizeWebPath(path)
	h.mu.Lock()
	hook := h.openWebHook
	h.mu.Unlock()
	if hook != nil {
		hook(path)
		return
	}
	h.hidePanel()
	h.syncNativeTheme(h.setting("theme"), h.setting("ui_style"))

	baseOrigin := strings.TrimRight(h.baseURL(), "/")
	h.mu.Lock()
	existing := h.webWindow
	existingOrigin := h.webWindowOrigin
	h.mu.Unlock()

	if existing != nil && existingOrigin == baseOrigin {
		existing.Show()
		existing.Focus()
		loadURL := baseOrigin + path
		if isAuthStuckURL(existing.Page().URL()) {
			loadURL, _ = h.resolveWebTargetURL(path)
		}
		_ = existing.Page().LoadURL(loadURL)
		return
	}
	if existing != nil {
		h.closeWebWindow()
	}

	targetURL, baseOrigin := h.resolveWebTargetURL(path)
	win := mygo.NewWindow(mygo.WindowOptions{
		Title:           "Today",
		URL:             targetURL,
		Width:           1200,
		Height:          780,
		MinWidth:             900,
		MinHeight:            620,
		TitleBarStyle:        mygo.TitleBarHiddenInset,
		TrafficLightPosition: &mygo.Point{X: 11, Y: 13},
		BackgroundColor:      "light-dark(#e7e9ee, #101217)",
		AutoHideMenuBar:      true,
		StateKey:             "workspace",
	})
	page := win.Page()
	page.SetWindowOpenHandler(func(req mygo.WindowOpenRequest) *mygo.WindowOptions {
		u, err := url.Parse(req.URL)
		if err == nil && (strings.EqualFold(u.Scheme, "http") || strings.EqualFold(u.Scheme, "https")) {
			if sameOrigin(req.URL, baseOrigin) {
				_ = page.LoadURL(req.URL)
			} else {
				_ = mygo.Shell.OpenExternal(req.URL)
			}
		}
		return nil
	})
	page.OnDOMReady(func() {
		_, _ = page.Eval(ensureMacTitlebarDragScript)
		if sameOrigin(page.URL(), baseOrigin) {
			h.injectMacNotifyBridge(win)
		}
	})
	page.OnDidFinishLoad(func() {
		_, _ = page.Eval(ensureMacTitlebarDragScript)
		if sameOrigin(page.URL(), baseOrigin) {
			h.injectMacNotifyBridge(win)
		}
	})
	page.OnWillNavigate(func(e *mygo.NavigateEvent) {
		if !strings.HasPrefix(e.URL, macNotifySchemePrefix) {
			return
		}
		if !sameOrigin(page.URL(), baseOrigin) {
			e.PreventDefault()
			return
		}
		e.PreventDefault()
		go func(raw string) {
			h.handleMacNotifyAction(raw)
			if strings.HasPrefix(raw, macNotifySchemePrefix+"test") || strings.HasPrefix(raw, macNotifySchemePrefix+"set") {
				h.injectMacNotifyBridge(win)
			}
		}(e.URL)
	})
	win.OnClosed(func() {
		h.mu.Lock()
		if h.webWindow == win {
			h.webWindow = nil
			h.webWindowOrigin = ""
		}
		h.mu.Unlock()
	})
	h.mu.Lock()
	h.webWindow = win
	h.webWindowOrigin = baseOrigin
	h.mu.Unlock()
	win.Focus()
}

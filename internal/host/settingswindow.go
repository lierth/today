package host

import (
	"strings"
	"time"

	"github.com/egoist/mygo"
)

const nativeThemeDelay = 1150 * time.Millisecond

// nativeThemeSource maps Today's appearance mode + style to the macOS native
// NSApplication appearance so window chrome and traffic lights match the page
// polarity (preventing dark-mode specular rims from eating into light pages on
// macOS 26+ Liquid Glass).
func nativeThemeSource(themeMode, uiStyle string) mygo.ThemeSource {
	switch strings.ToLower(strings.TrimSpace(themeMode)) {
	case "", "system":
		return mygo.ThemeSystem
	case "dark":
		return mygo.ThemeDark
	case "light":
		return mygo.ThemeLight
	case "fixed":
		switch strings.ToLower(strings.TrimSpace(uiStyle)) {
		case "obsidian", "graphite":
			return mygo.ThemeDark
		default:
			return mygo.ThemeLight
		}
	default:
		return mygo.ThemeSystem
	}
}

func (h *Host) applyThemeNow(themeMode, uiStyle string) {
	h.mu.Lock()
	ready := h.appReady
	hook := h.applyNativeTheme
	h.mu.Unlock()
	if hook != nil {
		hook(themeMode, uiStyle)
		return
	}
	if !ready {
		return
	}
	want := nativeThemeSource(themeMode, uiStyle)
	if mygo.Theme.Source() != want {
		mygo.Theme.SetSource(want)
	}
}

func (h *Host) syncNativeTheme(themeMode, uiStyle string) {
	if h == nil {
		return
	}
	h.mu.Lock()
	if h.nativeThemeTimer != nil {
		h.nativeThemeTimer.Stop()
		h.nativeThemeTimer = nil
	}
	h.mu.Unlock()
	h.applyThemeNow(themeMode, uiStyle)
}

// syncNativeThemeIfIdle applies immediately unless a delayed transition is
// pending, so background refreshes triggered by kick() never interrupt the
// frontend ripple animation.
func (h *Host) syncNativeThemeIfIdle(themeMode, uiStyle string) {
	if h == nil {
		return
	}
	h.mu.Lock()
	pending := h.nativeThemeTimer != nil
	h.mu.Unlock()
	if pending {
		return
	}
	h.applyThemeNow(themeMode, uiStyle)
}

// scheduleNativeTheme applies system themes immediately (so macOS reports the
// real prefers-color-scheme right away) and defers explicit light/dark flips
// until the frontend ripple finishes to avoid mid-animation redraw flicker.
func (h *Host) scheduleNativeTheme(themeMode, uiStyle string, delay time.Duration) {
	if h == nil {
		return
	}
	mode := strings.ToLower(strings.TrimSpace(themeMode))
	if delay <= 0 || mode == "" || mode == "system" {
		h.syncNativeTheme(themeMode, uiStyle)
		return
	}
	h.mu.Lock()
	if h.nativeThemeTimer != nil {
		h.nativeThemeTimer.Stop()
		h.nativeThemeTimer = nil
	}
	var timer *time.Timer
	timer = time.AfterFunc(delay, func() {
		h.mu.Lock()
		if h.nativeThemeTimer != timer {
			h.mu.Unlock()
			return
		}
		h.nativeThemeTimer = nil
		h.mu.Unlock()
		h.applyThemeNow(themeMode, uiStyle)
	})
	h.nativeThemeTimer = timer
	h.mu.Unlock()
}

// The settings window is a real window, not a page in the browser: it writes
// through the same bindings the panel uses, so a change lands in the tray and
// on the boards without a session cookie or a reload.
//
// It is frameless with the traffic lights kept (TitleBarHiddenInset): the
// window draws its own header where a toolbar would be, and the page avoids the
// lights with the --mygo-titlebar-* variables mygo sets. A standard title bar
// would put a grey strip above the paper background and break the one-surface
// look.
func (h *Host) openSettings(tab string) {
	h.syncNativeTheme(h.setting("theme"), h.setting("ui_style"))
	url := "/settings"
	if tab != "" {
		url += "?tab=" + tab
	}
	if h.settingsWindow != nil {
		// Already open: mygo cannot navigate an existing window, so replace it.
		// The window is stateless — the tab is in the URL and the data comes
		// from bindings — so reopening loses nothing.
		h.settingsWindow.Close()
		h.settingsWindow = nil
	}
	win := mygo.NewWindow(mygo.WindowOptions{
		Title:           "Today 设置",
		URL:             url,
		Width:           880,
		Height:          640,
		MinWidth:        780,
		MinHeight:       540,
		TitleBarStyle:   mygo.TitleBarHiddenInset,
		BackgroundColor: "light-dark(#e7e9ee, #101217)",
		AutoHideMenuBar: true,
		StateKey:        "settings",
		Hidden:          true,
	})
	// The callback fires after a slow close; only clear the field when it
	// still points at this window, or a fast reopen would be forgotten.
	win.OnClosed(func() {
		if h.settingsWindow == win {
			h.settingsWindow = nil
		}
	})
	h.settingsWindow = win
}

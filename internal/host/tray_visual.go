package host

import (
	"bytes"
	"context"
	"fmt"
	"image"
	"image/color"
	"image/draw"
	"image/png"
	"math"
	"strings"
	"sync"
	"time"

	"today/internal/i18n"
	"today/internal/server"
	"today/internal/store"
)

const (
	trayBrandSize  = 36
	trayGapWidth   = 6
	trayCompWidth  = 72 // 36pt @2x
	trayCompHeight = 36 // 18pt @2x

	trayMiniRingCX    = 57.0
	trayMiniRingCY    = 18.0
	trayMiniRingR     = 10.2
	trayMiniRingHalfW = 1.4 // 2.8px stroke @2x (1.4pt)
	trayMiniCheckHalf = 1.2 // 2.4px stroke @2x

	trayInProgressWindow = 15 * time.Minute
)

type progressIconKey struct {
	done  int
	total int
	alert bool
}

var progressIconCache sync.Map // progressIconKey -> []byte (PNG)

func clamp01(v float64) float64 {
	if v < 0 {
		return 0
	}
	if v > 1 {
		return 1
	}
	return v
}

func distToSegment(px, py, ax, ay, bx, by float64) float64 {
	vx, vy := bx-ax, by-ay
	wx, wy := px-ax, py-ay
	vv := vx*vx + vy*vy
	if vv == 0 {
		return math.Hypot(px-ax, py-ay)
	}
	t := clamp01((wx*vx + wy*vy) / vv)
	return math.Hypot(px-(ax+t*vx), py-(ay+t*vy))
}

func overAlpha(dst, src float64) float64 {
	return src + dst*(1-src)
}

func distToArc(dx, dy, r, startAngle, sweep float64) float64 {
	if sweep >= 2*math.Pi-1e-6 {
		return math.Abs(math.Hypot(dx, dy) - r)
	}
	ang := math.Atan2(dy, dx)
	rel := math.Mod(ang-startAngle, 2*math.Pi)
	if rel < 0 {
		rel += 2 * math.Pi
	}
	if rel <= sweep {
		return math.Abs(math.Hypot(dx, dy) - r)
	}
	sx, sy := r*math.Cos(startAngle), r*math.Sin(startAngle)
	ex, ey := r*math.Cos(startAngle+sweep), r*math.Sin(startAngle+sweep)
	return math.Min(math.Hypot(dx-sx, dy-sy), math.Hypot(dx-ex, dy-ey))
}

func decodeBrandIcon(baseIcon []byte, alert bool) image.Image {
	candidates := [][]byte{baseIcon}
	if alert {
		candidates = append(candidates, trayAlert2xPNG)
	} else {
		candidates = append(candidates, tray2xPNG)
	}
	for _, raw := range candidates {
		if len(raw) == 0 {
			continue
		}
		if img, err := png.Decode(bytes.NewReader(raw)); err == nil {
			return img
		}
	}
	return nil
}

func renderBrandProgressTrayImage(baseIcon []byte, done, total int, alert bool) *image.NRGBA {
	if done < 0 {
		done = 0
	}
	if total > 0 && done > total {
		done = total
	}
	allDone := total > 0 && done >= total
	sweep := 0.0
	if total > 0 && done > 0 && done < total {
		sweep = 2 * math.Pi * float64(done) / float64(total)
	}
	const startAngle = -math.Pi / 2

	dst := image.NewNRGBA(image.Rect(0, 0, trayCompWidth, trayCompHeight))

	// Left half (x=0..36): Today Horizon Day brand icon (already includes alert dot when alert=true).
	if brand := decodeBrandIcon(baseIcon, alert); brand != nil {
		b := brand.Bounds()
		if b.Dx() == trayBrandSize && b.Dy() == trayBrandSize {
			draw.Draw(dst, image.Rect(0, 0, trayBrandSize, trayCompHeight), brand, b.Min, draw.Src)
			// Enforce pure black RGB=0,0,0 monochrome template.
			for y := 0; y < trayCompHeight; y++ {
				for x := 0; x < trayBrandSize; x++ {
					a := dst.NRGBAAt(x, y).A
					if a > 0 {
						dst.SetNRGBA(x, y, color.NRGBA{R: 0, G: 0, B: 0, A: a})
					}
				}
			}
		} else {
			// Nearest/bilinear fallback if a non-36x36 image is supplied.
			for y := 0; y < trayCompHeight; y++ {
				sy := b.Min.Y + y*b.Dy()/trayCompHeight
				for x := 0; x < trayBrandSize; x++ {
					sx := b.Min.X + x*b.Dx()/trayBrandSize
					_, _, _, a := brand.At(sx, sy).RGBA()
					if a > 0 {
						dst.SetNRGBA(x, y, color.NRGBA{R: 0, G: 0, B: 0, A: uint8(a >> 8)})
					}
				}
			}
		}
	}

	// Right half (cx=57, cy=18): 30x30px mini SDF progress/checkmark ring (no duplicate alert dot).
	for y := 0; y < trayCompHeight; y++ {
		py := float64(y) + 0.5
		dy := py - trayMiniRingCY
		for x := trayBrandSize + trayGapWidth; x < trayCompWidth; x++ {
			px := float64(x) + 0.5
			dx := px - trayMiniRingCX

			dRing := math.Abs(math.Hypot(dx, dy)-trayMiniRingR) - trayMiniRingHalfW
			ringCov := clamp01(0.5 - dRing)

			alpha := 0.0
			if allDone {
				alpha = overAlpha(alpha, ringCov*(235.0/255.0))
				d1 := distToSegment(px, py, 52.3, 18.2, 55.5, 21.4)
				d2 := distToSegment(px, py, 55.5, 21.4, 62.0, 14.7)
				dCheck := math.Min(d1, d2) - trayMiniCheckHalf
				alpha = overAlpha(alpha, clamp01(0.5-dCheck))
			} else {
				alpha = overAlpha(alpha, ringCov*(82.0/255.0))
				if sweep > 0 {
					dArc := distToArc(dx, dy, trayMiniRingR, startAngle, sweep) - trayMiniRingHalfW
					alpha = overAlpha(alpha, clamp01(0.5-dArc))
				}
			}

			if alpha <= 0 {
				continue
			}
			dst.SetNRGBA(x, y, color.NRGBA{R: 0, G: 0, B: 0, A: uint8(math.Round(alpha * 255))})
		}
	}
	return dst
}

// renderBrandProgressTrayIcon renders a cached composite Retina @2x (72x36)
// monochrome template PNG: Horizon Day brand icon on the left + 6px gap +
// mini SDF progress/checkmark ring on the right.
func renderBrandProgressTrayIcon(baseIcon []byte, done, total int, alert bool) []byte {
	if done < 0 {
		done = 0
	}
	if total > 0 && done > total {
		done = total
	}
	key := progressIconKey{done: done, total: total, alert: alert}
	if v, ok := progressIconCache.Load(key); ok {
		return v.([]byte)
	}
	img := renderBrandProgressTrayImage(baseIcon, done, total, alert)
	var buf bytes.Buffer
	_ = png.Encode(&buf, img)
	out := buf.Bytes()
	actual, _ := progressIconCache.LoadOrStore(key, out)
	return actual.([]byte)
}

// truncateTrayLabel trims s to fit within maxUnits visual width units
// (each unit equals 2 ASCII columns or 1 CJK character), adding "…" if cut.
func truncateTrayLabel(s string, maxUnits int) string {
	s = strings.TrimSpace(s)
	if maxUnits <= 0 || s == "" {
		return ""
	}
	budget := maxUnits * 2
	width := 0
	for _, r := range s {
		if r <= 0x7f {
			width++
		} else {
			width += 2
		}
	}
	if width <= budget {
		return s
	}
	limit := budget - 2 // reserve visual width for "…"
	if limit < 0 {
		return "…"
	}
	var b strings.Builder
	used := 0
	for _, r := range s {
		w := 2
		if r <= 0x7f {
			w = 1
		}
		if used+w > limit {
			break
		}
		b.WriteRune(r)
		used += w
	}
	return strings.TrimSpace(b.String()) + "…"
}

// formatNextTrayLabel picks the best concise menu-bar label for "next" mode:
//  1. Most recent open timed item started in [now-15m, now] ("▸ Title")
//  2. Earliest upcoming open timed item with starts_at > now ("HH:MM · Title")
//  3. First open all-day/untimed item ("Title")
//  4. All done (localized "all clear" label)
//  5. Empty day ("")
func formatNextTrayLabel(items []server.HostItem, now time.Time, lang ...string) (label string, done, total int) {
	l := i18n.LangZH
	if len(lang) > 0 && lang[0] == i18n.LangEN {
		l = i18n.LangEN
	}
	var (
		inProg   *server.HostItem
		upcoming *server.HostItem
		fallback *server.HostItem
	)
	for i := range items {
		it := &items[i]
		total++
		if it.Done {
			done++
			continue
		}
		if fallback == nil {
			fallback = it
		}
		if it.AllDay || it.At == nil {
			continue
		}
		at := *it.At
		if !at.After(now) && now.Sub(at) <= trayInProgressWindow {
			if inProg == nil || at.After(*inProg.At) {
				inProg = it
			}
			continue
		}
		if at.After(now) {
			if upcoming == nil || at.Before(*upcoming.At) {
				upcoming = it
			}
		}
	}
	switch {
	case inProg != nil:
		return "▸ " + truncateTrayLabel(inProg.Title, 10), done, total
	case upcoming != nil:
		return upcoming.At.In(now.Location()).Format("15:04") + " · " + truncateTrayLabel(upcoming.Title, 9), done, total
	case fallback != nil:
		return truncateTrayLabel(fallback.Title, 10), done, total
	case total > 0 && done == total:
		return i18n.Pick(l, "已清零", "All clear"), done, total
	default:
		return "", done, total
	}
}

func (h *Host) hasAlert() bool {
	if h.dev {
		return false
	}
	h.mu.Lock()
	localNet := h.localNet
	h.mu.Unlock()
	if h.isRemote() {
		if ok, errMsg := h.remote.status(); !ok && errMsg != "" {
			return true
		}
	} else {
		if LocalNetworkNeedsAttention(localNet) {
			return true
		}
	}
	return h.staleDevices()
}

func (h *Host) baseTrayIcon(alert bool) []byte {
	if alert {
		return h.iconError
	}
	return h.iconNormal
}

// trayVisual computes both menu-bar title and template icon in one pass.
// All 3 modes keep Today's Horizon Day brand icon visible on the left.
func (h *Host) trayVisual() (string, []byte) {
	mode := h.trayMode()
	alert := h.hasAlert()
	baseIcon := h.baseTrayIcon(alert)
	if mode == "icon" {
		return "", baseIcon
	}

	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	now := time.Now()

	if h.isRemote() {
		today, err := h.remote.Today(ctx)
		if err != nil {
			return "!", h.iconError
		}
		if mode == "next" {
			if hab, herr := h.remote.Habits(ctx); herr == nil && len(hab.ActiveTimers) > 0 {
				return "⏱ " + truncateTrayLabel(hab.ActiveTimers[0].HabitName, 9), baseIcon
			}
			items := make([]server.HostItem, 0, len(today.Items))
			for _, it := range today.Items {
				if it.Status == store.StatusCancelled {
					continue
				}
				items = append(items, server.HostItem{
					ID: it.ID, Title: it.Title, Done: it.Done(), At: it.StartsAt, AllDay: it.AllDay,
				})
			}
			label, done, total := formatNextTrayLabel(items, now, h.lang())
			if total > 0 && done == total {
				return label, renderBrandProgressTrayIcon(baseIcon, done, total, alert)
			}
			return label, baseIcon
		}
		if today.Total == 0 {
			return "", baseIcon
		}
		return fmt.Sprintf("%d/%d", today.Done, today.Total), renderBrandProgressTrayIcon(baseIcon, today.Done, today.Total, alert)
	}

	if mode == "next" {
		if timers, terr := h.srv.HostActiveHabitTimers(ctx); terr == nil && len(timers) > 0 {
			return "⏱ " + truncateTrayLabel(timers[0].HabitName, 9), baseIcon
		}
		items, err := h.srv.TodayItems(ctx)
		if err != nil {
			return "!", h.iconError
		}
		label, done, total := formatNextTrayLabel(items, now, h.lang())
		if total > 0 && done == total {
			return label, renderBrandProgressTrayIcon(baseIcon, done, total, alert)
		}
		return label, baseIcon
	}

	total, done, err := h.srv.TodaySummary(ctx)
	if err != nil {
		return "!", h.iconError
	}
	if total == 0 {
		return "", baseIcon
	}
	return fmt.Sprintf("%d/%d", done, total), renderBrandProgressTrayIcon(baseIcon, done, total, alert)
}

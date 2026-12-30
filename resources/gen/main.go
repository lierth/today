// Command gen emits Today's Horizon Day brand mark assets across
// SVG, PNG, ICO, macOS tray templates, iOS splash screens, and the shared
// TypeScript geometry module.
//
// Run `go run ./resources/gen` from the repository root.
package main

import (
	"bytes"
	"encoding/binary"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"math"
	"os"
	"path/filepath"
)

const (
	markViewBox  = 44.0
	brandViewBox = "0 0 44 44"
	brandPath    = "M8.5 20.75A13.5 13.5 0 0 1 35.5 20.75Z M7.5 24.25H36.5A2.5 2.5 0 0 1 36.5 29.25H7.5A2.5 2.5 0 0 1 7.5 24.25Z M13.5 32.25H30.5A2.25 2.25 0 0 1 30.5 36.75H13.5A2.25 2.25 0 0 1 13.5 32.25Z"

	// Mark spans x=5..39 (width 34), y=7.25..36.75 (height 29.5), optically centered at (22, 22).
	markSunCX     = 22.0
	markSunCY     = 20.75
	markSunRadius = 13.5
)

var (
	colInkLight  = color.NRGBA{0x14, 0x16, 0x1c, 0xff}
	colInkDark   = color.NRGBA{0xf2, 0xf4, 0xfa, 0xff}
	colSplashInk = color.NRGBA{0xec, 0xee, 0xf4, 0xff}
	colSplashBgL = color.NRGBA{0xe7, 0xe9, 0xee, 0xff}
	colSplashBgD = color.NRGBA{0x10, 0x12, 0x17, 0xff}

	colPaperTop    = color.NRGBA{0xff, 0xff, 0xff, 0xff}
	colPaperBottom = color.NRGBA{0xec, 0xee, 0xf2, 0xff}
	colPaperBorder = color.NRGBA{0xd0, 0xd5, 0xe0, 0xff}

	colOpaqueTop    = color.NRGBA{0xf7, 0xf8, 0xfa, 0xff}
	colOpaqueBottom = color.NRGBA{0xe7, 0xe9, 0xee, 0xff}

	colTrayBlack = color.NRGBA{0x00, 0x00, 0x00, 0xff}
)

type splashSpec struct {
	w, h     int
	markSize int
}

var splashSpecs = []splashSpec{
	// @2x screens: 52pt -> 104px
	{750, 1334, 104},
	{828, 1792, 104},
	{1488, 2266, 104},
	{1640, 2360, 104},
	{1668, 2388, 104},
	{1668, 2420, 104},
	{2048, 2732, 104},
	{2064, 2752, 104},
	// @3x screens: 52pt -> 156px
	{960, 2079, 156},
	{1125, 2436, 156},
	{1170, 2532, 156},
	{1179, 2556, 156},
	{1206, 2622, 156},
	{1242, 2688, 156},
	{1260, 2736, 156},
	{1284, 2778, 156},
	{1290, 2796, 156},
	{1320, 2868, 156},
}

func clamp(v, lo, hi float64) float64 {
	if v < lo {
		return lo
	}
	if v > hi {
		return hi
	}
	return v
}

func lerpU8(a, b uint8, t float64) uint8 {
	return uint8(math.Round(float64(a) + (float64(b)-float64(a))*t))
}

func lerpColor(a, b color.NRGBA, t float64) color.NRGBA {
	t = clamp(t, 0, 1)
	return color.NRGBA{
		R: lerpU8(a.R, b.R, t),
		G: lerpU8(a.G, b.G, t),
		B: lerpU8(a.B, b.B, t),
		A: lerpU8(a.A, b.A, t),
	}
}

func blendOver(dst, src color.NRGBA) color.NRGBA {
	sa := float64(src.A) / 255.0
	if sa <= 0 {
		return dst
	}
	da := float64(dst.A) / 255.0
	outA := sa + da*(1-sa)
	if outA <= 0 {
		return color.NRGBA{}
	}
	r := (float64(src.R)*sa + float64(dst.R)*da*(1-sa)) / outA
	g := (float64(src.G)*sa + float64(dst.G)*da*(1-sa)) / outA
	b := (float64(src.B)*sa + float64(dst.B)*da*(1-sa)) / outA
	return color.NRGBA{
		R: uint8(math.Round(r)),
		G: uint8(math.Round(g)),
		B: uint8(math.Round(b)),
		A: uint8(math.Round(outA * 255)),
	}
}

func sdfRoundRect(x, y, x0, y0, w, h, r float64) float64 {
	hx := w*0.5 - r
	hy := h*0.5 - r
	dx := math.Abs(x-(x0+w*0.5)) - hx
	dy := math.Abs(y-(y0+h*0.5)) - hy
	out := math.Hypot(math.Max(dx, 0), math.Max(dy, 0))
	in := math.Min(math.Max(dx, dy), 0)
	return out + in - r
}

func sdfHorizonDay(mx, my float64) float64 {
	// Rising sun semicircle: center (22, 20.75), radius 13.5, upper half y <= 20.75.
	dCircle := math.Hypot(mx-markSunCX, my-markSunCY) - markSunRadius
	dSun := math.Max(dCircle, my-markSunCY)
	// Main horizon bar: x=5..39, y=24.25..29.25, h=5, r=2.5.
	dMain := sdfRoundRect(mx, my, 5, 24.25, 34, 5, 2.5)
	// Secondary schedule bar: x=11.25..32.75, y=32.25..36.75, h=4.5, r=2.25.
	dSub := sdfRoundRect(mx, my, 11.25, 32.25, 21.5, 4.5, 2.25)
	return math.Min(dSun, math.Min(dMain, dSub))
}

func sdfCoverage(dist, aaWidth float64) float64 {
	return clamp(0.5-dist/aaWidth, 0, 1)
}

func renderFavicon(size int, fg color.NRGBA) *image.NRGBA {
	img := image.NewNRGBA(image.Rect(0, 0, size, size))
	// Slight padding keeps edges sharp across 16x16 and 32x32 favicons.
	markPx := float64(size) * 0.94
	offset := (float64(size) - markPx) * 0.5
	aa := markViewBox / markPx
	for y := 0; y < size; y++ {
		for x := 0; x < size; x++ {
			mx := (float64(x) + 0.5 - offset) / markPx * markViewBox
			my := (float64(y) + 0.5 - offset) / markPx * markViewBox
			cov := sdfCoverage(sdfHorizonDay(mx, my), aa)
			if cov <= 0 {
				continue
			}
			c := fg
			c.A = uint8(math.Round(cov * 255))
			img.SetNRGBA(x, y, c)
		}
	}
	return img
}

// renderPaperIcon draws the macOS paper squircle (vertical gradient #ffffff -> #eceef2,
// thin #d0d5e0 border) with the #14161c Horizon Day mark spanning ~68% of the squircle width.
func renderPaperIcon(size int) *image.NRGBA {
	img := image.NewNRGBA(image.Rect(0, 0, size, size))
	s := float64(size)
	sqX := s * (96.0 / 1024.0)
	sqW := s * (832.0 / 1024.0)
	sqR := sqW * (188.0 / 832.0)
	borderW := math.Max(1.0, s*(4.0/1024.0))

	// Visual width of Horizon Day is 34/44 of viewBox; target ~68% of squircle width.
	markBox := (0.68 * sqW) / (34.0 / markViewBox)
	markOff := (s - markBox) * 0.5
	aa := markViewBox / markBox

	for y := 0; y < size; y++ {
		py := float64(y) + 0.5
		t := clamp((py-sqX)/sqW, 0, 1)
		bgGrad := lerpColor(colPaperTop, colPaperBottom, t)
		for x := 0; x < size; x++ {
			px := float64(x) + 0.5
			dSq := sdfRoundRect(px, py, sqX, sqX, sqW, sqW, sqR)
			sqCov := sdfCoverage(dSq, 1.0)
			if sqCov <= 0 {
				continue
			}
			c := bgGrad
			// Crisp thin hairline border hugging the inner edge of the squircle.
			dInner := sdfRoundRect(px, py, sqX+borderW, sqX+borderW, sqW-2*borderW, sqW-2*borderW, math.Max(0, sqR-borderW))
			borderCov := sdfCoverage(-dInner, 1.0)
			if borderCov > 0 {
				b := colPaperBorder
				b.A = uint8(math.Round(borderCov * 255))
				c = blendOver(c, b)
			}
			mx := (px - markOff) / markBox * markViewBox
			my := (py - markOff) / markBox * markViewBox
			markCov := sdfCoverage(sdfHorizonDay(mx, my), aa)
			if markCov > 0 {
				fg := colInkLight
				fg.A = uint8(math.Round(markCov * 255))
				c = blendOver(c, fg)
			}
			c.A = uint8(math.Round(sqCov * 255))
			img.SetNRGBA(x, y, c)
		}
	}
	return img
}

// renderOpaqueIcon draws a 100% opaque canvas (#f7f8fa -> #e7e9ee) with the
// centered #14161c Horizon Day mark for apple-touch-icon and maskable PWA icons.
func renderOpaqueIcon(size int, visualWidthRatio float64) *image.NRGBA {
	img := image.NewNRGBA(image.Rect(0, 0, size, size))
	s := float64(size)
	markBox := (visualWidthRatio * s) / (34.0 / markViewBox)
	markOff := (s - markBox) * 0.5
	aa := markViewBox / markBox

	for y := 0; y < size; y++ {
		py := float64(y) + 0.5
		bg := lerpColor(colOpaqueTop, colOpaqueBottom, py/s)
		bg.A = 255
		for x := 0; x < size; x++ {
			px := float64(x) + 0.5
			mx := (px - markOff) / markBox * markViewBox
			my := (py - markOff) / markBox * markViewBox
			cov := sdfCoverage(sdfHorizonDay(mx, my), aa)
			c := bg
			if cov > 0 {
				fg := colInkLight
				fg.A = uint8(math.Round(cov * 255))
				c = blendOver(c, fg)
			}
			c.A = 255
			img.SetNRGBA(x, y, c)
		}
	}
	return img
}

// renderTray emits a pure-black monochrome macOS menu-bar template icon.
// The alert variant places a clear circular dot at upper-right with gap from the sun arc.
func renderTray(size int, alert bool) *image.NRGBA {
	img := image.NewNRGBA(image.Rect(0, 0, size, size))
	markPx := float64(size) * 0.96
	offset := (float64(size) - markPx) * 0.5
	aa := markViewBox / markPx

	// Alert dot center (38.0, 7.5), radius 4.5 leaves clear spacing from sun radius 13.5 at (22, 20.75).
	const dotCX, dotCY, dotR, gapR = 38.0, 7.5, 4.5, 6.7

	for y := 0; y < size; y++ {
		for x := 0; x < size; x++ {
			mx := (float64(x) + 0.5 - offset) / markPx * markViewBox
			my := (float64(y) + 0.5 - offset) / markPx * markViewBox

			cov := sdfCoverage(sdfHorizonDay(mx, my), aa)
			if alert {
				dDot := math.Hypot(mx-dotCX, my-dotCY) - dotR
				dGap := math.Hypot(mx-dotCX, my-dotCY) - gapR
				gapCut := sdfCoverage(dGap, aa)
				cov *= 1.0 - gapCut
				dotCov := sdfCoverage(dDot, aa)
				if dotCov > cov {
					cov = dotCov
				}
			}
			if cov <= 0 {
				continue
			}
			c := colTrayBlack
			c.A = uint8(math.Round(cov * 255))
			img.SetNRGBA(x, y, c)
		}
	}
	return img
}

// renderSplash renders an opaque iOS launch image with the centered Horizon Day mark
// sized to match #boot-splash (52pt -> 104px @2x, 156px @3x).
func renderSplash(w, h, markSize int, bg, fg color.NRGBA) *image.NRGBA {
	img := image.NewNRGBA(image.Rect(0, 0, w, h))
	bg.A = 255
	// Fill solid background quickly via raw Pix buffer.
	for i := 0; i < len(img.Pix); i += 4 {
		img.Pix[i] = bg.R
		img.Pix[i+1] = bg.G
		img.Pix[i+2] = bg.B
		img.Pix[i+3] = 255
	}

	markBox := float64(markSize)
	offX := (float64(w) - markBox) * 0.5
	offY := (float64(h) - markBox) * 0.5
	aa := markViewBox / markBox

	x0 := int(math.Max(0, math.Floor(offX-2)))
	x1 := int(math.Min(float64(w), math.Ceil(offX+markBox+2)))
	y0 := int(math.Max(0, math.Floor(offY-2)))
	y1 := int(math.Min(float64(h), math.Ceil(offY+markBox+2)))

	for y := y0; y < y1; y++ {
		my := (float64(y) + 0.5 - offY) / markBox * markViewBox
		for x := x0; x < x1; x++ {
			mx := (float64(x) + 0.5 - offX) / markBox * markViewBox
			cov := sdfCoverage(sdfHorizonDay(mx, my), aa)
			if cov <= 0 {
				continue
			}
			src := fg
			src.A = uint8(math.Round(cov * 255))
			out := blendOver(bg, src)
			out.A = 255
			img.SetNRGBA(x, y, out)
		}
	}
	return img
}

func logoSVG() string {
	return fmt.Sprintf(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="%s" width="44" height="44" role="img" aria-label="Today">
  <title>Today</title>
  <style>
    .mark { fill: #14161c; }
    @media (prefers-color-scheme: dark) {
      .mark { fill: #f2f4fa; }
    }
  </style>
  <!-- Horizon Day: rising sun semicircle over primary horizon bar and secondary schedule bar -->
  <path class="mark" fill-rule="evenodd" clip-rule="evenodd" d="%s"/>
</svg>
`, brandViewBox, brandPath)
}

func logoSmallSVG() string {
	return fmt.Sprintf(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="%s" width="44" height="44" role="img" aria-label="Today">
  <title>Today</title>
  <path fill="currentColor" fill-rule="evenodd" clip-rule="evenodd" d="%s"/>
</svg>
`, brandViewBox, brandPath)
}

func faviconSVG() string {
	return fmt.Sprintf(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="%s" width="44" height="44" role="img" aria-label="Today">
  <title>Today</title>
  <style>
    .mark { fill: #14161c; }
    @media (prefers-color-scheme: dark) {
      .mark { fill: #f2f4fa; }
    }
  </style>
  <path class="mark" fill-rule="evenodd" clip-rule="evenodd" d="%s"/>
</svg>
`, brandViewBox, brandPath)
}

func iconSVG() string {
	// Mark spans 34/44 of viewBox; map ~68% of squircle width (832) -> 565.76 / (34/44) = 732.16.
	scale := (0.68 * 832.0) / 34.0
	tx := 512.0 - 22.0*scale
	ty := 512.0 - 22.0*scale
	return fmt.Sprintf(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024" role="img" aria-label="Today">
  <title>Today</title>
  <defs>
    <linearGradient id="paper" x1="0" y1="96" x2="0" y2="928" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#ffffff"/>
      <stop offset="1" stop-color="#eceef2"/>
    </linearGradient>
  </defs>
  <rect x="96" y="96" width="832" height="832" rx="188" fill="url(#paper)"/>
  <rect x="98" y="98" width="828" height="828" rx="186" fill="none" stroke="#d0d5e0" stroke-width="4"/>
  <g transform="translate(%.2f %.2f) scale(%.4f)">
    <path fill="#14161c" fill-rule="evenodd" clip-rule="evenodd" d="%s"/>
  </g>
</svg>
`, tx, ty, scale, brandPath)
}

func traySVG() string {
	return fmt.Sprintf(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="%s" width="18" height="18" role="img" aria-label="Today">
  <title>Today</title>
  <path fill="#000000" fill-rule="evenodd" clip-rule="evenodd" d="%s"/>
</svg>
`, brandViewBox, brandPath)
}

func sharedBrandTS() string {
	return fmt.Sprintf(`/**
 * Horizon Day brand mark geometry (44x44 viewBox).
 * Generated by go run ./resources/gen — do not edit by hand.
 */
export const BRAND_MARK_VIEWBOX = '%s';

export const BRAND_MARK_PATH =
  '%s';

export const BRAND_MARK_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="%s" fill="none" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" clip-rule="evenodd" d="%s"/></svg>';

export const brandMark = {
  size: 44,
  viewBox: BRAND_MARK_VIEWBOX,
  path: BRAND_MARK_PATH,
} as const;
`, brandViewBox, brandPath, brandViewBox, brandPath)
}

func writePNG(path string, img image.Image) error {
	f, err := os.Create(path)
	if err != nil {
		return err
	}
	if err := png.Encode(f, img); err != nil {
		_ = f.Close()
		return err
	}
	return f.Close()
}

func writeICO(path string, frames []image.Image) error {
	var encoded [][]byte
	for _, img := range frames {
		var buf bytes.Buffer
		if err := png.Encode(&buf, img); err != nil {
			return err
		}
		encoded = append(encoded, buf.Bytes())
	}
	var out bytes.Buffer
	_ = binary.Write(&out, binary.LittleEndian, uint16(0))
	_ = binary.Write(&out, binary.LittleEndian, uint16(1))
	_ = binary.Write(&out, binary.LittleEndian, uint16(len(encoded)))
	offset := uint32(6 + 16*len(encoded))
	for i, data := range encoded {
		b := frames[i].Bounds()
		w, h := byte(b.Dx()), byte(b.Dy())
		out.Write([]byte{w, h, 0, 0})
		_ = binary.Write(&out, binary.LittleEndian, uint16(1))
		_ = binary.Write(&out, binary.LittleEndian, uint16(32))
		_ = binary.Write(&out, binary.LittleEndian, uint32(len(data)))
		_ = binary.Write(&out, binary.LittleEndian, offset)
		offset += uint32(len(data))
	}
	for _, data := range encoded {
		out.Write(data)
	}
	return os.WriteFile(path, out.Bytes(), 0o644)
}

func writeAll(root string) error {
	res := filepath.Join(root, "resources")
	hostAssets := filepath.Join(root, "internal", "host", "assets")
	webPublic := filepath.Join(root, "frontend", "web", "public")
	webSplash := filepath.Join(webPublic, "splash")
	webappDist := filepath.Join(root, "internal", "server", "webapp", "dist")
	sharedSrc := filepath.Join(root, "frontend", "shared", "src")

	for _, dir := range []string{res, hostAssets, webPublic, webSplash, webappDist, sharedSrc} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			return err
		}
	}

	favSVG := faviconSVG()
	svgs := map[string]string{
		filepath.Join(res, "logo.svg"):          logoSVG(),
		filepath.Join(res, "logo-small.svg"):    logoSmallSVG(),
		filepath.Join(res, "icon.svg"):          iconSVG(),
		filepath.Join(res, "favicon.svg"):       favSVG,
		filepath.Join(res, "tray.svg"):          traySVG(),
		filepath.Join(webPublic, "favicon.svg"): favSVG,
		filepath.Join(webappDist, "favicon.svg"): favSVG,
		filepath.Join(sharedSrc, "brand.ts"):    sharedBrandTS(),
	}
	for p, body := range svgs {
		if err := os.WriteFile(p, []byte(body), 0o644); err != nil {
			return err
		}
	}

	fav16 := renderFavicon(16, colInkLight)
	fav32Light := renderFavicon(32, colInkLight)
	fav32Dark := renderFavicon(32, colInkDark)
	icon1024 := renderPaperIcon(1024)
	pwa192 := renderPaperIcon(192)
	pwa512 := renderPaperIcon(512)
	touch180 := renderOpaqueIcon(180, 0.64)
	maskable512 := renderOpaqueIcon(512, 0.56)
	tray18 := renderTray(18, false)
	tray36 := renderTray(36, false)
	trayAlert18 := renderTray(18, true)
	trayAlert36 := renderTray(36, true)

	pngs := map[string]image.Image{
		filepath.Join(res, "icon.png"):                     icon1024,
		filepath.Join(res, "favicon-light.png"):            fav32Light,
		filepath.Join(res, "favicon-dark.png"):             fav32Dark,
		filepath.Join(res, "apple-touch-icon.png"):         touch180,
		filepath.Join(res, "pwa-192.png"):                  pwa192,
		filepath.Join(res, "pwa-512.png"):                  pwa512,
		filepath.Join(res, "pwa-maskable-512.png"):         maskable512,
		filepath.Join(res, "tray.png"):                     tray18,
		filepath.Join(res, "tray@2x.png"):                  tray36,
		filepath.Join(res, "tray-alert.png"):               trayAlert18,
		filepath.Join(res, "tray-alert@2x.png"):            trayAlert36,
		filepath.Join(hostAssets, "tray.png"):              tray18,
		filepath.Join(hostAssets, "tray@2x.png"):           tray36,
		filepath.Join(hostAssets, "tray-alert.png"):        trayAlert18,
		filepath.Join(hostAssets, "tray-alert@2x.png"):     trayAlert36,
		filepath.Join(webPublic, "favicon-light.png"):      fav32Light,
		filepath.Join(webPublic, "favicon-dark.png"):       fav32Dark,
		filepath.Join(webPublic, "apple-touch-icon.png"):   touch180,
		filepath.Join(webPublic, "pwa-192.png"):            pwa192,
		filepath.Join(webPublic, "pwa-512.png"):            pwa512,
		filepath.Join(webPublic, "pwa-maskable-512.png"):   maskable512,
		filepath.Join(webappDist, "favicon-light.png"):     fav32Light,
		filepath.Join(webappDist, "favicon-dark.png"):      fav32Dark,
		filepath.Join(webappDist, "apple-touch-icon.png"):  touch180,
	}
	for p, img := range pngs {
		if err := writePNG(p, img); err != nil {
			return err
		}
	}

	for _, p := range []string{
		filepath.Join(res, "favicon.ico"),
		filepath.Join(webPublic, "favicon.ico"),
		filepath.Join(webappDist, "favicon.ico"),
	} {
		if err := writeICO(p, []image.Image{fav16, fav32Light}); err != nil {
			return err
		}
	}

	for _, sp := range splashSpecs {
		lightName := fmt.Sprintf("light-%dx%d.png", sp.w, sp.h)
		darkName := fmt.Sprintf("dark-%dx%d.png", sp.w, sp.h)
		if err := writePNG(filepath.Join(webSplash, lightName), renderSplash(sp.w, sp.h, sp.markSize, colSplashBgL, colInkLight)); err != nil {
			return err
		}
		if err := writePNG(filepath.Join(webSplash, darkName), renderSplash(sp.w, sp.h, sp.markSize, colSplashBgD, colSplashInk)); err != nil {
			return err
		}
	}
	return nil
}

func main() {
	if err := writeAll("."); err != nil {
		fmt.Fprintf(os.Stderr, "resources/gen: %v\n", err)
		os.Exit(1)
	}
}

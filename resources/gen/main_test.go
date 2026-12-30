package main

import (
	"bytes"
	"encoding/binary"
	"image"
	"image/png"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestHorizonDayGeometry(t *testing.T) {
	for _, tc := range []struct {
		name   string
		x, y   float64
		inside bool
	}{
		{"sun interior", 22, 13, true},
		{"just above sun apex", 22, 6.5, false},
		{"gap between sun and horizon", 22, 22.5, false},
		{"main horizon bar center", 22, 26.75, true},
		{"main horizon bar left cap", 6.5, 26.75, true},
		{"gap between bars", 22, 30.75, false},
		{"secondary bar center", 22, 34.5, true},
		{"outside secondary bar left", 8, 34.5, false},
		{"outer corner", 1, 1, false},
	} {
		got := sdfHorizonDay(tc.x, tc.y) <= 0
		if got != tc.inside {
			t.Errorf("%s (%v,%v): inside = %v, want %v (dist=%.3f)", tc.name, tc.x, tc.y, got, tc.inside, sdfHorizonDay(tc.x, tc.y))
		}
	}
}

func TestHorizonDaySVGsAndBrandTS(t *testing.T) {
	for name, svg := range map[string]string{
		"logo.svg":    logoSVG(),
		"favicon.svg": faviconSVG(),
	} {
		for _, want := range []string{brandViewBox, brandPath, "#14161c", "#f2f4fa", "prefers-color-scheme: dark"} {
			if !strings.Contains(svg, want) {
				t.Errorf("%s missing %q", name, want)
			}
		}
	}
	ts := sharedBrandTS()
	for _, want := range []string{
		"export const BRAND_MARK_VIEWBOX = '0 0 44 44';",
		"export const BRAND_MARK_PATH =",
		brandPath,
		"export const BRAND_MARK_SVG =",
		"export const brandMark =",
		"size: 44,",
	} {
		if !strings.Contains(ts, want) {
			t.Errorf("brand.ts missing %q", want)
		}
	}
}

func TestRenderIconsOpaqueAndTrayTemplates(t *testing.T) {
	// Paper squircle icon keeps outer corner transparent.
	icon := renderPaperIcon(128)
	if c := icon.NRGBAAt(1, 1); c.A != 0 {
		t.Fatalf("expected outer corner transparent, got %+v", c)
	}
	// Touch and maskable icons must be 100% opaque.
	for _, img := range []*image.NRGBA{renderOpaqueIcon(180, 0.64), renderOpaqueIcon(128, 0.56)} {
		b := img.Bounds()
		for y := b.Min.Y; y < b.Max.Y; y++ {
			for x := b.Min.X; x < b.Max.X; x++ {
				if c := img.NRGBAAt(x, y); c.A != 255 {
					t.Fatalf("opaque icon pixel (%d,%d) alpha = %d, want 255", x, y, c.A)
				}
			}
		}
	}

	// Tray alert must remain monochrome black template with alert dot at upper-right.
	alert := renderTray(36, true)
	b := alert.Bounds()
	for y := b.Min.Y; y < b.Max.Y; y++ {
		for x := b.Min.X; x < b.Max.X; x++ {
			c := alert.NRGBAAt(x, y)
			if c.A > 0 && (c.R != 0 || c.G != 0 || c.B != 0) {
				t.Fatalf("tray pixel (%d,%d) not pure black template: %+v", x, y, c)
			}
		}
	}
	// Alert dot center ~ (38/44 * 36) = 31, (7.5/44 * 36) = 6.
	if c := alert.NRGBAAt(30, 6); c.A < 200 {
		t.Fatalf("expected alert dot opaque near (30,6), got %+v", c)
	}
}

func TestRenderSplashIsOpaqueAndCentered(t *testing.T) {
	img := renderSplash(300, 400, 104, colSplashBgL, colInkLight)
	if img.NRGBAAt(0, 0) != colSplashBgL {
		t.Fatalf("corner pixel = %+v, want %+v", img.NRGBAAt(0, 0), colSplashBgL)
	}
	if c := img.NRGBAAt(150, 190); c.R >= colSplashBgL.R {
		t.Fatalf("expected dark mark inside center, got %+v", c)
	}
}

func TestWriteICOContainsValidPNGFrames(t *testing.T) {
	path := filepath.Join(t.TempDir(), "favicon.ico")
	if err := writeICO(path, []image.Image{
		renderFavicon(16, colInkLight),
		renderFavicon(32, colInkLight),
	}); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if len(data) < 6+2*16 {
		t.Fatalf("ico too short: %d bytes", len(data))
	}
	if binary.LittleEndian.Uint16(data[0:2]) != 0 ||
		binary.LittleEndian.Uint16(data[2:4]) != 1 ||
		binary.LittleEndian.Uint16(data[4:6]) != 2 {
		t.Fatalf("unexpected ico header: %x", data[:6])
	}
	for i, want := range []int{16, 32} {
		entry := data[6+i*16 : 6+(i+1)*16]
		if int(entry[0]) != want || int(entry[1]) != want {
			t.Fatalf("entry %d size = %dx%d, want %dx%d", i, entry[0], entry[1], want, want)
		}
		size := binary.LittleEndian.Uint32(entry[8:12])
		off := binary.LittleEndian.Uint32(entry[12:16])
		img, err := png.Decode(bytes.NewReader(data[off : off+size]))
		if err != nil {
			t.Fatalf("entry %d png decode: %v", i, err)
		}
		if img.Bounds().Dx() != want || img.Bounds().Dy() != want {
			t.Fatalf("entry %d decoded %v, want %dx%d", i, img.Bounds(), want, want)
		}
	}
}

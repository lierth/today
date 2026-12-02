// Package weather fetches a one-day forecast from Amap, with WeatherAPI as a
// fallback.
package weather

import (
	"fmt"
	"time"
)

// Report is what the frame and the settings page need. It is a value, not a
// pointer, so a zero Report means "no weather to show".
type Report struct {
	City    string // location.name from the response
	Region  string // location.region, may be empty outside large countries
	Text    string // condition.text, Chinese when lang=zh
	Code    int    // condition.code, for the short-name table
	TempC   float64
	WindKph float64 // current wind speed
	MaxC    float64
	MinC    float64
	Fetched time.Time // when this data left the API
}

// Short returns the condition as at most four Han characters, or the empty
// string when there is nothing sensible to draw.
//
// The API answers in Chinese (lang=zh), but its wording is a whole sentence for
// some codes ("Patchy rain nearby" → "局部有雨"). The board's second header
// line has room for four, so anything longer falls back to the built-in table,
// keyed by the machine-readable condition code.
func (r Report) Short() string {
	if r.Code == 0 {
		return ""
	}
	if r.Code != 0 {
		if s, ok := shortNames[r.Code]; ok {
			return s
		}
	}
	if n := len([]rune(r.Text)); n > 0 && n <= 4 {
		return r.Text
	}
	// Unknown long text: keep it recognisable rather than inventing a word.
	runes := []rune(r.Text)
	if len(runes) > 4 {
		runes = runes[:4]
	}
	return string(runes)
}

// WindForce converts WeatherAPI's km/h reading to the Beaufort force used in
// Chinese weather displays.
func WindForce(kph float64) int {
	switch {
	case kph < 1:
		return 0
	case kph < 6:
		return 1
	case kph < 12:
		return 2
	case kph < 20:
		return 3
	case kph < 29:
		return 4
	case kph < 39:
		return 5
	case kph < 50:
		return 6
	case kph < 62:
		return 7
	case kph < 75:
		return 8
	case kph < 89:
		return 9
	case kph < 103:
		return 10
	case kph < 118:
		return 11
	default:
		return 12
	}
}

// Summary is the compact weather string shared by the app and tray.
func (r Report) Summary() string {
	if text := r.Short(); text != "" {
		return fmt.Sprintf("%s·%d级风·%s–%s°", text, WindForce(r.WindKph),
			RoundC(r.MinC), RoundC(r.MaxC))
	}
	return ""
}

// Stale reports whether the data is old enough that the settings page should
// say so. The frame never hides weather just because it is old: an offline Mac
// still has yesterday's temperature, which beats a blank slot.
func (r Report) Stale(now time.Time, max time.Duration) bool {
	if r.Fetched.IsZero() {
		return true
	}
	return now.Sub(r.Fetched) > max
}

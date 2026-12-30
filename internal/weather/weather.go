// Package weather fetches a one-day forecast from Amap, with WeatherAPI as a
// fallback.
package weather

import (
	"fmt"
	"strings"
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
// some codes (e.g. "Patchy rain nearby" mapped to a short localized label). The board's second header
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
	return r.SummaryLang("zh")
}

// SummaryLang formats a compact weather line for "zh" or "en".
func (r Report) SummaryLang(lang string) string {
	if lang == "en" {
		if text := r.ShortEN(); text != "" {
			return fmt.Sprintf("%s · W%d · %s–%s°", text, WindForce(r.WindKph),
				RoundC(r.MinC), RoundC(r.MaxC))
		}
		return ""
	}
	if text := r.Short(); text != "" {
		return fmt.Sprintf("%s·%d级风·%s–%s°", text, WindForce(r.WindKph),
			RoundC(r.MinC), RoundC(r.MaxC))
	}
	return ""
}

// ShortEN returns a compact English condition string suitable for compact headers.
func (r Report) ShortEN() string {
	if r.Code != 0 {
		switch r.Code {
		case 1000:
			return "Clear"
		case 1003:
			return "Partly"
		case 1006, 1009:
			return "Cloudy"
		case 1030, 1135, 1147:
			return "Fog"
		case 1063, 1150, 1153, 1180, 1183, 1186, 1189, 1192, 1195, 1240, 1243, 1246:
			return "Rain"
		case 1066, 1210, 1213, 1216, 1219, 1222, 1225, 1255, 1258:
			return "Snow"
		case 1087, 1273, 1276, 1279, 1282:
			return "Storm"
		}
	}
	txt := strings.TrimSpace(r.Text)
	if txt == "" {
		return ""
	}
	if isASCII(txt) {
		if len(txt) > 12 {
			return txt[:12]
		}
		return txt
	}
	return mapZHWeatherToEN(txt)
}

func isASCII(s string) bool {
	for i := 0; i < len(s); i++ {
		if s[i] > 127 {
			return false
		}
	}
	return true
}

// TranslateConditionEN converts a Chinese or English weather condition phrase
// into a compact ASCII label for English headers and e-ink frames.
func TranslateConditionEN(s string) string {
	txt := strings.TrimSpace(s)
	if txt == "" {
		return ""
	}
	if isASCII(txt) {
		if len(txt) > 12 {
			return txt[:12]
		}
		return txt
	}
	return mapZHWeatherToEN(txt)
}

func mapZHWeatherToEN(s string) string {
	switch {
	case strings.Contains(s, "雷"):
		return "Storm"
	case strings.Contains(s, "雪"):
		return "Snow"
	case strings.Contains(s, "雨"):
		return "Rain"
	case strings.Contains(s, "雾"), strings.Contains(s, "霾"):
		return "Fog"
	case strings.Contains(s, "阴"):
		return "Overcast"
	case strings.Contains(s, "多云"):
		return "Cloudy"
	case strings.Contains(s, "晴"):
		return "Clear"
	default:
		return "Fair"
	}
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

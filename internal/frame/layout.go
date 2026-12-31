package frame

import (
	"encoding/hex"
	"fmt"
	"sort"
	"strings"
	"time"

	"golang.org/x/image/font"
)

// Typography (logical pixels).
const (
	bodyFontSize   = 18
	dateFontSize   = 20
	headerFontSize = 13 // second header line: lunar + progress
	timeFontSize   = 14

	timeColumnWidth = 44
	gutterWidth     = 10
	gutterGap       = 11
	timeGap         = 8

	maxRows = 8

	// Keep the date and lunar line clear of the right-aligned clock.
	headerWidth = 252
)

// BoardRowLimit includes the overflow summary when the day has more rows.
const BoardRowLimit = maxRows

// Supported board display themes.
const (
	ThemeDeskSplit  = "desk-split"
	ThemeSwissClock = "swiss-clock"
	ThemeBentoInk   = "bento-ink"
	ThemeTimeline   = "timeline"
	ThemeLifeBoard  = "life-board"
	ThemeZenPaper   = "zen-paper"
	ThemeDenseList  = "dense-list"
)

// NormalizeTheme maps empty or unknown theme strings to ThemeDeskSplit.
func NormalizeTheme(theme string) string {
	switch strings.ToLower(strings.TrimSpace(theme)) {
	case ThemeSwissClock:
		return ThemeSwissClock
	case ThemeBentoInk:
		return ThemeBentoInk
	case ThemeTimeline:
		return ThemeTimeline
	case ThemeLifeBoard:
		return ThemeLifeBoard
	case ThemeZenPaper:
		return ThemeZenPaper
	case ThemeDenseList:
		return ThemeDenseList
	default:
		return ThemeDeskSplit
	}
}

// Item is one row of the board.
type Item struct {
	ID       string
	Title    string
	Done     bool
	AllDay   bool
	Pinned   bool
	StartsAt *time.Time
	// Carried marks a row that slipped from an earlier day. The time column
	// then shows "»" ahead of the clock.
	Carried bool
	// Priority (0..3) and Eisenhower quadrant flags for stamp markers & matrix.
	Priority  int
	Urgent    bool
	Important bool
}

// Quadrant returns 1..4 matching Eisenhower Matrix conventions:
// Q1 important+urgent, Q2 important only, Q3 urgent only, Q4 neither.
func (it Item) Quadrant() int {
	switch {
	case it.Important && it.Urgent:
		return 1
	case it.Important:
		return 2
	case it.Urgent:
		return 3
	case it.Priority >= 3:
		return 1
	case it.Priority == 2:
		return 2
	case it.Priority == 1:
		return 3
	default:
		return 4
	}
}

// Weather is the second header line's tail, already reduced to the words the
// panel can hold. The server fills it; the frame never calls the network.
type Weather struct {
	City      string  // retained for the app and tray weather line
	Text      string  // standard short condition such as Sunny, Shower, Cloudy
	WindLevel int     // Beaufort force, 0–12
	TempC     float64 // current temperature
	MaxC      float64 // retained for compatibility with old callers
	MinC      float64 // retained for compatibility with old callers
}

// HabitSummary carries one habit's status and recent 7-day completion dots
// for dashboard-style board themes (e.g. life-board).
type HabitSummary struct {
	Name      string
	DoneToday bool
	Dots      []bool // oldest to newest, up to 7 entries
}

// Input is everything a frame depends on.
type Input struct {
	Now            time.Time
	Items          []Item
	CursorRow      int // index into rendered rows; negative means no cursor
	CursorStyle    uint8
	ForceFull      bool
	Weather        Weather        // zero value = no weather on the header line
	Theme          string         // desk-split (default) | swiss-clock | bento-ink | timeline | life-board | zen-paper | dense-list
	Lang           string         // "zh" (default) | "en"
	Countdown      string         // optional compact countdown badge, e.g. "47d to New Year"
	CountdownTitle string         // optional raw countdown title for rich theme cards
	CountdownDays  int            // days remaining (>=0) or elapsed (<0)
	HasCountdown   bool           // true when CountdownTitle/CountdownDays are populated
	HabitProgress  string         // optional compact habit summary, e.g. "Habits 2/3"
	Habits         []HabitSummary // optional per-habit rows (up to 3 used)
	FocusTitle     string         // optional active focus/pomodoro session title
}

func frameLang(lang string) string {
	if strings.HasPrefix(strings.ToLower(strings.TrimSpace(lang)), "en") {
		return "en"
	}
	return "zh"
}

func isEN(lang string) bool { return frameLang(lang) == "en" }

func joinMeta(parts ...string) string {
	out := make([]string, 0, len(parts))
	for _, p := range parts {
		if s := strings.TrimSpace(p); s != "" {
			out = append(out, s)
		}
	}
	return strings.Join(out, " · ")
}

// Build renders a 400x300 1-bit frame using the requested theme.
func Build(in Input) (*Frame, error) {
	defer lockRender()()
	switch NormalizeTheme(in.Theme) {
	case ThemeSwissClock:
		return buildSwissClock(in)
	case ThemeBentoInk:
		return buildBentoInk(in)
	case ThemeTimeline:
		return buildTimeline(in)
	case ThemeLifeBoard:
		return buildLifeBoard(in)
	case ThemeZenPaper:
		return buildZenPaper(in)
	case ThemeDenseList:
		return buildDenseList(in)
	default:
		return buildDeskSplit(in)
	}
}

func sortItemsChrono(src []Item) []Item {
	items := append([]Item(nil), src...)
	sort.SliceStable(items, func(i, j int) bool {
		a, b := items[i], items[j]
		aTimed, bTimed := a.StartsAt != nil && !a.AllDay, b.StartsAt != nil && !b.AllDay
		if aTimed != bTimed {
			return !aTimed
		}
		return aTimed && a.StartsAt.Before(*b.StartsAt)
	})
	return items
}

func finalizeFrame(c *canvas, f *Frame, in Input) (*Frame, error) {
	if in.ForceFull {
		f.Flags |= FlagForceFull
	}
	f.Footer = []Footer{{GPIO: 18, Action: ActionDown}, {GPIO: 18, Action: ActionLongOK}, {GPIO: 0, Action: ActionRefresh}}
	for _, w := range f.Widgets {
		c.fillLogical(int(w.X), int(w.Y), int(w.X+w.W), int(w.Y+w.H), 0xFF)
	}
	f.Bitmap = c.bitmap(Width, Height)
	encoded, err := f.Encode()
	if err != nil {
		return nil, err
	}
	f.Encoded = encoded
	return f, nil
}

func doneCounts(items []Item) (done, total int) {
	total = len(items)
	for _, it := range items {
		if it.Done {
			done++
		}
	}
	return done, total
}

// drawProgressBar renders a crisp 1-bit horizontal track and solid fill.
func drawProgressBar(c *canvas, x, y, w, h, done, total int) {
	c.fillLogical(x, y, x+w, y+1, 0)
	c.fillLogical(x, y+h-1, x+w, y+h, 0)
	c.fillLogical(x, y, x+1, y+h, 0)
	c.fillLogical(x+w-1, y, x+w, y+h, 0)
	if total > 0 && done > 0 {
		if done > total {
			done = total
		}
		fillW := (w - 2) * done / total
		if fillW < 2 && done > 0 {
			fillW = 2
		}
		c.fillLogical(x+1, y+1, x+1+fillW, y+h-1, 0)
	}
}

func formatWeather(face font.Face, w Weather, width int) string {
	return formatWeatherLang(face, w, width, "zh")
}

func formatWeatherLang(face font.Face, w Weather, width int, lang string) string {
	condition := sanitize(w.Text)
	wind := fmt.Sprintf("%d级风", w.WindLevel)
	if isEN(lang) {
		wind = fmt.Sprintf("W%d", w.WindLevel)
	}
	temperatures := fmt.Sprintf("%s–%s°", roundC(w.MinC), roundC(w.MaxC))
	fixed := condition + "·" + wind + "·" + temperatures
	cityWidth := width - font.MeasureString(face, fixed).Ceil() - font.MeasureString(face, "·").Ceil()
	if cityWidth <= 0 || strings.TrimSpace(w.City) == "" {
		return truncate(face, fixed, width)
	}
	city := truncate(face, sanitize(w.City), cityWidth)
	return city + "·" + fixed
}

// fits reports whether s can be drawn in width logical pixels by face.
func fits(face font.Face, s string, width int) bool {
	return font.MeasureString(face, s).Ceil() <= width
}

// roundC formats a temperature the way the panel shows it.
func roundC(v float64) string {
	n := int(v)
	if v < 0 {
		if v-float64(n) <= -0.5 {
			n--
		}
	} else if v-float64(n) >= 0.5 {
		n++
	}
	return fmt.Sprintf("%d", n)
}

func drawCheck(c *canvas, x, y int, done bool, fg uint8) {
	if done {
		c.fillLogical(x, y, x+10, y+10, fg)
		for i := range 3 {
			c.fillLogical(x+2+i, y+4+i, x+3+i, y+5+i, ^fg)
		}
		for i := range 5 {
			c.fillLogical(x+4+i, y+6-i, x+5+i, y+7-i, ^fg)
		}
		return
	}
	c.fillLogical(x+2, y, x+8, y+1, fg)
	c.fillLogical(x+2, y+9, x+8, y+10, fg)
	c.fillLogical(x, y+2, x+1, y+8, fg)
	c.fillLogical(x+9, y+2, x+10, y+8, fg)
	for _, corner := range [][2]int{{1, 1}, {8, 1}, {1, 8}, {8, 8}} {
		c.fillLogical(x+corner[0], y+corner[1], x+corner[0]+1, y+corner[1]+1, fg)
	}
}

func baseline(face font.Face, top, height int) int {
	m := face.Metrics()
	asc, desc := m.Ascent.Ceil(), m.Descent.Ceil()
	return px(top) + (px(height)-(asc+desc))/2 + asc
}

func weekdayZH(d time.Weekday) string {
	return [...]string{"周日", "周一", "周二", "周三", "周四", "周五", "周六"}[d]
}

func weekdayEN(d time.Weekday) string {
	return [...]string{"Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"}[d]
}

func formatHeaderDate(now time.Time, lang string) string {
	if isEN(lang) {
		return fmt.Sprintf("%s · %s", now.Format("Jan 2"), weekdayEN(now.Weekday()))
	}
	return fmt.Sprintf("%d月%d日 %s", int(now.Month()), now.Day(), weekdayZH(now.Weekday()))
}

func parseUUID(s string) [16]byte {
	var out [16]byte
	s = strings.ReplaceAll(s, "-", "")
	if len(s) != 32 {
		return out
	}
	b, err := hex.DecodeString(s)
	if err != nil {
		return out
	}
	copy(out[:], b)
	return out
}

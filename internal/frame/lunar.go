package frame

import (
	"container/list"
	"fmt"
	"sync"
	"time"

	"github.com/6tail/lunar-go/HolidayUtil"
	"github.com/6tail/lunar-go/calendar"
)

// LunarInfo is the localised calendar text shown in the header's second line.
type LunarInfo struct {
	// Label is the localized lunar date string (e.g., month and day, or leap month).
	Label string
	// Tag is a solar term or traditional festival that falls on this day,
	// e.g. Minor Snow or Spring Festival; empty when there is none.
	Tag string
	// Festival is the solar (Gregorian) festival, e.g. New Year's Day; empty usually.
	Festival string
}

// LunarFor returns the lunar date and any solar term/festival for t.
//
// Backed by github.com/6tail/lunar-go (MIT, ~570 KB of source, active).
// Fixtures in lunar_test.go are cross-checked against the Purple Mountain
// Observatory Chinese Astronomical Almanac and Hong Kong Observatory tables.
func LunarFor(t time.Time) LunarInfo {
	solar := calendar.NewSolar(t.Year(), int(t.Month()), t.Day(), t.Hour(), t.Minute(), t.Second())
	lunar := solar.GetLunar()
	info := LunarInfo{
		Label: fmt.Sprintf("农历%s月%s", lunar.GetMonthInChinese(), lunar.GetDayInChinese()),
		Tag:   lunar.GetJieQi(),
	}
	if info.Tag == "" {
		if v := firstFestival(lunar.GetFestivals()); v != "" {
			info.Tag = v
		}
	}
	info.Festival = firstFestival(solar.GetFestivals())
	return info
}

// CalendarMeta provides lunar, solar term, festival, and statutory holiday details for a date.
type CalendarMeta struct {
	LunarLabel  string // e.g. "农历冬月廿四"
	LunarDay    string // e.g. "廿四", or month name on 初一 (e.g. "冬月" / "正月")
	SolarTerm   string // 24 solar term, e.g. "小寒", "" if none
	Festival    string // primary festival (prioritizing major Chinese and solar festivals)
	HolidayName string // raw name from HolidayUtil, e.g. "元旦节" / "春节"
	HolidayKind string // "off" | "work" | ""
}

// AlmanacEvent represents a notable solar term or major festival on the annual timeline.
type AlmanacEvent struct {
	Date        string `json:"date"`                   // YYYY-MM-DD
	Title       string `json:"title"`                  // e.g. "冬至" / "元旦" / "春节" / "小寒"
	Kind        string `json:"kind"`                   // "solar_term" | "festival"
	HolidayKind string `json:"holiday_kind,omitempty"` // "off" | "work"
}

// HolidayOverride overrides the built-in statutory holiday table for a single date (YYYY-MM-DD).
type HolidayOverride struct {
	Name string `json:"name"` // e.g. "元旦" / "春节"
	Kind string `json:"kind"` // "off" | "work"
}

// HolidayBreak describes the current or upcoming contiguous statutory holiday break.
type HolidayBreak struct {
	Name      string `json:"name"`
	StartDate string `json:"start_date"`
	EndDate   string `json:"end_date"`
	DaysCount int    `json:"days_count"`
	DaysUntil int    `json:"days_until"`
	Active    bool   `json:"active"` // true if today is already inside this holiday break
}

// NextHolidayBreak returns the current or next contiguous statutory holiday break
// within the next 365 days from now, or nil if none is scheduled.
func NextHolidayBreak(now time.Time) *HolidayBreak {
	today := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.UTC)
	for offset := 0; offset <= 365; offset++ {
		d := today.AddDate(0, 0, offset)
		meta := CalendarMetaFor(d)
		if meta.HolidayKind != "off" {
			continue
		}
		name := normalizeFestivalTitle(meta.HolidayName)
		if name == "" {
			name = meta.Festival
		}
		if name == "" {
			name = "假期"
		}
		start := d
		end := d
		count := 1
		if offset == 0 {
			for back := 1; back <= 30; back++ {
				pd := d.AddDate(0, 0, -back)
				if CalendarMetaFor(pd).HolidayKind != "off" {
					break
				}
				start = pd
				count++
			}
		}
		for fwd := 1; fwd <= 30; fwd++ {
			nd := d.AddDate(0, 0, fwd)
			if CalendarMetaFor(nd).HolidayKind != "off" {
				break
			}
			end = nd
			count++
		}
		return &HolidayBreak{
			Name:      name,
			StartDate: start.Format("2006-01-02"),
			EndDate:   end.Format("2006-01-02"),
			DaysCount: count,
			DaysUntil: offset,
			Active:    offset == 0,
		}
	}
	return nil
}

var (
	majorLunarFestivals = map[string]string{
		"除夕":  "除夕",
		"春节":  "春节",
		"元宵节": "元宵节",
		"端午节": "端午节",
		"七夕节": "七夕节",
		"中秋节": "中秋节",
		"重阳节": "重阳节",
	}
	majorSolarFestivals = map[string]string{
		"元旦节": "元旦",
		"劳动节": "劳动节",
		"国庆节": "国庆节",
		"圣诞节": "圣诞节",
	}
	holidayOverridesMu sync.RWMutex
	holidayOverrides   map[string]HolidayOverride
	yearAlmanacCache   sync.Map // map[int][]AlmanacEvent
	rangeAlmanacCache  sync.Map // map[string][]AlmanacEvent
)

// SetHolidayOverrides replaces the runtime statutory holiday overrides table
// and clears all cached almanac slices so subsequent reads reflect the update.
func SetHolidayOverrides(overrides map[string]HolidayOverride) {
	cp := make(map[string]HolidayOverride, len(overrides))
	for dateStr, ov := range overrides {
		if dateStr == "" || (ov.Kind != "off" && ov.Kind != "work") {
			continue
		}
		cp[dateStr] = ov
	}
	holidayOverridesMu.Lock()
	holidayOverrides = cp
	clearSyncMap(&yearAlmanacCache)
	clearSyncMap(&rangeAlmanacCache)
	holidayOverridesMu.Unlock()
}

func clearSyncMap(m *sync.Map) {
	m.Range(func(k, _ any) bool {
		m.Delete(k)
		return true
	})
}

// CalendarMetaFor returns full lunar, solar term, festival, and statutory holiday metadata for t.
func CalendarMetaFor(t time.Time) CalendarMeta {
	solar := calendar.NewSolar(t.Year(), int(t.Month()), t.Day(), t.Hour(), t.Minute(), t.Second())
	lunar := solar.GetLunar()

	day := lunar.GetDayInChinese()
	if day == "初一" {
		day = lunar.GetMonthInChinese() + "月"
	}

	solarTerm := lunar.GetJieQi()
	festival := pickMajorFestival(lunar.GetFestivals(), majorLunarFestivals)
	if festival == "" {
		festival = pickMajorFestival(solar.GetFestivals(), majorSolarFestivals)
	}
	if festival == "" && solarTerm == "清明" {
		festival = "清明节"
	}
	if festival == "" {
		if v := firstFestival(lunar.GetFestivals()); v != "" {
			festival = normalizeFestivalTitle(v)
		} else if v := firstFestival(solar.GetFestivals()); v != "" {
			festival = normalizeFestivalTitle(v)
		}
	}

	holidayName, holidayKind := statutoryHoliday(t.Year(), int(t.Month()), t.Day())
	return CalendarMeta{
		LunarLabel:  fmt.Sprintf("农历%s月%s", lunar.GetMonthInChinese(), lunar.GetDayInChinese()),
		LunarDay:    day,
		SolarTerm:   solarTerm,
		Festival:    festival,
		HolidayName: holidayName,
		HolidayKind: holidayKind,
	}
}

// YearAlmanacEvents returns the 24 solar terms and major festivals from
// (year-1)-12-15 through year-12-31, cached in memory per year.
func YearAlmanacEvents(year int) []AlmanacEvent {
	if cached, ok := yearAlmanacCache.Load(year); ok {
		return cloneAlmanacEvents(cached.([]AlmanacEvent))
	}

	holidayOverridesMu.RLock()
	defer holidayOverridesMu.RUnlock()
	if cached, ok := yearAlmanacCache.Load(year); ok {
		return cloneAlmanacEvents(cached.([]AlmanacEvent))
	}

	events := buildAlmanacRangeLocked(
		calendar.NewSolarFromYmd(year-1, 12, 15),
		fmt.Sprintf("%04d-12-31", year),
	)
	yearAlmanacCache.Store(year, events)
	return cloneAlmanacEvents(events)
}

// RangeAlmanacEvents returns the 24 solar terms and major festivals covering
// fromYear-01-01 through toYear-12-31, cached in memory per year range.
func RangeAlmanacEvents(fromYear, toYear int) []AlmanacEvent {
	if toYear < fromYear {
		return []AlmanacEvent{}
	}
	cacheKey := fmt.Sprintf("%d-%d", fromYear, toYear)
	if cached, ok := rangeAlmanacCache.Load(cacheKey); ok {
		return cloneAlmanacEvents(cached.([]AlmanacEvent))
	}

	holidayOverridesMu.RLock()
	defer holidayOverridesMu.RUnlock()
	if cached, ok := rangeAlmanacCache.Load(cacheKey); ok {
		return cloneAlmanacEvents(cached.([]AlmanacEvent))
	}

	events := buildAlmanacRangeLocked(
		calendar.NewSolarFromYmd(fromYear, 1, 1),
		fmt.Sprintf("%04d-12-31", toYear),
	)
	rangeAlmanacCache.Store(cacheKey, events)
	return cloneAlmanacEvents(events)
}

func buildAlmanacRangeLocked(start *calendar.Solar, endYMD string) []AlmanacEvent {
	events := make([]AlmanacEvent, 0, 40)
	seen := make(map[string]struct{}, 48)
	add := func(ev AlmanacEvent) {
		key := ev.Date + "|" + ev.Title
		if _, dup := seen[key]; dup {
			return
		}
		seen[key] = struct{}{}
		events = append(events, ev)
	}

	for solar := start; solar.ToYmd() <= endYMD; solar = solar.Next(1, false) {
		dateStr := solar.ToYmd()
		lunar := solar.GetLunar()
		_, holidayKind := statutoryHolidayLocked(solar.GetYear(), solar.GetMonth(), solar.GetDay())

		solarTerm := lunar.GetJieQi()
		if solarTerm != "" {
			add(AlmanacEvent{
				Date:        dateStr,
				Title:       solarTerm,
				Kind:        "solar_term",
				HolidayKind: holidayKind,
			})
		}

		for _, title := range collectMajorFestivals(lunar.GetFestivals(), majorLunarFestivals) {
			if solarTerm == "清明" && (title == "清明" || title == "清明节") {
				continue
			}
			add(AlmanacEvent{
				Date:        dateStr,
				Title:       title,
				Kind:        "festival",
				HolidayKind: holidayKind,
			})
		}
		for _, title := range collectMajorFestivals(solar.GetFestivals(), majorSolarFestivals) {
			if solarTerm == "清明" && (title == "清明" || title == "清明节") {
				continue
			}
			add(AlmanacEvent{
				Date:        dateStr,
				Title:       title,
				Kind:        "festival",
				HolidayKind: holidayKind,
			})
		}
	}
	return events
}

func cloneAlmanacEvents(src []AlmanacEvent) []AlmanacEvent {
	out := make([]AlmanacEvent, len(src))
	copy(out, src)
	return out
}

func statutoryHoliday(year, month, day int) (name, kind string) {
	holidayOverridesMu.RLock()
	name, kind = statutoryHolidayLocked(year, month, day)
	holidayOverridesMu.RUnlock()
	return name, kind
}

func statutoryHolidayLocked(year, month, day int) (name, kind string) {
	if len(holidayOverrides) > 0 {
		key := fmt.Sprintf("%04d-%02d-%02d", year, month, day)
		if ov, ok := holidayOverrides[key]; ok {
			return ov.Name, ov.Kind
		}
	}
	h := HolidayUtil.GetHolidayByYmd(year, month, day)
	if h == nil {
		return "", ""
	}
	if h.IsWork() {
		return h.GetName(), "work"
	}
	return h.GetName(), "off"
}

func normalizeFestivalTitle(name string) string {
	if name == "元旦节" {
		return "元旦"
	}
	return name
}

func pickMajorFestival(l *list.List, allow map[string]string) string {
	if l == nil {
		return ""
	}
	for e := l.Front(); e != nil; e = e.Next() {
		s, ok := e.Value.(string)
		if !ok {
			continue
		}
		if title, match := allow[s]; match {
			return title
		}
	}
	return ""
}

func collectMajorFestivals(l *list.List, allow map[string]string) []string {
	if l == nil {
		return nil
	}
	var out []string
	for e := l.Front(); e != nil; e = e.Next() {
		s, ok := e.Value.(string)
		if !ok {
			continue
		}
		if title, match := allow[s]; match {
			out = append(out, title)
		}
	}
	return out
}

func firstFestival(l *list.List) string {
	if l == nil {
		return ""
	}
	if e := l.Front(); e != nil {
		if s, ok := e.Value.(string); ok {
			return s
		}
	}
	return ""
}

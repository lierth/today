package frame

import (
	"testing"
	"time"
)

// Expected values come from the Hong Kong Observatory's Gregorian-Lunar
// conversion tables (https://www.hko.gov.hk/en/gts/time/conversion.htm) and
// the Purple Mountain Observatory almanac; each case names the page it was
// checked against.
func TestLunarForFixtures(t *testing.T) {
	cases := []struct {
		name  string
		date  [3]int
		label string
		tag   string
	}{
		// HKO 2025 table: 2025-07-25 is the first day of leap month 6.
		{"leap month", [3]int{2025, 7, 25}, "农历闰六月初一", ""},
		// HKO 2026 table: Spring Festival is 2026-02-17; the day before is New Year's Eve.
		{"spring festival", [3]int{2026, 2, 17}, "农历正月初一", "春节"},
		{"new year's eve", [3]int{2026, 2, 16}, "农历腊月廿九", "除夕"},
		// 2026 Minor Snow falls on 2026-11-22 (Purple Mountain almanac).
		{"solar term", [3]int{2026, 11, 22}, "农历十月十四", "小雪"},
		// HKO 2024 table: 2024-02-09 is New Year's Eve (lunar year ends on day 30).
		{"lunar new year 2024 eve", [3]int{2024, 2, 9}, "农历腊月三十", "除夕"},
		// Ordinary day: no tag.
		{"plain day", [3]int{2026, 11, 17}, "农历十月初九", ""},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got := LunarFor(date(c.date))
			if got.Label != c.label {
				t.Fatalf("label: got %q want %q", got.Label, c.label)
			}
			if got.Tag != c.tag {
				t.Fatalf("tag: got %q want %q", got.Tag, c.tag)
			}
		})
	}
}

func date(d [3]int) (t time.Time) {
	return time.Date(d[0], time.Month(d[1]), d[2], 9, 0, 0, 0, time.UTC)
}

func TestCalendarMetaFor(t *testing.T) {
	cases := []struct {
		name        string
		date        [3]int
		lunarDay    string
		solarTerm   string
		festival    string
		holidayName string
		holidayKind string
	}{
		{"new year 2027", [3]int{2027, 1, 1}, "廿四", "", "元旦", "元旦节", "off"},
		{"minor cold 2027", [3]int{2027, 1, 5}, "廿八", "小寒", "", "", ""},
		{"start of spring 2027", [3]int{2027, 2, 4}, "廿八", "立春", "", "", ""},
		{"spring festival 2027", [3]int{2027, 2, 6}, "正月", "", "春节", "春节", "off"},
		{"qingming 2027", [3]int{2027, 4, 5}, "廿九", "清明", "清明节", "清明节", "off"},
		{"workday makeup 2026", [3]int{2026, 2, 28}, "十二", "", "", "春节", "work"},
		{"workday makeup 2027", [3]int{2027, 5, 8}, "初三", "", "", "劳动节", "work"},
		{"leap month first day", [3]int{2025, 7, 25}, "闰六月", "", "", "", ""},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got := CalendarMetaFor(date(c.date))
			if got.LunarDay != c.lunarDay {
				t.Fatalf("LunarDay: got %q want %q", got.LunarDay, c.lunarDay)
			}
			if got.SolarTerm != c.solarTerm {
				t.Fatalf("SolarTerm: got %q want %q", got.SolarTerm, c.solarTerm)
			}
			if got.Festival != c.festival {
				t.Fatalf("Festival: got %q want %q", got.Festival, c.festival)
			}
			if got.HolidayName != c.holidayName {
				t.Fatalf("HolidayName: got %q want %q", got.HolidayName, c.holidayName)
			}
			if got.HolidayKind != c.holidayKind {
				t.Fatalf("HolidayKind: got %q want %q", got.HolidayKind, c.holidayKind)
			}
		})
	}
}

func TestYearAlmanacEvents2027(t *testing.T) {
	events := YearAlmanacEvents(2027)
	if len(events) == 0 {
		t.Fatal("expected non-empty almanac events")
	}

	seen := make(map[string]bool, len(events))
	solarTerms2027 := 0
	qingmingCount := 0
	hasPrevSolstice := false
	hasNewYear := false
	hasSpring := false
	hasNational := false
	for _, ev := range events {
		if ev.Date < "2026-12-15" || ev.Date > "2027-12-31" {
			t.Fatalf("event out of range: %+v", ev)
		}
		key := ev.Date + "|" + ev.Title
		if seen[key] {
			t.Fatalf("duplicate event: %+v", ev)
		}
		seen[key] = true

		if ev.Kind == "solar_term" && ev.Date >= "2027-01-01" && ev.Date <= "2027-12-31" {
			solarTerms2027++
		}
		if ev.Date == "2027-04-05" {
			qingmingCount++
			if ev.HolidayKind != "off" {
				t.Fatalf("qingming should carry holiday_kind=off: %+v", ev)
			}
		}
		if ev.Date == "2026-12-22" && ev.Title == "冬至" && ev.Kind == "solar_term" {
			hasPrevSolstice = true
		}
		if ev.Date == "2027-01-01" && ev.Title == "元旦" && ev.HolidayKind == "off" {
			hasNewYear = true
		}
		if ev.Date == "2027-02-06" && ev.Title == "春节" && ev.HolidayKind == "off" {
			hasSpring = true
		}
		if ev.Date == "2027-10-01" && ev.Title == "国庆节" && ev.HolidayKind == "off" {
			hasNational = true
		}
	}
	if solarTerms2027 != 24 {
		t.Fatalf("2027 solar terms = %d, want 24", solarTerms2027)
	}
	if qingmingCount != 1 {
		t.Fatalf("qingming entries = %d, want 1", qingmingCount)
	}
	if !hasPrevSolstice || !hasNewYear || !hasSpring || !hasNational {
		t.Fatalf("missing key events: solstice=%v newYear=%v spring=%v national=%v",
			hasPrevSolstice, hasNewYear, hasSpring, hasNational)
	}

	// Returned slice must be isolated from the cached slice.
	events[0].Title = "mutated"
	again := YearAlmanacEvents(2027)
	if again[0].Title == "mutated" {
		t.Fatal("cache was mutated by caller")
	}
}

func TestHolidayOverridesAndCacheInvalidation(t *testing.T) {
	t.Cleanup(func() { SetHolidayOverrides(nil) })

	// Prime cache for 2028 before setting overrides.
	before := RangeAlmanacEvents(2028, 2028)
	var beforeNY *AlmanacEvent
	for i := range before {
		if before[i].Date == "2028-01-01" {
			beforeNY = &before[i]
			break
		}
	}
	if beforeNY == nil || beforeNY.HolidayKind != "" {
		t.Fatalf("expected 2028-01-01 to have no built-in holiday kind, got %+v", beforeNY)
	}

	SetHolidayOverrides(map[string]HolidayOverride{
		"2028-01-01": {Name: "元旦", Kind: "off"},
		"2028-01-08": {Name: "元旦", Kind: "work"},
		"2028-01-09": {Name: "无效", Kind: "invalid"},
	})

	nyMeta := CalendarMetaFor(date([3]int{2028, 1, 1}))
	if nyMeta.HolidayName != "元旦" || nyMeta.HolidayKind != "off" {
		t.Fatalf("override 2028-01-01 meta = %+v", nyMeta)
	}
	workMeta := CalendarMetaFor(date([3]int{2028, 1, 8}))
	if workMeta.HolidayName != "元旦" || workMeta.HolidayKind != "work" {
		t.Fatalf("override 2028-01-08 meta = %+v", workMeta)
	}
	badMeta := CalendarMetaFor(date([3]int{2028, 1, 9}))
	if badMeta.HolidayKind != "" {
		t.Fatalf("invalid kind should be ignored, got %+v", badMeta)
	}

	after := RangeAlmanacEvents(2028, 2028)
	found := false
	for _, ev := range after {
		if ev.Date == "2028-01-01" && ev.HolidayKind == "off" {
			found = true
			break
		}
	}
	if !found {
		t.Fatal("expected cached range almanac to be invalidated and include 2028-01-01 holiday_kind=off")
	}

	// Clearing overrides restores built-in fallback.
	SetHolidayOverrides(nil)
	cleared := CalendarMetaFor(date([3]int{2028, 1, 1}))
	if cleared.HolidayKind != "" {
		t.Fatalf("expected cleared override to fall back, got %+v", cleared)
	}
}

func TestRangeAlmanacEvents3Years(t *testing.T) {
	events := RangeAlmanacEvents(2026, 2028)
	if len(events) == 0 {
		t.Fatal("expected non-empty 3-year almanac events")
	}

	solarByYear := map[string]int{}
	festByYear := map[string]int{}
	prevDate := ""
	for _, ev := range events {
		if ev.Date < "2026-01-01" || ev.Date > "2028-12-31" {
			t.Fatalf("event out of 3y range: %+v", ev)
		}
		if prevDate != "" && ev.Date < prevDate {
			t.Fatalf("events not sorted ascending: %s before %s", ev.Date, prevDate)
		}
		prevDate = ev.Date
		yr := ev.Date[:4]
		switch ev.Kind {
		case "solar_term":
			solarByYear[yr]++
		case "festival":
			festByYear[yr]++
		}
	}
	for _, yr := range []string{"2026", "2027", "2028"} {
		if solarByYear[yr] != 24 {
			t.Fatalf("year %s solar terms = %d, want 24", yr, solarByYear[yr])
		}
		if festByYear[yr] < 8 {
			t.Fatalf("year %s festivals = %d, want >= 8", yr, festByYear[yr])
		}
	}

	// Returned slice must be isolated from cached slice.
	events[0].Title = "mutated"
	again := RangeAlmanacEvents(2026, 2028)
	if again[0].Title == "mutated" {
		t.Fatal("3y cache was mutated by caller")
	}
}

func TestNextHolidayBreak(t *testing.T) {
	t.Cleanup(func() { SetHolidayOverrides(nil) })

	// Before New Year 2027 (2027-01-01..2027-01-03).
	before := NextHolidayBreak(date([3]int{2026, 12, 29}))
	if before == nil || before.Name != "元旦" || before.StartDate != "2027-01-01" || before.EndDate != "2027-01-03" || before.DaysCount != 3 || before.DaysUntil != 3 || before.Active {
		t.Fatalf("before break = %+v", before)
	}

	// Inside break on day 2: merges backward and forward to report full 3-day break.
	during := NextHolidayBreak(date([3]int{2027, 1, 2}))
	if during == nil || during.StartDate != "2027-01-01" || during.EndDate != "2027-01-03" || during.DaysCount != 3 || during.DaysUntil != 0 || !during.Active {
		t.Fatalf("during break = %+v", during)
	}

	// Runtime override in 2028 is picked up automatically.
	SetHolidayOverrides(map[string]HolidayOverride{
		"2028-01-01": {Name: "元旦", Kind: "off"},
		"2028-01-02": {Name: "元旦", Kind: "off"},
	})
	ov := NextHolidayBreak(date([3]int{2027, 12, 30}))
	if ov == nil || ov.Name != "元旦" || ov.StartDate != "2028-01-01" || ov.EndDate != "2028-01-02" || ov.DaysCount != 2 || ov.DaysUntil != 2 || ov.Active {
		t.Fatalf("override break = %+v", ov)
	}
}

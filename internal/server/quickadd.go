package server

import (
	"slices"
	"strings"
	"time"
	"unicode"
)

// QuickAdd is what the parser understood. Empty fields mean "not mentioned";
// the caller keeps its own defaults for those.
type QuickAdd struct {
	Title     string
	Date      string // yyyy-mm-dd, local to the person
	Time      string // HH:MM
	RRule     string
	Category  string // matched against existing category names
	Priority  int    // 0..3 (3=high, 2=medium, 1=low)
	Important bool
	Urgent    bool
	// Fragments are the pieces the title no longer contains, in the order they
	// appeared. The quick-add field draws them as chips and removes a chip by
	// deleting its text, so the exact slice matters: re-parsing cannot recover
	// it, because "10:30" and spoken half-past-ten both become the same clock time.
	Fragments []Fragment
}

// Fragment is one recognized piece of a quick-add line.
type Fragment struct {
	// Kind is "date", "time", "repeat", "category" or "priority".
	Kind string
	// Text is the slice of the input it stands for, verbatim.
	Text string
}

// span is one recognized fragment: a byte range in the input.
type span struct{ start, end int }

func (s span) len() int { return s.end - s.start }

// ParseQuickAdd pulls a date, a clock time and a repeat rule out of one line
// of natural Chinese and leaves the rest as the title. It is a pure function:
// `now` and `loc` decide what "tomorrow" means, so it is testable without a clock
// or a database.
//
// Rules, in the order they apply:
//
//   - A repeat phrase wins over a bare weekday: a weekly Mon/Wed/Fri rule repeats,
//     while a single Monday phrase only means next Monday.
//   - Weekdays are Monday-based relative to now's week: Wednesday on a Wednesday
//     is today, Monday on a Wednesday is next Monday, and "this Friday"/"next Monday"
//     pin the week explicitly. A weekday already past in the current week (Monday
//     on a Wednesday) is read as next week, never as a past date.
//   - A bare clock time is 24-hour: bare 3 is 03:00, 3 pm is 15:00, and 8 pm is
//     20:00. Guessing "the coming 3" would silently move an
//     early appointment, so the parser does not.
//   - "Submit report by Friday" is a deadline, not a schedule: a weekday directly
//     followed by a "before/by" marker does not become a repeat rule and the phrase stays
//     in the title. The date is still understood.
//   - Every recognized fragment is removed from the title.
//
// periodDefaults are the clock times a period word alone stands for
// (e.g., an evening phrase with no digits). A person who writes "evening" means
// later in the day, and leaving the time empty would put the item at the top of
// the day, where the board shows it first thing in the morning. The values are
// the middle of each period, not its edge: 8 pm is evening, 5 pm is not.
var periodDefaults = map[string]string{
	"凌晨": "05:00",
	"早上": "08:00",
	"上午": "09:00",
	"中午": "12:00",
	"下午": "15:00",
	"傍晚": "18:00",
	"晚上": "20:00",
	"夜里": "21:00",
}

func ParseQuickAdd(text string, now time.Time, loc *time.Location) QuickAdd {
	if loc == nil {
		loc = time.Local
	}
	now = now.In(loc)
	input := strings.TrimSpace(text)
	out := QuickAdd{}
	if input == "" {
		return out
	}

	var spans []span
	// Repeat first: it may consume the weekdays a date phrase would use.
	if rule, sp, ok := matchRepeat(input); ok {
		out.RRule = rule
		spans = append(spans, sp)
		out.Fragments = append(out.Fragments, Fragment{Kind: "repeat", Text: input[sp.start:sp.end]})
	}
	if d, sp, ok := matchDate(input, now); ok {
		if !overlaps(spans, sp) {
			out.Date = d
			spans = append(spans, sp)
			out.Fragments = append(out.Fragments, Fragment{Kind: "date", Text: input[sp.start:sp.end]})
		}
	}
	if c, sp, ok := matchClock(input, spans); ok {
		if !overlaps(spans, sp) {
			out.Time = c
			spans = append(spans, sp)
			out.Fragments = append(out.Fragments, Fragment{Kind: "time", Text: input[sp.start:sp.end]})
		}
	} else if p, sp, ok := matchPeriod(input); ok && !overlaps(spans, sp) {
		// A period word with no digits after it ("evening call mom") is an
		// evening item, not an untimed one. The default is a documented
		// constant (periodDefaults) so the chip shows the period word and the
		// time is still sane if the person disagrees.
		out.Time = periodDefaults[p]
		spans = append(spans, sp)
		out.Fragments = append(out.Fragments, Fragment{Kind: "time", Text: input[sp.start:sp.end]})
	}
	if cat, sp, ok := matchCategoryToken(input, spans); ok {
		out.Category = cat
		spans = append(spans, sp)
		out.Fragments = append(out.Fragments, Fragment{Kind: "category", Text: input[sp.start:sp.end]})
	}
	for _, tok := range matchPriorityTokens(input, spans) {
		spans = append(spans, tok.sp)
		out.Fragments = append(out.Fragments, Fragment{Kind: "priority", Text: input[tok.sp.start:tok.sp.end]})
		switch tok.label {
		case "高":
			out.Priority = 3
			out.Important = true
			out.Urgent = true
		case "中":
			if out.Priority < 2 {
				out.Priority = 2
			}
			out.Important = true
		case "低":
			if out.Priority == 0 {
				out.Priority = 1
			}
		case "重要":
			out.Important = true
			if out.Priority < 2 {
				out.Priority = 2
			}
		case "紧急":
			out.Urgent = true
			if out.Priority < 1 {
				out.Priority = 1
			}
		}
	}

	out.Title = stripSpans(input, spans)
	if out.Title == "" {
		// The whole line was fragments (e.g. "tomorrow 10:00"): nothing names the item,
		// so the caller keeps the raw text as the title.
		out.Title = input
	}
	return out
}

type priorityMatch struct {
	label string
	sp    span
}

func isTokenBoundary(r rune) bool {
	return unicode.IsSpace(r) || r == ',' || r == '，' || r == '、' || r == ';' || r == '；'
}

// matchCategoryToken matches the first "#category" token not overlapping existing spans.
func matchCategoryToken(s string, existing []span) (string, span, bool) {
	for i := 0; i < len(s); {
		r := rune(s[i])
		if r == '#' {
			// Require start of string or whitespace/punctuation before '#' so URLs
			// like example.com#anchor are ignored.
			if i > 0 {
				prev := []rune(s[:i])
				if !isTokenBoundary(prev[len(prev)-1]) {
					i++
					continue
				}
			}
			end := i + 1
			count := 0
			for end < len(s) {
				rr := rune(s[end])
				if rr >= 0x80 {
					var size int
					for _, cr := range s[end:] {
						rr = cr
						size = len(string(cr))
						break
					}
					if isTokenBoundary(rr) {
						break
					}
					end += size
				} else {
					if isTokenBoundary(rr) || rr == '#' || rr == '!' {
						break
					}
					end++
				}
				count++
			}
			name := strings.TrimSpace(s[i+1 : end])
			sp := span{start: i, end: end}
			if count > 0 && count <= 24 && name != "" && !overlaps(existing, sp) {
				return name, sp, true
			}
			i = end
			continue
		}
		var size int
		for _, cr := range s[i:] {
			size = len(string(cr))
			break
		}
		i += size
	}
	return "", span{}, false
}

// matchPriorityTokens matches !high / !medium / !low / !important / !urgent tokens (ASCII or full-width bang).
func matchPriorityTokens(s string, existing []span) []priorityMatch {
	keywords := []string{"重要", "紧急", "高", "中", "低"}
	var out []priorityMatch
	used := slices.Clone(existing)
	for i := 0; i < len(s); {
		bangLen := 0
		if s[i] == '!' {
			bangLen = 1
		} else if strings.HasPrefix(s[i:], "！") {
			bangLen = len("！")
		}
		if bangLen > 0 {
			if i > 0 {
				prev := []rune(s[:i])
				if !isTokenBoundary(prev[len(prev)-1]) {
					i += bangLen
					continue
				}
			}
			rest := s[i+bangLen:]
			matched := false
			for _, kw := range keywords {
				if strings.HasPrefix(rest, kw) {
					end := i + bangLen + len(kw)
					if end < len(s) {
						var next rune
						for _, cr := range s[end:] {
							next = cr
							break
						}
						if !isTokenBoundary(next) {
							continue
						}
					}
					sp := span{start: i, end: end}
					if !overlaps(used, sp) {
						out = append(out, priorityMatch{label: kw, sp: sp})
						used = append(used, sp)
						i = end
						matched = true
						break
					}
				}
			}
			if matched {
				continue
			}
			i += bangLen
			continue
		}
		var size int
		for _, cr := range s[i:] {
			size = len(string(cr))
			break
		}
		i += size
	}
	return out
}

func overlaps(spans []span, s span) bool {
	for _, other := range spans {
		if s.start < other.end && other.start < s.end {
			return true
		}
	}
	return false
}

// stripSpans removes every span and collapses the whitespace left behind.
func stripSpans(s string, spans []span) string {
	if len(spans) == 0 {
		return strings.TrimSpace(s)
	}
	// Sort by start; the recognizers produce at most three.
	for i := 1; i < len(spans); i++ {
		for j := i; j > 0 && spans[j-1].start > spans[j].start; j-- {
			spans[j-1], spans[j] = spans[j], spans[j-1]
		}
	}
	var b strings.Builder
	last := 0
	for _, sp := range spans {
		if sp.len() <= 0 {
			continue // a kept phrase (a deadline) consumes nothing
		}
		if sp.start > last {
			b.WriteString(s[last:sp.start])
		}
		b.WriteByte(' ')
		last = sp.end
	}
	if last < len(s) {
		b.WriteString(s[last:])
	}
	out := strings.Join(strings.Fields(b.String()), " ")
	return strings.Trim(out, " ,，、·-")
}

// matchRepeat recognizes daily, weekday, weekly-by-day, and monthly-day phrases.
// It returns the RRULE and the fragment.
func matchRepeat(s string) (string, span, bool) {
	if i := strings.Index(s, "每天"); i >= 0 {
		return "FREQ=DAILY", span{i, i + len("每天")}, true
	}
	if i := strings.Index(s, "每日"); i >= 0 {
		return "FREQ=DAILY", span{i, i + len("每日")}, true
	}
	for _, word := range []string{"每个工作日", "工作日"} {
		i := strings.Index(s, word)
		if i < 0 {
			continue
		}
		// "Write daily work report" contains the "workday" substring but is a
		// title; the phrase only counts as its own word, i.e. not glued to a
		// Han character on either side.
		if i > 0 && isHanRune(lastRune(s[:i])) {
			continue
		}
		if end := i + len(word); end < len(s) && isHanRune(firstRune(s[end:])) {
			continue
		}
		return "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR", span{i, i + len(word)}, true
	}
	if i := strings.Index(s, "每月"); i >= 0 {
		rest := s[i+len("每月"):]
		if n, used := leadingInt(rest); used > 0 && n >= 1 && n <= 31 {
			end := i + len("每月") + used
			for _, suffix := range []string{"号", "日"} {
				if strings.HasPrefix(s[end:], suffix) {
					end += len(suffix)
					break
				}
			}
			return "FREQ=MONTHLY;BYMONTHDAY=" + itoa(n), span{i, end}, true
		}
		// Monthly with no day: the anchor's day of month, which the RRULE
		// spelling FREQ=MONTHLY already means.
		return "FREQ=MONTHLY", span{i, i + len("每月")}, true
	}
	if i := strings.Index(s, "每周"); i >= 0 {
		tokens, used := takeWeekdays(s[i+len("每周"):])
		if len(tokens) > 0 {
			rule := "FREQ=WEEKLY;BYDAY=" + strings.Join(tokens, ",")
			return rule, span{i, i + len("每周") + used}, true
		}
	}
	// Every N weeks (e.g. biweekly / every 2 weeks)
	if i := strings.Index(s, "每"); i >= 0 {
		rest := s[i+len("每"):]
		interval, used := 0, 0
		if n, u := leadingInt(rest); u > 0 {
			interval, used = n, u
		} else {
			switch {
			case strings.HasPrefix(rest, "两"):
				interval, used = 2, len("两")
			case strings.HasPrefix(rest, "三"):
				interval, used = 3, len("三")
			}
		}
		if interval >= 2 && strings.HasPrefix(rest[used:], "周") {
			end := i + len("每") + used + len("周")
			days, dUsed := takeWeekdays(s[end:])
			end += dUsed
			rule := "FREQ=WEEKLY;INTERVAL=" + itoa(interval)
			if len(days) > 0 {
				rule += ";BYDAY=" + strings.Join(days, ",")
			}
			return rule, span{i, end}, true
		}
	}
	return matchRepeatEN(s)
}

func isASCIIWordBoundary(s string, start, end int) bool {
	if start > 0 {
		r := lastRune(s[:start])
		if unicode.IsLetter(r) || unicode.IsDigit(r) || r == '_' {
			return false
		}
	}
	if end < len(s) {
		r := firstRune(s[end:])
		if unicode.IsLetter(r) || unicode.IsDigit(r) || r == '_' {
			return false
		}
	}
	return true
}

func matchRepeatEN(s string) (string, span, bool) {
	lower := strings.ToLower(s)
	// Fixed English recurrence phrases (longest first).
	fixed := []struct {
		phrase string
		rule   string
	}{
		{"every weekday", "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR"},
		{"every weekend", "FREQ=WEEKLY;BYDAY=SA,SU"},
		{"every day", "FREQ=DAILY"},
		{"weekdays", "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR"},
		{"weekends", "FREQ=WEEKLY;BYDAY=SA,SU"},
		{"daily", "FREQ=DAILY"},
	}
	for _, f := range fixed {
		if i := strings.Index(lower, f.phrase); i >= 0 && isASCIIWordBoundary(lower, i, i+len(f.phrase)) {
			return f.rule, span{i, i + len(f.phrase)}, true
		}
	}
	// "every monday" / "every mon" .. "every sunday" / "every sun"
	days := []struct {
		name  string
		token string
	}{
		{"monday", "MO"}, {"mon", "MO"},
		{"tuesday", "TU"}, {"tue", "TU"},
		{"wednesday", "WE"}, {"wed", "WE"},
		{"thursday", "TH"}, {"thu", "TH"},
		{"friday", "FR"}, {"fri", "FR"},
		{"saturday", "SA"}, {"sat", "SA"},
		{"sunday", "SU"}, {"sun", "SU"},
	}
	for offset := 0; offset < len(lower); {
		idx := strings.Index(lower[offset:], "every ")
		if idx < 0 {
			break
		}
		start := offset + idx
		if !isASCIIWordBoundary(lower, start, start+len("every")) {
			offset = start + 1
			continue
		}
		rest := lower[start+len("every "):]
		trimmedLead := 0
		for trimmedLead < len(rest) && rest[trimmedLead] == ' ' {
			trimmedLead++
		}
		rest = rest[trimmedLead:]
		for _, d := range days {
			if strings.HasPrefix(rest, d.name) {
				end := start + len("every ") + trimmedLead + len(d.name)
				if isASCIIWordBoundary(lower, start, end) {
					return "FREQ=WEEKLY;BYDAY=" + d.token, span{start, end}, true
				}
			}
		}
		offset = start + 1
	}
	return "", span{}, false
}

// weekdayIndex maps Chinese weekday characters (Mon..Sun) to Monday=0 .. Sunday=6.
var weekdayIndex = map[rune]int{
	'一': 0, '二': 1, '三': 2, '四': 3, '五': 4, '六': 5, '日': 6, '天': 6,
}

var weekdayTokens = []string{"MO", "TU", "WE", "TH", "FR", "SA", "SU"}

// takeWeekdays reads a run of weekday characters (optionally separated by
// pauses or commas) and returns the RRULE tokens in Monday-first order with the
// bytes consumed.
func takeWeekdays(s string) ([]string, int) {
	seen := map[int]bool{}
	used := 0
	for _, r := range s {
		if idx, ok := weekdayIndex[r]; ok {
			seen[idx] = true
			used += len(string(r))
			continue
		}
		if r == '、' || r == ',' || r == '，' || r == ' ' {
			used += len(string(r))
			continue
		}
		break
	}
	if used == 0 {
		return nil, 0
	}
	out := make([]string, 0, len(seen))
	for i := range 7 {
		if seen[i] {
			out = append(out, weekdayTokens[i])
		}
	}
	return out, used
}

func pastDateBoundary(rest string) bool {
	if rest == "" || unicode.IsSpace(firstRune(rest)) {
		return true
	}
	if _, sp, ok := matchClock(rest, nil); ok && sp.start == 0 {
		return true
	}
	_, sp, ok := matchPeriod(rest)
	return ok && sp.start == 0
}

// matchDate recognizes relative days (day before yesterday through +3 days),
// bare/prefixed weekdays, month-day, and bare day-of-month phrases. A weekday
// already in the past of this week means next week.
func matchDate(s string, now time.Time) (string, span, bool) {
	for _, c := range []struct {
		word string
		add  int
	}{{"大后天", 3}, {"后天", 2}, {"明天", 1}, {"明日", 1}, {"今天", 0}, {"今日", 0}, {"昨天", -1}, {"前天", -2}} {
		if i := strings.Index(s, c.word); i >= 0 {
			// Backdating is explicit: keep phrases like "sort yesterday's notes" and "yesterday's receipt" intact.
			if c.add < 0 && (i != 0 || !pastDateBoundary(s[len(c.word):])) {
				continue
			}
			d := now.AddDate(0, 0, c.add)
			return d.Format("2006-01-02"), span{i, i + len(c.word)}, true
		}
	}
	// Bare "next week" means next Monday; "weekend" / "this weekend" mean this
	// Saturday. They come before the prefixed forms so the longer phrases win,
	// and before the repeat matcher's weekdays are consulted (this runs after it).
	for _, c := range []struct {
		word string
		day  int // Monday=0
		week int
	}{
		{"下个周末", 5, 1}, {"下周末", 5, 1}, {"下个星期", 0, 1}, {"下星期", 0, 1},
		{"这个周末", 5, 0}, {"本周末", 5, 0}, {"这周末", 5, 0},
		{"下个星期天", 6, 1}, {"下周日", 6, 1}, {"下个周日", 6, 1},
	} {
		if i := strings.Index(s, c.word); i >= 0 {
			return weekDate(now, c.day, c.week), span{i, i + len(c.word)}, true
		}
	}
	// Prefixed weekdays ("next/this week X"), then bare weekdays.
	for _, prefix := range []struct {
		word   string
		offset int
	}{{"下周", 1}, {"本周", 0}, {"这周", 0}} {
		if i := strings.Index(s, prefix.word); i >= 0 {
			days, used := takeWeekdays(s[i+len(prefix.word):])
			if len(days) > 0 && used > 0 {
				// "Next Monday" is the next calendar week's Monday. A multi-day run
				// keeps the first listed day as the item's date (one item has one
				// date); the rest of the run is removed with it.
				wd := weekdayIndex[weekdayRune(days[0])]
				d := weekDate(now, wd, prefix.offset)
				return d, span{i, i + len(prefix.word) + used}, true
			}
		}
	}
	// A bare "next week" (nothing after it) is still a date: next Monday. This is
	// what a person types for "sometime early next week".
	if i := strings.Index(s, "下周"); i >= 0 {
		if end := i + len("下周"); end >= len(s) || !isHanRune(firstRune(s[end:])) {
			return weekDate(now, 0, 1), span{i, end}, true
		}
	}
	// Bare "weekend" / "this weekend": this Saturday, the next one still ahead of now.
	if i := strings.Index(s, "周末"); i >= 0 && (i == 0 || !isHanRune(lastRune(s[:i]))) {
		return weekDate(now, 5, 0), span{i, i + len("周末")}, true
	}
	for _, word := range []string{"星期", "周"} {
		if i := strings.Index(s, word); i >= 0 {
			if word == "周" && i > 0 && strings.ContainsRune("下本这", rune(s[i-1])) {
				continue // already handled (or a phrase we do not know)
			}
			days, used := takeWeekdays(s[i+len(word):])
			if len(days) == 1 && used > 0 {
				end := i + len(word) + used
				// "Submit report by Friday" is a deadline: the weekday becomes
				// the date, but the phrase (including "before") stays in the
				// title so the person still reads the sentence they typed.
				if strings.HasPrefix(s[end:], "前") {
					wd := weekdayIndex[weekdayRune(days[0])]
					return weekDate(now, wd, 0), span{end, end}, true
				}
				wd := weekdayIndex[weekdayRune(days[0])]
				return weekDate(now, wd, 0), span{i, end}, true
			}
		}
	}
	// Explicit month and day (e.g. Nov 20)
	if m, d, sp, ok := scanMonthDay(s); ok {
		year := now.Year()
		candidate := time.Date(year, time.Month(m), d, 0, 0, 0, 0, now.Location())
		if candidate.Before(now.AddDate(0, 0, -180)) {
			candidate = candidate.AddDate(1, 0, 0)
		}
		return candidate.Format("2006-01-02"), sp, true
	}
	// 11-20 / 11/20: a month and a day joined by a dash or slash. Both parts
	// must be plausible, so a quantity range (e.g. "3-5 copies") is not May 3rd.
	if m, d, sp, ok := scanMonthDashDay(s); ok {
		year := now.Year()
		candidate := time.Date(year, time.Month(m), d, 0, 0, 0, 0, now.Location())
		if candidate.Before(now.AddDate(0, 0, -180)) {
			candidate = candidate.AddDate(1, 0, 0)
		}
		return candidate.Format("2006-01-02"), sp, true
	}
	// Bare day-of-month (e.g. the 5th): this month if still ahead, otherwise next
	// month. The old "-28 days" window turned the 5th into a past date when it was
	// entered on the 19th.
	if d, sp, ok := scanDayOfMonth(s); ok {
		midnight := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location())
		candidate := time.Date(now.Year(), now.Month(), d, 0, 0, 0, 0, now.Location())
		if candidate.Before(midnight) {
			candidate = candidate.AddDate(0, 1, 0)
		}
		return candidate.Format("2006-01-02"), sp, true
	}
	if d, sp, ok := matchDateEN(s, now); ok {
		return d, sp, true
	}
	return "", span{}, false
}

func matchDateEN(s string, now time.Time) (string, span, bool) {
	lower := strings.ToLower(s)
	phrases := []struct {
		word string
		add  int
	}{
		{"next week", 7},
		{"tomorrow", 1},
		{"today", 0},
	}
	for _, p := range phrases {
		if i := strings.Index(lower, p.word); i >= 0 && isASCIIWordBoundary(lower, i, i+len(p.word)) {
			d := now.AddDate(0, 0, p.add)
			return d.Format("2006-01-02"), span{i, i + len(p.word)}, true
		}
	}
	return "", span{}, false
}

// scanMonthDashDay finds "11-20" or "11/20": a month 1..12 then a separator
// then a day 1..31, with both numbers bounded to two digits and a boundary
// before the month (so "20-11-3" is not read as November 3rd).
func scanMonthDashDay(s string) (int, int, span, bool) {
	for i := 0; i < len(s); i++ {
		if s[i] != '-' && s[i] != '/' {
			continue
		}
		m, mUsed := trailingInt(s[:i])
		if mUsed == 0 || mUsed > 2 || m < 1 || m > 12 {
			continue
		}
		start := i - mUsed
		if start > 0 && !isWordBoundary(s[:start]) {
			continue
		}
		rest := s[i+1:]
		d, dUsed := leadingInt(rest)
		if dUsed == 0 || dUsed > 2 || d < 1 || d > 31 {
			continue
		}
		end := i + 1 + dUsed
		// A following digit or a unit means this was a quantity or a part of
		// something longer (e.g. "11-20 pcs", "3-5 copies"), not a date.
		if end < len(s) && (s[end] >= '0' && s[end] <= '9') {
			continue
		}
		if strings.ContainsRune("份个次天页张条件次%％", firstRune(strings.TrimLeft(s[end:], " "))) {
			continue
		}
		return m, d, span{start, end}, true
	}
	return 0, 0, span{}, false
}

func weekdayRune(token string) rune {
	switch token {
	case "MO":
		return '一'
	case "TU":
		return '二'
	case "WE":
		return '三'
	case "TH":
		return '四'
	case "FR":
		return '五'
	case "SA":
		return '六'
	}
	return '日'
}

// weekDate returns the date of weekday `wd` (Monday=0) in the week `offset`
// weeks from now's Monday-based week. A weekday that already passed this week
// moves to next week, so the result is never in the past.
func weekDate(now time.Time, wd, offset int) string {
	anchor := (int(now.Weekday()) + 6) % 7 // Monday=0
	target := 7*offset + wd
	if offset == 0 && wd < anchor {
		target += 7
	}
	d := now.AddDate(0, 0, target-anchor)
	return d.Format("2006-01-02")
}

// scanMonthDay finds explicit month-and-day expressions.
func scanMonthDay(s string) (int, int, span, bool) {
	i := strings.Index(s, "月")
	if i <= 0 {
		return 0, 0, span{}, false
	}
	m, mUsed := trailingInt(s[:i])
	if mUsed == 0 || m < 1 || m > 12 {
		return 0, 0, span{}, false
	}
	rest := s[i+len("月"):]
	d, dUsed := leadingInt(rest)
	if dUsed == 0 || d < 1 || d > 31 {
		return 0, 0, span{}, false
	}
	end := i + len("月") + dUsed
	for _, suffix := range []string{"号", "日"} {
		if strings.HasPrefix(s[end:], suffix) {
			end += len(suffix)
			break
		}
	}
	return m, d, span{i - mUsed, end}, true
}

// scanDayOfMonth finds a bare day-of-month expression.
func scanDayOfMonth(s string) (int, span, bool) {
	best := span{}
	d := 0
	for _, suffix := range []string{"号", "日"} {
		i := strings.Index(s, suffix)
		if i <= 0 {
			continue
		}
		n, used := trailingInt(s[:i])
		if used == 0 || n < 1 || n > 31 {
			continue
		}
		sp := span{i - used, i + len(suffix)}
		if best.len() == 0 || sp.start < best.start {
			best, d = sp, n
		}
	}
	if best.len() == 0 {
		return 0, span{}, false
	}
	return d, best, true
}

var clockNames = [...]string{"", "一", "二", "三", "四", "五", "六", "七", "八", "九", "十", "十一", "十二"}

// Match longer names first so "12" does not match as "2".
func namedHour(before string) (int, int) {
	if strings.HasSuffix(before, "两") {
		return 2, len("两")
	}
	for h := len(clockNames) - 1; h > 0; h-- {
		if strings.HasSuffix(before, clockNames[h]) {
			return h, len(clockNames[h])
		}
	}
	return 0, 0
}

// Require the minute suffix so a number in the following title stays intact.
func namedMinute(rest string) (int, int) {
	name, _, ok := strings.Cut(rest, "分")
	if !ok || name == "" || len(name) > len("五十九") {
		return 0, 0
	}
	for tens, prefix := range []string{"", "十", "二十", "三十", "四十", "五十"} {
		ones, ok := strings.CutPrefix(name, prefix)
		if !ok {
			continue
		}
		if tens == 0 {
			ones = strings.TrimPrefix(ones, "零")
		}
		if digit := slices.Index(clockNames[:10], ones); digit >= 0 {
			return tens*10 + digit, len(name) + len("分")
		}
	}
	return 0, 0
}

// matchClock recognizes spoken and numeric clock expressions (with optional day period).
func matchClock(s string, known []span) (string, span, bool) {
	// Check explicit AM/PM English times before the generic colon matcher so
	// "3:30pm" parses as 15:30 instead of leaving "pm" behind at 03:30.
	if c, sp, ok := matchClockEN(s); ok {
		return c, sp, true
	}
	// A full-width colon ("10：30") is what a Chinese IME produces by default.
	if i := strings.IndexAny(s, ":："); i > 0 {
		h, hUsed := trailingInt(s[:i])
		sep := s[i:]
		sepLen := 1
		if strings.HasPrefix(sep, "：") {
			sepLen = len("：")
		}
		m, mUsed := leadingInt(s[i+sepLen:])
		if hUsed > 0 && mUsed > 0 && h < 24 && m < 60 {
			start := i - hUsed
			end := i + sepLen + mUsed
			if period, pSpan, ok := takePeriod(s[:start]); ok {
				h = applyPeriod(h, period)
				start = pSpan.start
			}
			return pad2(h) + ":" + pad2(m), span{start, end}, true
		}
	}
	for i, r := range s {
		if r != '点' || i == 0 {
			continue
		}
		h, hUsed := trailingInt(s[:i])
		named := hUsed == 0
		if named {
			h, hUsed = namedHour(s[:i])
		}
		if hUsed == 0 || h > 24 || h == 0 {
			continue
		}
		start := i - hUsed
		withPeriod := false
		if period, pSpan, ok := takePeriod(s[:start]); ok {
			h = applyPeriod(h, period)
			start = pSpan.start
			withPeriod = true
		}
		// Without a period word the digits must start a word: "three points of feedback"
		// is "three points", not 03:00. A space, punctuation or the start of
		// the line before the digits is what a time looks like.
		afterDate := slices.ContainsFunc(known, func(part span) bool { return part.len() > 0 && part.end == start })
		if !withPeriod && !afterDate && !isWordBoundary(s[:start]) {
			continue
		}
		end := i + len("点")
		rest := s[end:]
		if m, used := namedMinute(rest); used > 0 {
			return pad2(h%24) + ":" + pad2(m), span{start, end + used}, true
		}
		switch {
		case strings.HasPrefix(rest, "半"):
			return pad2(h%24) + ":30", span{start, end + len("半")}, true
		case strings.HasPrefix(rest, "一刻"):
			return pad2(h%24) + ":15", span{start, end + len("一刻")}, true
		case strings.HasPrefix(rest, "三刻"):
			return pad2(h%24) + ":45", span{start, end + len("三刻")}, true
		case strings.HasPrefix(rest, "整"), strings.HasPrefix(rest, "钟"):
			end += len(string(firstRune(rest)))
		case named && !withPeriod && !afterDate && isHanRune(firstRune(rest)):
			// Keep colloquial phrases like "a small matter" and "three points of advice" intact.
			continue
		}
		if m, mUsed := leadingInt(rest); mUsed > 0 && m < 60 {
			end += mUsed
			if strings.HasPrefix(s[end:], "分") {
				end += len("分")
			}
			return pad2(h%24) + ":" + pad2(m), span{start, end}, true
		}
		return pad2(h%24) + ":00", span{start, end}, true
	}
	return "", span{}, false
}

// matchClockEN parses "3pm", "10am", "3:30pm", "10:15 am" (case-insensitive).
func matchClockEN(s string) (string, span, bool) {
	lower := strings.ToLower(s)
	for i := 0; i < len(lower); i++ {
		if lower[i] < '0' || lower[i] > '9' {
			continue
		}
		if i > 0 {
			r := lastRune(lower[:i])
			if unicode.IsLetter(r) || unicode.IsDigit(r) || r == '_' {
				continue
			}
		}
		h, hUsed := leadingInt(lower[i:])
		if hUsed == 0 || hUsed > 2 || h < 1 || h > 12 {
			continue
		}
		pos := i + hUsed
		m := 0
		if pos < len(lower) && lower[pos] == ':' {
			mv, mUsed := leadingInt(lower[pos+1:])
			if mUsed == 0 || mUsed > 2 || mv >= 60 {
				continue
			}
			m = mv
			pos += 1 + mUsed
		}
		for pos < len(lower) && lower[pos] == ' ' {
			pos++
		}
		suffix := ""
		if strings.HasPrefix(lower[pos:], "am") {
			suffix = "am"
		} else if strings.HasPrefix(lower[pos:], "pm") {
			suffix = "pm"
		}
		if suffix == "" {
			continue
		}
		end := pos + 2
		if !isASCIIWordBoundary(lower, i, end) {
			continue
		}
		if suffix == "pm" && h < 12 {
			h += 12
		} else if suffix == "am" && h == 12 {
			h = 0
		}
		return pad2(h) + ":" + pad2(m), span{i, end}, true
	}
	return "", span{}, false
}

// matchPeriod finds a period word that stands alone — followed by a space, a
// punctuation mark or the end of the line — so "evening call" gets 20:00 while
// "evening 8pm" is still the clock matcher's business, and a title starting with
// the same characters followed immediately by Han text is left alone.
func matchPeriod(s string) (string, span, bool) {
	for _, p := range []string{"凌晨", "早上", "上午", "中午", "下午", "傍晚", "晚上", "夜里"} {
		i := strings.Index(s, p)
		if i < 0 {
			continue
		}
		end := i + len(p)
		if end < len(s) {
			r := firstRune(s[end:])
			if isHanRune(r) || unicode.IsDigit(r) {
				continue
			}
		}
		return p, span{i, end}, true
	}
	return "", span{}, false
}

// takePeriod looks for an afternoon/evening marker directly before the clock
// digits and reports its span.
func takePeriod(before string) (string, span, bool) {
	trimmed := strings.TrimRight(before, " ")
	for _, p := range []string{"中午", "下午", "傍晚", "晚上", "夜里", "凌晨", "早上", "上午"} {
		if strings.HasSuffix(trimmed, p) {
			start := len(trimmed) - len(p)
			return p, span{start, len(before)}, true
		}
	}
	return "", span{}, false
}

func applyPeriod(h int, period string) int {
	switch period {
	case "中午":
		if h < 11 {
			return h + 12
		}
	case "下午", "傍晚", "晚上", "夜里":
		if h < 12 {
			return h + 12
		}
		if h == 12 {
			// "12 at night" is midnight: the documented choice is 00:00 (the
			// next day), not 24:00, which the panel cannot show.
			return 0
		}
	case "凌晨":
		return h % 12
	case "早上", "上午":
		if h == 12 {
			return 0
		}
	}
	return h
}

// isWordBoundary reports whether the last rune of `before` separates a time
// from the words around it. Multi-byte punctuation is checked as a suffix so
// the byte index stays usable.
func isWordBoundary(before string) bool {
	if before == "" {
		return true
	}
	for _, p := range []string{" ", "\t", "，", ",", "、", "·", "-", "(", "（", "【", "[", "\"", "“"} {
		if strings.HasSuffix(before, p) {
			return true
		}
	}
	return false
}

func leadingInt(s string) (int, int) {
	n, used := 0, 0
	for i := 0; i < len(s); i++ {
		if s[i] < '0' || s[i] > '9' {
			break
		}
		n = n*10 + int(s[i]-'0')
		used++
		if used > 4 {
			return 0, 0
		}
	}
	return n, used
}

func trailingInt(s string) (int, int) {
	n, mult := 0, 1
	used := 0
	for i := len(s) - 1; i >= 0; i-- {
		if s[i] < '0' || s[i] > '9' {
			break
		}
		n += int(s[i]-'0') * mult
		mult *= 10
		used++
		if used > 4 {
			return 0, 0
		}
	}
	return n, used
}

func pad2(n int) string {
	if n < 0 {
		n = 0
	}
	return string([]byte{byte('0' + (n/10)%10), byte('0' + n%10)})
}

func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	var digits []byte
	for n > 0 {
		digits = append([]byte{byte('0' + n%10)}, digits...)
		n /= 10
	}
	return string(digits)
}

// isHanRune reports whether r is a Han character; a "workday" token glued to Han text on
// either side is part of a word, not the repeat phrase.
func isHanRune(r rune) bool {
	return unicode.Is(unicode.Han, r)
}

func lastRune(s string) rune {
	r := []rune(s)
	if len(r) == 0 {
		return 0
	}
	return r[len(r)-1]
}

func firstRune(s string) rune {
	for _, r := range s {
		return r
	}
	return 0
}

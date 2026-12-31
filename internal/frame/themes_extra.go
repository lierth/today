package frame

import (
	"fmt"
	"sort"
	"strings"
	"time"

	"golang.org/x/image/font"
)

func standardFooterWidgets() []Widget {
	return []Widget{
		{Kind: WidgetClimate, X: 14, Y: 278, W: 120, H: 18},
		{Kind: WidgetWifi, X: 312, Y: 278, W: 20, H: 18},
		{Kind: WidgetPower, X: 336, Y: 278, W: 48, H: 18},
	}
}

func vlineLogical(c *canvas, x, y0, y1, thick1 int, level uint8) {
	c.fillLogical(x, y0, x+thick1, y1, level)
}

func drawDashedHLine(c *canvas, x0, x1, y, dash, gap int, level uint8) {
	if dash <= 0 {
		dash = 3
	}
	if gap <= 0 {
		gap = 3
	}
	for x := x0; x < x1; x += dash + gap {
		end := min(x+dash, x1)
		c.fillLogical(x, y, end, y+1, level)
	}
}

func drawDashedRect(c *canvas, x0, y0, x1, y1, dash, gap int, level uint8) {
	drawDashedHLine(c, x0, x1, y0, dash, gap, level)
	drawDashedHLine(c, x0, x1, y1-1, dash, gap, level)
	for y := y0; y < y1; y += dash + gap {
		end := min(y+dash, y1)
		c.fillLogical(x0, y, x0+1, end, level)
		c.fillLogical(x1-1, y, x1, end, level)
	}
}

func drawCircle(c *canvas, cx, cy, r int, filled bool, strokePx int, level uint8) {
	dx := px(cx)
	dy := px(cy)
	rad := float64(px(r))
	inner := rad - float64(px(strokePx))
	if inner < 0 {
		inner = 0
	}
	r2 := rad * rad
	in2 := inner * inner
	x0 := max(0, dx-px(r)-1)
	x1 := min(c.img.Rect.Dx(), dx+px(r)+2)
	y0 := max(0, dy-px(r)-1)
	y1 := min(c.img.Rect.Dy(), dy+px(r)+2)
	for y := y0; y < y1; y++ {
		ry := float64(y - dy)
		row := c.img.Pix[y*c.img.Stride:]
		for x := x0; x < x1; x++ {
			rx := float64(x - dx)
			d2 := rx*rx + ry*ry
			if filled {
				if d2 <= r2 {
					row[x] = level
				}
			} else if d2 <= r2 && d2 >= in2 {
				row[x] = level
			}
		}
	}
}

func shortMonthWeekday(now time.Time, en bool) string {
	if en {
		return fmt.Sprintf("%s · %s", now.Format("Jan"), weekdayEN(now.Weekday()))
	}
	return fmt.Sprintf("%d月 · %s", int(now.Month()), weekdayZH(now.Weekday()))
}

func lunarOrWeek(now time.Time, en bool) string {
	if en {
		_, w := now.ISOWeek()
		return fmt.Sprintf("Week %02d", w)
	}
	return strings.TrimPrefix(LunarFor(now).Label, "农历")
}

func countdownShortBadge(in Input) string {
	if in.HasCountdown && strings.TrimSpace(in.CountdownTitle) != "" {
		if in.CountdownDays == 0 {
			return "TODAY"
		}
		if in.CountdownDays > 0 {
			return fmt.Sprintf("D-%d", in.CountdownDays)
		}
		return fmt.Sprintf("D+%d", -in.CountdownDays)
	}
	if strings.TrimSpace(in.Countdown) != "" {
		return in.Countdown
	}
	return ""
}

func countdownRemainderText(days int, en bool) string {
	if days == 0 {
		if en {
			return "Today"
		}
		return "就是今天"
	}
	if days > 0 {
		if en {
			if days == 1 {
				return "1 day left"
			}
			return fmt.Sprintf("%d days left", days)
		}
		return fmt.Sprintf("还有 %d 天", days)
	}
	ago := -days
	if en {
		if ago == 1 {
			return "1 day ago"
		}
		return fmt.Sprintf("%d days ago", ago)
	}
	return fmt.Sprintf("已过 %d 天", ago)
}

func drawRightTriangle(c *canvas, x, cy int, level uint8) {
	// Crisp 5x7 isosceles right-pointing triangle in logical coordinates.
	for i := range 4 {
		c.fillLogical(x+i, cy-3+i, x+i+1, cy+4-i, level)
	}
	c.fillLogical(x+4, cy, x+5, cy+1, level)
}

func drawCenteredText(c *canvas, face font.Face, s string, x0, x1, yTop, height int, bold bool, level uint8) {
	w := font.MeasureString(face, s).Ceil()
	x := px(x0) + (px(x1-x0)-w)/2
	b := baseline(face, yTop, height)
	if bold {
		c.textBold(face, s, x, b, level)
	} else {
		c.text(face, s, x, b, level)
	}
}

func drawCompactTaskRow(c *canvas, titleFace, timeFace font.Face, it Item, x, rightX, y, rowH int, en bool, invert bool) {
	fg := uint8(0)
	if invert {
		c.fillLogical(x-4, y, rightX+4, y+rowH, 0)
		fg = 0xFF
	}
	drawCheck(c, x, y+(rowH-10)/2, it.Done, fg)

	slot := ""
	if it.StartsAt != nil && !it.AllDay {
		slot = it.StartsAt.Format("15:04")
	} else if it.AllDay {
		if en {
			slot = "All"
		} else {
			slot = "全天"
		}
	}
	if it.Carried {
		slot = "»" + slot
	}
	slotW := 0
	if slot != "" {
		slotW = font.MeasureString(timeFace, slot).Ceil()
		c.text(timeFace, slot, px(rightX)-slotW, baseline(timeFace, y, rowH), fg)
	}
	titleX := px(x + 15)
	maxW := px(rightX) - titleX
	if slotW > 0 {
		maxW -= slotW + px(6)
	}
	if maxW < px(24) {
		maxW = px(24)
	}
	title := truncate(titleFace, sanitize(it.Title), maxW)
	base := baseline(titleFace, y, rowH)
	if it.Pinned && !it.Done {
		c.textBold(titleFace, title, titleX, base, fg)
	} else {
		c.text(titleFace, title, titleX, base, fg)
	}
	if it.Done {
		tw := font.MeasureString(titleFace, title).Ceil()
		c.fillRect(titleX, base-px(4), titleX+tw, base-px(3), fg)
	}
}

func overflowText(n int, en bool) string {
	if en {
		return fmt.Sprintf("+%d more", n)
	}
	return fmt.Sprintf("+%d 项", n)
}

func emptyDayText(en bool) string {
	if en {
		return "All clear today"
	}
	return "今日待办已清零"
}

func drawFooterRule(c *canvas) {
	c.hlineLogical(10, Width-10, 274, 1, 0)
}

func appendItemRow(f *Frame, it Item, y, rowH int) {
	var flags uint8
	if it.Done {
		flags = RowFlagDone
	}
	f.Rows = append(f.Rows, Row{
		UUID:   parseUUID(it.ID),
		Y:      uint16(y),
		Flags:  flags,
		Height: uint8(rowH),
	})
}

func applyFocusCursor(f *Frame, cursorRow int) {
	if cursorRow >= 0 && cursorRow < len(f.Rows) && f.Rows[cursorRow].Flags&RowFlagSummary == 0 {
		f.CursorRow = uint8(cursorRow)
	}
}

// buildDeskSplit renders a two-column desk calendar (left calendar card + right task list).
func buildDeskSplit(in Input) (*Frame, error) {
	dayFace, err := faceAt(px(58))
	if err != nil {
		return nil, err
	}
	headFace, err := faceAt(px(12))
	if err != nil {
		return nil, err
	}
	metaFace, err := faceAt(px(11))
	if err != nil {
		return nil, err
	}
	titleFace, err := faceAt(px(14))
	if err != nil {
		return nil, err
	}
	timeFace, err := faceAt(px(11))
	if err != nil {
		return nil, err
	}

	en := isEN(in.Lang)
	done, total := doneCounts(in.Items)
	c := newCanvas(Width, Height)
	f := NewFrame()
	f.HeaderH = 38
	f.FooterH = 26
	f.RowH = 32
	f.CursorStyle = CursorStyleFocus
	f.Widgets = append([]Widget{{Kind: WidgetClock, X: 296, Y: 10, W: 90, H: 24}}, standardFooterWidgets()...)

	// Left flip-calendar card (x=10..142, y=10..268).
	const lx0, lx1, ly0, ly1 = 10, 142, 10, 268
	drawRectOutline(c, lx0, ly0, lx1, ly1, 0)
	c.fillLogical(lx0, ly0, lx1, ly0+26, 0)
	topLabel := shortMonthWeekday(in.Now, en)
	if total > 0 {
		topLabel = fmt.Sprintf("%s %d/%d", shortMonthWeekday(in.Now, en), done, total)
	}
	topLabel = truncate(headFace, sanitize(topLabel), px(lx1-lx0-10))
	drawCenteredText(c, headFace, topLabel, lx0, lx1, ly0, 26, true, 0xFF)

	// Giant bold day number.
	drawCenteredText(c, dayFace, fmt.Sprintf("%02d", in.Now.Day()), lx0, lx1, 42, 68, true, 0)

	// Lunar (zh) or ISO week (en).
	drawCenteredText(c, headFace, truncate(headFace, sanitize(lunarOrWeek(in.Now, en)), px(lx1-lx0-12)), lx0, lx1, 114, 18, false, 0)
	c.hlineLogical(lx0+12, lx1-12, 138, 1, 0)

	// Compact weather line.
	if in.Weather.Text != "" {
		wline := formatWeatherLang(metaFace, in.Weather, px(lx1-lx0-14), in.Lang)
		drawCenteredText(c, metaFace, wline, lx0, lx1, 146, 18, false, 0)
	}

	// Inverted focus or countdown mini-card inside calendar card.
	if focus := strings.TrimSpace(in.FocusTitle); focus != "" {
		const cy0, cy1 = 172, 214
		c.fillLogical(lx0+10, cy0, lx1-10, cy1, 0)
		label := "专注中"
		if en {
			label = "FOCUS"
		}
		drawCenteredText(c, headFace, label, lx0+10, lx1-10, cy0+3, 16, true, 0xFF)
		ftitle := truncate(metaFace, sanitize(focus), px(lx1-lx0-28))
		drawCenteredText(c, metaFace, ftitle, lx0+10, lx1-10, cy0+21, 18, true, 0xFF)
	} else if in.HasCountdown && strings.TrimSpace(in.CountdownTitle) != "" {
		const cy0, cy1 = 172, 214
		c.fillLogical(lx0+10, cy0, lx1-10, cy1, 0)
		ctitle := truncate(headFace, sanitize(in.CountdownTitle), px(lx1-lx0-28))
		drawCenteredText(c, headFace, ctitle, lx0+10, lx1-10, cy0+3, 16, true, 0xFF)
		drawCenteredText(c, titleFace, countdownShortBadge(in), lx0+10, lx1-10, cy0+20, 20, true, 0xFF)
	}

	// Bottom habit progress text and bar inside calendar card.
	if in.HabitProgress != "" {
		hp := truncate(metaFace, sanitize(in.HabitProgress), px(lx1-lx0-18))
		drawCenteredText(c, metaFace, hp, lx0, lx1, 224, 16, false, 0)
	}
	if total > 0 {
		drawProgressBar(c, lx0+14, 246, lx1-lx0-28, 7, done, total)
	} else {
		drawRectOutline(c, lx0+14, 246, lx1-14, 253, 0)
	}

	// Right column task list (x=154..390).
	const rx0, rx1 = 154, 390
	heading := "今日待办"
	if en {
		heading = "TODAY"
	}
	c.textBold(titleFace, heading, px(rx0), baseline(titleFace, 10, 24), 0)
	c.hlineLogical(rx0, rx1, 38, 1, 0)

	items := sortItemsChrono(in.Items)
	if len(items) == 0 {
		drawDashedRect(c, rx0, 62, rx1, 166, 4, 3, 0)
		drawCenteredText(c, titleFace, emptyDayText(en), rx0, rx1, 98, 28, false, 0)
	} else {
		const maxList = 6
		visible := min(len(items), maxList)
		overflow := 0
		if len(items) > maxList {
			visible = maxList - 1
			overflow = len(items) - visible
		}
		for i := range visible {
			y := 46 + i*33
			appendItemRow(f, items[i], y, 32)
			drawCompactTaskRow(c, titleFace, timeFace, items[i], rx0, rx1, y, 32, en, in.CursorRow == i)
			if i < visible-1 || overflow > 0 {
				drawDashedHLine(c, rx0, rx1, y+32, 2, 3, 0)
			}
		}
		if overflow > 0 {
			y := 46 + visible*33
			f.Rows = append(f.Rows, Row{Y: uint16(y), Flags: RowFlagSummary, Height: 32})
			c.text(metaFace, overflowText(overflow, en), px(rx0+15), baseline(metaFace, y, 24), 0)
		}
	}

	drawFooterRule(c)
	applyFocusCursor(f, in.CursorRow)
	return finalizeFrame(c, f, in)
}

// buildSwissClock renders a bold Swiss-typographic clock hero with a 16-tick ruler
// and an inverted focus card above a compact queue.
func buildSwissClock(in Input) (*Frame, error) {
	topFace, err := faceAt(px(12))
	if err != nil {
		return nil, err
	}
	metaFace, err := faceAt(px(11))
	if err != nil {
		return nil, err
	}
	heroFace, err := faceAt(px(16))
	if err != nil {
		return nil, err
	}
	queueFace, err := faceAt(px(14))
	if err != nil {
		return nil, err
	}

	en := isEN(in.Lang)
	done, total := doneCounts(in.Items)
	c := newCanvas(Width, Height)
	f := NewFrame()
	f.HeaderH = 34
	f.FooterH = 26
	f.RowH = 24
	f.CursorStyle = CursorStyleFocus
	f.Widgets = append([]Widget{{Kind: WidgetClock, X: 14, Y: 42, W: 206, H: 70}}, standardFooterWidgets()...)

	// Top bar: date + lunar(zh) left, countdown badge right.
	left := formatHeaderDate(in.Now, in.Lang)
	if !en {
		left += " · " + strings.TrimPrefix(LunarFor(in.Now).Label, "农历")
	}
	rightBadge := countdownShortBadge(in)
	if in.HasCountdown && strings.TrimSpace(in.CountdownTitle) != "" {
		rightBadge = truncate(metaFace, sanitize(in.CountdownTitle), px(96)) + " " + rightBadge
	}
	rightW := 0
	if rightBadge != "" {
		rightW = font.MeasureString(metaFace, rightBadge).Ceil()
		c.textBold(metaFace, rightBadge, px(Width-14)-rightW, baseline(metaFace, 7, 20), 0)
	}
	c.textBold(topFace, truncate(topFace, sanitize(left), px(Width-36)-rightW), px(14), baseline(topFace, 7, 20), 0)
	c.hlineLogical(12, Width-12, 33, 1, 0)

	// Upper section divider + right metadata (weather + habit progress).
	vlineLogical(c, 226, 40, 118, 1, 0)
	if in.Weather.Text != "" {
		w1 := formatWeatherLang(topFace, in.Weather, px(150), in.Lang)
		c.textBold(topFace, w1, px(236), baseline(topFace, 48, 20), 0)
	}
	if in.Weather.City != "" {
		c.text(metaFace, truncate(metaFace, sanitize(in.Weather.City), px(150)), px(236), baseline(metaFace, 70, 16), 0)
	}
	if in.HabitProgress != "" {
		c.text(topFace, truncate(topFace, sanitize(in.HabitProgress), px(150)), px(236), baseline(topFace, 94, 20), 0)
	}
	c.hlineLogical(12, Width-12, 121, 1, 0)

	// 16-segment ruler progress bar (each 16x8 px).
	const segCount, segW, segH, segGap = 16, 16, 8, 4
	filled := 0
	if total > 0 {
		filled = (done*segCount + total/2) / total
		if done > 0 && filled == 0 {
			filled = 1
		}
		if filled > segCount {
			filled = segCount
		}
	}
	for i := range segCount {
		sx := 14 + i*(segW+segGap)
		if i < filled {
			c.fillLogical(sx, 129, sx+segW, 129+segH, 0)
		} else {
			drawRectOutline(c, sx, 129, sx+segW, 129+segH, 0)
		}
	}
	ratio := fmt.Sprintf("%d/%d", done, total)
	rw := font.MeasureString(topFace, ratio).Ceil()
	c.textBold(topFace, ratio, px(Width-14)-rw, baseline(topFace, 124, 18), 0)

	// Lower section: inverted current/next hero card + 2 queued items.
	items := sortItemsChrono(in.Items)
	openIdx := -1
	for i, it := range items {
		if !it.Done {
			openIdx = i
			break
		}
	}
	const heroX0, heroX1, heroY, heroH = 14, 386, 150, 46
	if focus := strings.TrimSpace(in.FocusTitle); focus != "" {
		c.fillLogical(heroX0, heroY, heroX1, heroY+heroH, 0)
		badge := "专注中"
		if en {
			badge = "FOCUS"
		}
		c.textBold(topFace, badge, px(heroX0+12), baseline(topFace, heroY+3, 16), 0xFF)
		c.textBold(heroFace, truncate(heroFace, sanitize(focus), px(heroX1-heroX0-24)), px(heroX0+12), baseline(heroFace, heroY+21, 22), 0xFF)
		queue := make([]Item, 0, 2)
		overflow := 0
		for _, it := range items {
			if it.Done {
				continue
			}
			if len(queue) < 2 {
				queue = append(queue, it)
			} else {
				overflow++
			}
		}
		for i, it := range queue {
			y := 200 + i*25
			appendItemRow(f, it, y, 24)
			drawCompactTaskRow(c, queueFace, metaFace, it, 16, 384, y, 24, en, in.CursorRow == i)
		}
		if overflow > 0 {
			y := 250
			f.Rows = append(f.Rows, Row{Y: uint16(y), Flags: RowFlagSummary, Height: 24})
			c.text(metaFace, overflowText(overflow, en), px(31), baseline(metaFace, y, 20), 0)
		}
	} else if len(items) == 0 || openIdx < 0 {
		c.fillLogical(heroX0, heroY, heroX1, heroY+heroH, 0)
		drawCenteredText(c, heroFace, emptyDayText(en), heroX0, heroX1, heroY, heroH, true, 0xFF)
	} else {
		hero := items[openIdx]
		appendItemRow(f, hero, heroY, heroH)
		c.fillLogical(heroX0, heroY, heroX1, heroY+heroH, 0)
		badge := "下一项"
		if en {
			badge = "NEXT"
		}
		if hero.StartsAt != nil && !hero.AllDay {
			if !hero.StartsAt.After(in.Now) {
				badge = "进行中"
				if en {
					badge = "NOW"
				}
			}
			badge = hero.StartsAt.Format("15:04") + " · " + badge
		}
		c.textBold(topFace, badge, px(heroX0+12), baseline(topFace, heroY+3, 16), 0xFF)
		c.textBold(heroFace, truncate(heroFace, sanitize(hero.Title), px(heroX1-heroX0-24)), px(heroX0+12), baseline(heroFace, heroY+21, 22), 0xFF)

		queue := make([]Item, 0, 2)
		overflow := 0
		for i, it := range items {
			if i == openIdx || it.Done {
				continue
			}
			if len(queue) < 2 {
				queue = append(queue, it)
			} else {
				overflow++
			}
		}
		for i, it := range queue {
			y := 200 + i*25
			appendItemRow(f, it, y, 24)
			drawCompactTaskRow(c, queueFace, metaFace, it, 16, 384, y, 24, en, in.CursorRow == i+1)
		}
		if overflow > 0 {
			y := 250
			f.Rows = append(f.Rows, Row{Y: uint16(y), Flags: RowFlagSummary, Height: 24})
			c.text(metaFace, overflowText(overflow, en), px(31), baseline(metaFace, y, 20), 0)
		}
	}

	drawFooterRule(c)
	applyFocusCursor(f, in.CursorRow)
	return finalizeFrame(c, f, in)
}

// buildBentoInk renders a 3-tile bento summary strip above a full-width schedule card.
func buildBentoInk(in Input) (*Frame, error) {
	dayFace, err := faceAt(px(34))
	if err != nil {
		return nil, err
	}
	headFace, err := faceAt(px(12))
	if err != nil {
		return nil, err
	}
	metaFace, err := faceAt(px(11))
	if err != nil {
		return nil, err
	}
	rowFace, err := faceAt(px(14))
	if err != nil {
		return nil, err
	}

	en := isEN(in.Lang)
	done, total := doneCounts(in.Items)
	c := newCanvas(Width, Height)
	f := NewFrame()
	f.HeaderH = 90
	f.FooterH = 26
	f.RowH = 27
	f.CursorStyle = CursorStyleFocus
	f.Widgets = append([]Widget{{Kind: WidgetClock, X: 142, Y: 18, W: 116, H: 38}}, standardFooterWidgets()...)

	// Tile 1: inverted date card (x=10..124, y=10..86).
	c.fillLogical(10, 10, 124, 86, 0)
	drawCenteredText(c, headFace, truncate(headFace, shortMonthWeekday(in.Now, en), px(106)), 10, 124, 13, 16, true, 0xFF)
	drawCenteredText(c, dayFace, fmt.Sprintf("%02d", in.Now.Day()), 10, 124, 29, 34, true, 0xFF)
	drawCenteredText(c, headFace, truncate(headFace, sanitize(lunarOrWeek(in.Now, en)), px(106)), 10, 124, 65, 16, true, 0xFF)

	// Tile 2: outlined clock + progress card (x=132..268, y=10..86).
	drawRectOutline(c, 132, 10, 268, 86, 0)
	drawProgressBar(c, 144, 64, 84, 6, done, total)
	ratio := fmt.Sprintf("%d/%d", done, total)
	rw := font.MeasureString(metaFace, ratio).Ceil()
	c.textBold(metaFace, ratio, px(258)-rw, baseline(metaFace, 59, 16), 0)

	// Tile 3: outlined weather + habits/countdown card (x=276..390, y=10..86).
	drawRectOutline(c, 276, 10, 390, 86, 0)
	if in.Weather.Text != "" {
		wline := formatWeatherLang(metaFace, in.Weather, px(102), in.Lang)
		drawCenteredText(c, metaFace, wline, 278, 388, 16, 20, true, 0)
		c.hlineLogical(286, 380, 44, 1, 0)
		sub1 := in.HabitProgress
		if sub1 == "" {
			sub1 = countdownShortBadge(in)
		}
		if sub1 != "" {
			drawCenteredText(c, metaFace, truncate(metaFace, sanitize(sub1), px(100)), 278, 388, 50, 15, false, 0)
		}
		if in.HabitProgress != "" {
			if cd := countdownShortBadge(in); cd != "" {
				drawCenteredText(c, metaFace, truncate(metaFace, sanitize(cd), px(100)), 278, 388, 66, 14, false, 0)
			}
		}
	} else {
		// Keep the top half balanced when no weather key is configured.
		var upper string
		if in.HasCountdown && strings.TrimSpace(in.CountdownTitle) != "" {
			upper = countdownShortBadge(in) + " " + in.CountdownTitle
		} else if en {
			upper = fmt.Sprintf("Tasks %d/%d", done, total)
		} else {
			upper = fmt.Sprintf("待办 %d/%d", done, total)
		}
		drawCenteredText(c, metaFace, truncate(metaFace, sanitize(upper), px(102)), 278, 388, 16, 20, true, 0)
		c.hlineLogical(286, 380, 44, 1, 0)
		lower := in.HabitProgress
		if lower == "" {
			rem := max(0, total-done)
			if rem == 0 {
				lower = "已清零"
				if en {
					lower = "All clear"
				}
			} else if en {
				lower = fmt.Sprintf("%d open", rem)
			} else {
				lower = fmt.Sprintf("剩余 %d 项", rem)
			}
		}
		drawCenteredText(c, metaFace, truncate(metaFace, sanitize(lower), px(100)), 278, 388, 53, 18, false, 0)
	}

	// Lower full-width schedule card (x=10..390, y=94..268).
	drawRectOutline(c, 10, 94, 390, 268, 0)
	schedTitle := "今日日程"
	if en {
		schedTitle = "TODAY SCHEDULE"
	}
	if focus := strings.TrimSpace(in.FocusTitle); focus != "" {
		prefix := "专注中 · "
		if en {
			prefix = "FOCUS · "
		}
		schedTitle = truncate(headFace, prefix+sanitize(focus), px(356))
	}
	c.textBold(headFace, schedTitle, px(22), baseline(headFace, 99, 20), 0)

	items := sortItemsChrono(in.Items)
	const maxBento = 5
	visible := min(len(items), maxBento)
	if len(items) > maxBento {
		overflow := len(items) - maxBento
		ot := overflowText(overflow, en)
		ow := font.MeasureString(metaFace, ot).Ceil()
		c.text(metaFace, ot, px(378)-ow, baseline(metaFace, 99, 20), 0)
	}
	c.hlineLogical(18, 382, 122, 1, 0)

	if len(items) == 0 {
		drawCenteredText(c, rowFace, emptyDayText(en), 18, 382, 150, 80, false, 0)
	} else {
		for i := range visible {
			y := 126 + i*28
			appendItemRow(f, items[i], y, 27)
			drawCompactTaskRow(c, rowFace, metaFace, items[i], 20, 378, y, 27, en, in.CursorRow == i)
			if i < visible-1 {
				drawDashedHLine(c, 20, 380, y+27, 2, 3, 0)
			}
		}
	}

	drawFooterRule(c)
	applyFocusCursor(f, in.CursorRow)
	return finalizeFrame(c, f, in)
}

// buildTimeline renders a chronological vertical timeline with an inverted highlight
// bar on the first open task.
func buildTimeline(in Input) (*Frame, error) {
	headFace, err := faceAt(px(15))
	if err != nil {
		return nil, err
	}
	metaFace, err := faceAt(px(11))
	if err != nil {
		return nil, err
	}
	rowFace, err := faceAt(px(14))
	if err != nil {
		return nil, err
	}
	timeFace, err := faceAt(px(12))
	if err != nil {
		return nil, err
	}

	en := isEN(in.Lang)
	done, total := doneCounts(in.Items)
	c := newCanvas(Width, Height)
	f := NewFrame()
	f.HeaderH = 44
	f.FooterH = 26
	f.RowH = 32
	f.CursorStyle = CursorStyleFocus
	f.Widgets = append([]Widget{{Kind: WidgetClock, X: 294, Y: 8, W: 90, H: 28}}, standardFooterWidgets()...)

	c.textBold(headFace, truncate(headFace, sanitize(formatHeaderDate(in.Now, in.Lang)), px(268)), px(14), baseline(headFace, 5, 18), 0)
	metaParts := make([]string, 0, 2)
	if in.Weather.Text != "" {
		metaParts = append(metaParts, formatWeatherLang(metaFace, in.Weather, px(160), in.Lang))
	}
	if in.HabitProgress != "" {
		metaParts = append(metaParts, in.HabitProgress)
	}
	if len(metaParts) > 0 {
		c.text(metaFace, truncate(metaFace, sanitize(strings.Join(metaParts, " · ")), px(268)), px(14), baseline(metaFace, 24, 15), 0)
	}
	c.hlineLogical(12, Width-12, 43, 1, 0)

	items := sortItemsChrono(in.Items)
	if len(items) == 0 {
		drawCenteredText(c, rowFace, emptyDayText(en), 16, 384, 120, 60, false, 0)
	} else {
		const axisX = 78
		const maxRowsTL = 6
		visible := min(len(items), maxRowsTL)
		overflow := 0
		if len(items) > maxRowsTL {
			visible = maxRowsTL - 1
			overflow = len(items) - visible
		}
		vlineLogical(c, axisX, 54, min(266, 54+visible*34), 1, 0)

		firstOpen := -1
		for i := range visible {
			if !items[i].Done {
				firstOpen = i
				break
			}
		}

		for i := range visible {
			it := items[i]
			y := 50 + i*34
			cy := y + 17
			appendItemRow(f, it, y, 32)

			slot := "全天"
			if en {
				slot = "All"
			}
			if it.StartsAt != nil && !it.AllDay {
				slot = it.StartsAt.Format("15:04")
			}
			tw := font.MeasureString(timeFace, slot).Ceil()
			c.text(timeFace, slot, px(66)-tw, baseline(timeFace, y, 32), 0)

			// Clear node halo before drawing marker.
			drawCircle(c, axisX, cy, 6, true, 1, 0xFF)
			isCurrent := i == firstOpen
			if isCurrent {
				drawCircle(c, axisX, cy, 5, true, 1, 0)
				c.fillLogical(92, y+3, 386, y+29, 0)
				drawRightTriangle(c, 99, y+16, 0xFF)
				title := truncate(rowFace, sanitize(it.Title), px(270))
				c.textBold(rowFace, title, px(109), baseline(rowFace, y+3, 26), 0xFF)
			} else if it.Done {
				drawCircle(c, axisX, cy, 4, false, 1, 0)
				title := truncate(rowFace, sanitize(it.Title), px(282))
				base := baseline(rowFace, y, 32)
				c.text(rowFace, title, px(96), base, 0)
				w := font.MeasureString(rowFace, title).Ceil()
				c.fillRect(px(96), base-px(4), px(96)+w, base-px(3), 0)
			} else {
				drawCircle(c, axisX, cy, 4, false, 2, 0)
				title := truncate(rowFace, sanitize(it.Title), px(282))
				c.text(rowFace, title, px(96), baseline(rowFace, y, 32), 0)
			}
		}
		if overflow > 0 {
			y := 50 + visible*34
			f.Rows = append(f.Rows, Row{Y: uint16(y), Flags: RowFlagSummary, Height: 32})
			c.text(metaFace, overflowText(overflow, en), px(96), baseline(metaFace, y, 22), 0)
		}
	}

	// Footer status in the clear middle band (between climate and wifi).
	footParts := []string{fmt.Sprintf("%d/%d", done, total)}
	if cd := countdownShortBadge(in); cd != "" {
		footParts = append(footParts, cd)
	}
	drawCenteredText(c, metaFace, strings.Join(footParts, " · "), 140, 304, 278, 18, false, 0)
	drawFooterRule(c)
	applyFocusCursor(f, in.CursorRow)
	return finalizeFrame(c, f, in)
}

// buildLifeBoard renders a balanced dashboard with tasks on the left and a big
// countdown card plus 7-day habit dot matrix on the right.
func buildLifeBoard(in Input) (*Frame, error) {
	headFace, err := faceAt(px(14))
	if err != nil {
		return nil, err
	}
	bigFace, err := faceAt(px(28))
	if err != nil {
		return nil, err
	}
	metaFace, err := faceAt(px(11))
	if err != nil {
		return nil, err
	}
	rowFace, err := faceAt(px(13))
	if err != nil {
		return nil, err
	}

	en := isEN(in.Lang)
	done, total := doneCounts(in.Items)
	c := newCanvas(Width, Height)
	f := NewFrame()
	f.HeaderH = 36
	f.FooterH = 26
	f.RowH = 31
	f.CursorStyle = CursorStyleFocus
	f.Widgets = append([]Widget{{Kind: WidgetClock, X: 294, Y: 6, W: 90, H: 24}}, standardFooterWidgets()...)

	// Top header: date + short weather.
	topLine := formatHeaderDate(in.Now, in.Lang)
	if in.Weather.Text != "" {
		topLine += " · " + formatWeatherLang(metaFace, in.Weather, px(130), in.Lang)
	}
	c.textBold(headFace, truncate(headFace, sanitize(topLine), px(274)), px(12), baseline(headFace, 7, 22), 0)
	c.hlineLogical(10, Width-10, 36, 1, 0)

	// Left task column (x=10..228).
	leftHeading := fmt.Sprintf("今日待办 %d/%d", done, total)
	if en {
		leftHeading = fmt.Sprintf("TASKS %d/%d", done, total)
	}
	c.textBold(metaFace, leftHeading, px(12), baseline(metaFace, 40, 18), 0)
	c.hlineLogical(12, 222, 60, 1, 0)

	items := sortItemsChrono(in.Items)
	if len(items) == 0 {
		drawDashedRect(c, 12, 74, 222, 168, 4, 3, 0)
		drawCenteredText(c, rowFace, emptyDayText(en), 12, 222, 108, 26, false, 0)
	} else {
		const maxLB = 6
		visible := min(len(items), maxLB)
		overflow := 0
		if len(items) > maxLB {
			visible = maxLB - 1
			overflow = len(items) - visible
		}
		for i := range visible {
			y := 66 + i*33
			appendItemRow(f, items[i], y, 31)
			drawCompactTaskRow(c, rowFace, metaFace, items[i], 12, 220, y, 31, en, in.CursorRow == i)
			if i < visible-1 || overflow > 0 {
				drawDashedHLine(c, 12, 220, y+31, 2, 3, 0)
			}
		}
		if overflow > 0 {
			y := 66 + visible*33
			f.Rows = append(f.Rows, Row{Y: uint16(y), Flags: RowFlagSummary, Height: 31})
			c.text(metaFace, overflowText(overflow, en), px(27), baseline(metaFace, y, 22), 0)
		}
	}

	// Vertical divider.
	vlineLogical(c, 230, 40, 270, 1, 0)

	// Right top: inverted countdown card (or outlined completion-% card).
	const rx0, rx1, cy0, cy1 = 238, 388, 44, 112
	if in.HasCountdown && strings.TrimSpace(in.CountdownTitle) != "" {
		c.fillLogical(rx0, cy0, rx1, cy1, 0)
		drawCenteredText(c, rowFace, truncate(rowFace, sanitize(in.CountdownTitle), px(rx1-rx0-16)), rx0, rx1, cy0+5, 16, true, 0xFF)
		drawCenteredText(c, bigFace, countdownShortBadge(in), rx0, rx1, cy0+21, 30, true, 0xFF)
		drawCenteredText(c, rowFace, countdownRemainderText(in.CountdownDays, en), rx0, rx1, cy0+50, 16, true, 0xFF)
	} else {
		drawRectOutline(c, rx0, cy0, rx1, cy1, 0)
		pct := 0
		if total > 0 {
			pct = (done * 100) / total
		}
		pctLbl := "今日完成率"
		if en {
			pctLbl = "COMPLETION"
		}
		drawCenteredText(c, metaFace, pctLbl, rx0, rx1, cy0+8, 14, false, 0)
		drawCenteredText(c, bigFace, fmt.Sprintf("%d%%", pct), rx0, rx1, cy0+25, 32, true, 0)
	}

	// Right bottom: 7-day habit dot matrix (y=124..268).
	habLbl := "今日打卡 · 7D"
	if en {
		habLbl = "Habits · 7D"
	}
	c.textBold(metaFace, habLbl, px(rx0), baseline(metaFace, 124, 18), 0)
	c.hlineLogical(rx0, rx1, 144, 1, 0)

	if len(in.Habits) == 0 {
		noHab := "暂无习惯"
		if en {
			noHab = "No habits yet"
		}
		drawCenteredText(c, metaFace, noHab, rx0, rx1, 180, 30, false, 0)
	} else {
		maxH := min(len(in.Habits), 3)
		for i := range maxH {
			h := in.Habits[i]
			hy := 152 + i*38
			drawMiniCheck(c, rx0, hy+5, h.DoneToday)
			c.textBold(rowFace, truncate(rowFace, sanitize(h.Name), px(rx1-rx0-14)), px(rx0+12), baseline(rowFace, hy, 18), 0)
			dots := h.Dots
			pad := 7 - len(dots)
			if pad < 0 {
				dots = dots[len(dots)-7:]
				pad = 0
			}
			for d := range 7 {
				cx := rx0 + 12 + d*19
				cy := hy + 26
				filled := d >= pad && dots[d-pad]
				drawCircle(c, cx, cy, 4, filled, 1, 0)
			}
		}
	}

	drawFooterRule(c)
	applyFocusCursor(f, in.CursorRow)
	return finalizeFrame(c, f, in)
}

func pickTopThreeItems(src []Item) (top []Item, overflow int) {
	open := make([]Item, 0, len(src))
	for _, it := range src {
		if !it.Done {
			open = append(open, it)
		}
	}
	if len(open) == 0 {
		return nil, 0
	}
	sort.SliceStable(open, func(i, j int) bool {
		a, b := open[i], open[j]
		if a.Pinned != b.Pinned {
			return a.Pinned
		}
		qa, qb := a.Quadrant(), b.Quadrant()
		if qa != qb {
			return qa < qb
		}
		aTimed, bTimed := a.StartsAt != nil && !a.AllDay, b.StartsAt != nil && !b.AllDay
		if aTimed != bTimed {
			return aTimed
		}
		return aTimed && a.StartsAt.Before(*b.StartsAt)
	})
	if len(open) > 3 {
		return open[:3], len(open) - 3
	}
	return open, 0
}

// buildZenPaper renders a minimalist framed daily sheet with up to 3 top priorities.
func buildZenPaper(in Input) (*Frame, error) {
	heroFace, err := faceAt(px(18))
	if err != nil {
		return nil, err
	}
	numFace, err := faceAt(px(16))
	if err != nil {
		return nil, err
	}
	metaFace, err := faceAt(px(11))
	if err != nil {
		return nil, err
	}
	headFace, err := faceAt(px(13))
	if err != nil {
		return nil, err
	}

	en := isEN(in.Lang)
	done, total := doneCounts(in.Items)
	c := newCanvas(Width, Height)
	f := NewFrame()
	f.HeaderH = 46
	f.FooterH = 34
	f.RowH = 44
	f.CursorStyle = CursorStyleFocus
	f.Widgets = append([]Widget{{Kind: WidgetClock, X: 290, Y: 18, W: 86, H: 24}}, standardFooterWidgets()...)

	// Outer minimalist thin frame (x=12..388, y=12..266).
	drawRectOutline(c, 12, 12, 388, 266, 0)

	// Top row inside frame.
	topLine := formatHeaderDate(in.Now, in.Lang)
	if in.Weather.Text != "" {
		topLine += " · " + formatWeatherLang(metaFace, in.Weather, px(120), in.Lang)
	}
	c.textBold(headFace, truncate(headFace, sanitize(topLine), px(258)), px(22), baseline(headFace, 18, 24), 0)
	c.hlineLogical(20, 380, 46, 1, 0)

	// Priority label.
	tag := "今日最重要的 3 件事"
	if en {
		tag = "TOP 3 PRIORITIES"
	}
	c.text(metaFace, tag, px(22), baseline(metaFace, 54, 16), 0)

	top, overflow := pickTopThreeItems(in.Items)
	if len(top) == 0 {
		drawCircle(c, 200, 140, 22, false, 2, 0)
		// Crisp checkmark inside the centered circle.
		for i := range 6 {
			c.fillLogical(191+i, 140+i, 193+i, 142+i, 0)
		}
		for i := range 12 {
			c.fillLogical(196+i, 145-i, 198+i, 147-i, 0)
		}
		drawCenteredText(c, heroFace, emptyDayText(en), 22, 378, 174, 28, true, 0)
	} else {
		for i, it := range top {
			y := 76 + i*50
			appendItemRow(f, it, y, 44)
			c.textBold(numFace, fmt.Sprintf("%02d", i+1), px(24), baseline(numFace, y, 44), 0)
			slot := ""
			if it.StartsAt != nil && !it.AllDay {
				slot = it.StartsAt.Format("15:04")
			}
			slotW := 0
			if slot != "" {
				slotW = font.MeasureString(metaFace, slot).Ceil()
				c.text(metaFace, slot, px(374)-slotW, baseline(metaFace, y, 44), 0)
			}
			maxW := px(316)
			if slotW > 0 {
				maxW -= slotW + px(10)
			}
			title := truncate(heroFace, sanitize(it.Title), maxW)
			c.textBold(heroFace, title, px(56), baseline(heroFace, y, 44), 0)
			if i < len(top)-1 {
				drawDashedHLine(c, 24, 376, y+46, 3, 4, 0)
			}
		}
		if overflow > 0 {
			drawCenteredText(c, metaFace, overflowText(overflow, en), 22, 378, 224, 16, false, 0)
		}
	}

	// Bottom muted strip inside frame.
	c.hlineLogical(20, 380, 241, 1, 0)
	metaParts := []string{fmt.Sprintf("%d/%d", done, total)}
	if in.HabitProgress != "" {
		metaParts = append(metaParts, in.HabitProgress)
	}
	if cd := countdownShortBadge(in); cd != "" {
		metaParts = append(metaParts, cd)
	}
	drawCenteredText(c, metaFace, truncate(metaFace, sanitize(strings.Join(metaParts, " · ")), px(348)), 22, 378, 244, 18, false, 0)

	applyFocusCursor(f, in.CursorRow)
	return finalizeFrame(c, f, in)
}

// buildDenseList renders a high-density single-column checklist that fits up to
// 10 tasks on one 400x300 panel without folding, switching to 9 items plus one
// overflow summary row starting from the 11th item.
func buildDenseList(in Input) (*Frame, error) {
	headFace, err := faceAt(px(13))
	if err != nil {
		return nil, err
	}
	titleFace, err := faceAt(px(13))
	if err != nil {
		return nil, err
	}
	timeFace, err := faceAt(px(11))
	if err != nil {
		return nil, err
	}
	metaFace, err := faceAt(px(11))
	if err != nil {
		return nil, err
	}

	en := isEN(in.Lang)
	done, total := doneCounts(in.Items)
	c := newCanvas(Width, Height)
	f := NewFrame()
	f.HeaderH = 31
	f.FooterH = 26
	f.RowH = 23
	f.CursorStyle = CursorStyleFocus
	f.Widgets = append([]Widget{{Kind: WidgetClock, X: 296, Y: 5, W: 90, H: 22}}, standardFooterWidgets()...)

	// Top header strip (y=0..30): date + done/total clear of the right clock.
	header := formatHeaderDate(in.Now, in.Lang)
	if total > 0 {
		header += fmt.Sprintf(" · %d/%d", done, total)
	}
	c.textBold(headFace, truncate(headFace, sanitize(header), px(276)), px(12), baseline(headFace, 5, 22), 0)
	c.hlineLogical(10, Width-10, 30, 1, 0)

	// Main list area (y=33..272): 10 rows * 24px stride (23px row + 1px dashed rule).
	items := sortItemsChrono(in.Items)
	if len(items) == 0 {
		drawDashedRect(c, 16, 98, Width-16, 188, 4, 3, 0)
		drawCenteredText(c, titleFace, emptyDayText(en), 16, Width-16, 128, 28, false, 0)
	} else {
		const maxDense = 10
		visible := len(items)
		overflow := 0
		if len(items) > maxDense {
			visible = maxDense - 1
			overflow = len(items) - visible
		}
		for i := range visible {
			y := 33 + i*24
			appendItemRow(f, items[i], y, 23)
			drawCompactTaskRow(c, titleFace, timeFace, items[i], 12, 388, y, 23, en, in.CursorRow == i)
			if i < visible-1 || overflow > 0 {
				drawDashedHLine(c, 12, 388, y+23, 2, 4, 0)
			}
		}
		if overflow > 0 {
			y := 33 + visible*24
			f.Rows = append(f.Rows, Row{Y: uint16(y), Flags: RowFlagSummary, Height: 23})
			c.text(metaFace, overflowText(overflow, en), px(27), baseline(metaFace, y, 23), 0)
		}
	}

	// Footer rule and optional centered meta strip between climate and Wi-Fi widgets.
	drawFooterRule(c)
	if footerMeta := joinMeta(in.HabitProgress, countdownShortBadge(in)); footerMeta != "" {
		drawCenteredText(c, metaFace, truncate(metaFace, sanitize(footerMeta), px(160)), 140, 304, 278, 18, false, 0)
	}

	applyFocusCursor(f, in.CursorRow)
	return finalizeFrame(c, f, in)
}

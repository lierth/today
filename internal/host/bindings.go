package host

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"today/internal/i18n"
	"today/internal/server"
	"today/internal/store"

	"github.com/egoist/mygo"
)

// Panel is the service the Svelte panel and the settings window call through
// mygo's bindings. It is a thin adapter on purpose: every rule lives in
// server.Service (the same code the web UI reaches over /api/v2), so the panel
// cannot drift from the page or the board.
//
// Methods may take a context first: mygo cancels it when the page goes away,
// so a database read left over from a closed panel does not hold anything.
type Panel struct {
	h *Host
}

// NewPanel wires the bindings to the running host. It is separate from Host
// so tests can build one without a tray.
func NewPanel(h *Host) *Panel { return &Panel{h: h} }

// BindPanel registers the service with mygo. Call it before mygo.App.Run:
// the client is written from the registered services, so a late binding would
// be missing from mygo.ts.
func BindPanel(h *Host) {
	mygo.BindAs("Panel", NewPanel(h))
}

// GenerateOnly is `go tool mygo generate`'s way in. mygo writes the client
// from App.Run, and that runs main up to Run: booting the database first would
// open the person's real store just to write a .ts file. With nil host no
// method is ever called, only their signatures are reflected.
func GenerateOnly() error {
	BindPanel(nil)
	return mygo.App.Run()
}

// Config is what the panel needs from the app rather than from the database:
// the version string and whether the person is in a dev build.
type Config struct {
	Version string `json:"version"`
	Dev     bool   `json:"dev"`
}

// Item is one row of the day as the panel shows it.
type Item struct {
	ID      string `json:"id"`
	Title   string `json:"title"`
	Done    bool   `json:"done"`
	Pinned  bool   `json:"pinned"`
	Carried bool   `json:"carried"`
	// Time is "10:00" for a timed item and "" for an all-day one. The panel
	// prints it as-is; formatting a clock is the panel's job, not Go's.
	Time         string `json:"time"`
	Reminder     string `json:"reminder,omitempty"`
	Priority     int    `json:"priority"`
	Important    bool   `json:"important"`
	Urgent       bool   `json:"urgent"`
	Inbox        bool   `json:"inbox"`
	SubtaskDone  int    `json:"subtask_done"`
	SubtaskTotal int    `json:"subtask_total"`
}

// MatrixView groups panel items into the four Eisenhower quadrants.
type MatrixView struct {
	Q1 []Item `json:"q1"`
	Q2 []Item `json:"q2"`
	Q3 []Item `json:"q3"`
	Q4 []Item `json:"q4"`
}

// Carried is a leftover from an earlier day, offered for "move to today".
type Carried struct {
	ID    string `json:"id"`
	Title string `json:"title"`
	// Day is the formatted date string for the day it was left on (e.g. Nov 12).
	Day string `json:"day"`
}

// Device is one board's state line at the bottom of the panel.
type Device struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Online  bool   `json:"online"`
	Battery string `json:"battery"` // "76%", "" when the board never reported
	Climate string `json:"climate"` // "23° 45%", "" without a sensor
	Since   string `json:"since"`   // localized online/offline duration label
}

// ActiveTimer describes one currently running habit positive timer.
type ActiveTimer struct {
	HabitID        string `json:"habit_id"`
	SubprojectID   string `json:"subproject_id"`
	HabitName      string `json:"habit_name"`
	SubprojectName string `json:"subproject_name"`
	StartedAt      string `json:"started_at"`
}

// HabitChip is a compact today check-in chip shown in the menu-bar panel.
type HabitChip struct {
	ID         string  `json:"id"`
	Name       string  `json:"name"`
	DoneToday  bool    `json:"done_today"`
	Simple     bool    `json:"simple"`
	SubID      string  `json:"sub_id"`
	Step       float64 `json:"step"`
	Unit       string  `json:"unit"`
	TodayValue float64 `json:"today_value"`
	HasTimer   bool    `json:"has_timer"`
}

// DayHighlight is a compact upcoming countdown or today's anniversary.
type DayHighlight struct {
	ID        string `json:"id"`
	Title     string `json:"title"`
	Kind      string `json:"kind"` // "countdown" | "anniversary"
	DaysDelta int    `json:"days_delta"`
	Label     string `json:"label"`
}

// TodayView is the panel's whole payload: the day header, the rows, the
// leftovers and the devices. One call keeps each refresh consistent instead
// of painting the sections a round trip at a time.
type TodayView struct {
	Date         string         `json:"date"`    // short date label, e.g. Nov 19
	Weekday      string         `json:"weekday"` // short weekday label, e.g. Wed
	Lunar        string         `json:"lunar"`   // localized lunar date label
	Total        int            `json:"total"`
	Done         int            `json:"done"`
	Items        []Item         `json:"items"`
	Carried      []Carried      `json:"carried"`
	Devices      []Device       `json:"devices"`
	Weather      string         `json:"weather"`
	ActiveTimers []ActiveTimer  `json:"active_timers"`
	Habits       []HabitChip    `json:"habits"`
	Days         []DayHighlight `json:"days"`
}

func formatItemReminder(it store.Item, todayKey string) string {
	if it.ReminderAt == nil || it.Done() {
		return ""
	}
	rem := it.ReminderAt.Local()
	if todayKey != "" && rem.Format(store.DateLayout) == todayKey {
		return rem.Format("15:04")
	}
	return rem.Format("01-02 15:04")
}

func buildHabitChipsAndTimers(habits []store.Habit, timers []store.HabitTimer) ([]HabitChip, []ActiveTimer) {
	timerBySub := make(map[string]bool, len(timers))
	timerByHabit := make(map[string]bool, len(timers))
	active := make([]ActiveTimer, 0, len(timers))
	for _, tm := range timers {
		timerBySub[tm.SubprojectID] = true
		timerByHabit[tm.HabitID] = true
		active = append(active, ActiveTimer{
			HabitID:        tm.HabitID,
			SubprojectID:   tm.SubprojectID,
			HabitName:      tm.HabitName,
			SubprojectName: tm.SubprojectName,
			StartedAt:      tm.StartedAt.UTC().Format(time.RFC3339),
		})
	}
	chips := make([]HabitChip, 0, len(habits))
	for _, h := range habits {
		chip := HabitChip{
			ID:        h.ID,
			Name:      h.Name,
			DoneToday: h.DoneToday,
			HasTimer:  timerByHabit[h.ID],
		}
		if len(h.Subprojects) == 1 {
			sp := h.Subprojects[0]
			chip.SubID = sp.ID
			chip.Step = sp.Step
			if chip.Step <= 0 {
				chip.Step = 1
			}
			chip.Unit = sp.Unit
			chip.TodayValue = sp.TodayTotal
			chip.Simple = sp.Kind != store.SubprojectKindTimed && string(sp.Kind) != "duration"
			if timerBySub[sp.ID] {
				chip.HasTimer = true
			}
		} else if len(h.Subprojects) > 1 {
			sp := h.Subprojects[0]
			chip.SubID = sp.ID
			chip.Step = sp.Step
			chip.Unit = sp.Unit
			for _, s := range h.Subprojects {
				chip.TodayValue += s.TodayTotal
			}
		}
		chips = append(chips, chip)
	}
	return chips, active
}

func buildDayHighlights(events []store.DayEvent, todayKey string, lang ...string) []DayHighlight {
	l := i18n.LangZH
	if len(lang) > 0 && lang[0] == i18n.LangEN {
		l = i18n.LangEN
	}
	out := make([]DayHighlight, 0, 3)
	today, err := time.Parse(store.DateLayout, todayKey)
	if err != nil {
		return out
	}
	for _, ev := range events {
		if len(out) >= 3 {
			break
		}
		switch ev.Kind {
		case store.DayKindCountdown:
			if ev.Done || ev.DaysDelta < 0 || ev.DaysDelta > 7 {
				continue
			}
			label := i18n.Pick(l, "今天", "Today")
			if ev.DaysDelta > 0 {
				if l == i18n.LangEN {
					label = fmt.Sprintf("in %dd", ev.DaysDelta)
				} else {
					label = fmt.Sprintf("还有 %d 天", ev.DaysDelta)
				}
			}
			out = append(out, DayHighlight{
				ID:        ev.ID,
				Title:     ev.Title,
				Kind:      "countdown",
				DaysDelta: ev.DaysDelta,
				Label:     label,
			})
		case store.DayKindCountup:
			target, perr := time.Parse(store.DateLayout, strings.TrimSpace(ev.TargetDate))
			if perr != nil || ev.DaysDelta < 0 {
				continue
			}
			if target.Month() != today.Month() || target.Day() != today.Day() {
				continue
			}
			years := today.Year() - target.Year()
			label := i18n.Pick(l, "今天", "Today")
			if years > 0 {
				if l == i18n.LangEN {
					label = fmt.Sprintf("Year %d", years)
				} else {
					label = fmt.Sprintf("第 %d 年", years)
				}
			}
			out = append(out, DayHighlight{
				ID:        ev.ID,
				Title:     ev.Title,
				Kind:      "anniversary",
				DaysDelta: ev.DaysDelta,
				Label:     label,
			})
		}
	}
	return out
}

func localizedTodayHeader(dayKey, dateLabel, weekday, lunar, lang string) (string, string, string) {
	if lang != i18n.LangEN {
		return dateLabel, weekday, lunar
	}
	t, err := time.Parse(store.DateLayout, strings.TrimSpace(dayKey))
	if err != nil {
		t = time.Now()
	}
	return t.Format("Jan 2"), t.Format("Mon"), ""
}

// Today assembles the panel. A stale clock in the panel is impossible: the
// service reads the same clock the board and the page do.
func (p *Panel) Today(ctx context.Context) (TodayView, error) {
	if p == nil || p.h == nil {
		return TodayView{}, errNoHost
	}
	lang := p.h.lang()
	if p.h.isRemote() {
		// Prefer single-roundtrip /api/v2/bootstrap; gracefully fall back to /today.
		if boot, err := p.h.remote.Bootstrap(ctx); err == nil && boot.Today.Day.Key != "" {
			todayKey := boot.Today.Day.Key
			dateStr, weekdayStr, lunarStr := localizedTodayHeader(
				todayKey, boot.Today.Day.Label, boot.Today.Day.Weekday, boot.Today.Day.Lunar, lang,
			)
			out := TodayView{
				Date:         dateStr,
				Weekday:      weekdayStr,
				Lunar:        lunarStr,
				Total:        boot.Today.Total,
				Done:         boot.Today.Done,
				Weather:      boot.Today.Weather,
				Items:        make([]Item, 0, len(boot.Today.Items)),
				Carried:      make([]Carried, 0, len(boot.Today.Carried)),
				Devices:      make([]Device, 0, len(boot.Devices.Devices)),
				ActiveTimers: []ActiveTimer{},
				Habits:       []HabitChip{},
				Days:         []DayHighlight{},
			}
			for _, it := range boot.Today.Items {
				pi := panelItem(it)
				pi.Reminder = formatItemReminder(it, todayKey)
				out.Items = append(out.Items, pi)
			}
			for _, c := range boot.Today.Carried {
				out.Carried = append(out.Carried, Carried{ID: c.ID, Title: c.Title, Day: c.DayLabel})
			}
			for _, dv := range boot.Devices.Devices {
				out.Devices = append(out.Devices, deviceRow(server.HostDevice{
					ID: dv.ID, Name: dv.Name, Online: dv.Online,
					LastSeen: dv.LastSeenAt,
					Battery:  dv.BatteryMV,
					BatteryP: remoteBatteryPercent(dv.BatteryMV),
					TempC:    dv.TempC,
					Humidity: dv.Humidity,
				}, lang))
			}
			out.Habits, out.ActiveTimers = buildHabitChipsAndTimers(boot.Habits.Habits, boot.Habits.ActiveTimers)
			out.Days = buildDayHighlights(boot.Days.Events, todayKey, lang)
			return out, nil
		}

		view, err := p.h.remote.Today(ctx)
		if err != nil {
			return TodayView{}, err
		}
		todayKey := view.Day.Key
		dateStr, weekdayStr, lunarStr := localizedTodayHeader(
			todayKey, view.Day.Label, view.Day.Weekday, view.Day.Lunar, lang,
		)
		out := TodayView{
			Date:         dateStr,
			Weekday:      weekdayStr,
			Lunar:        lunarStr,
			Total:        view.Total,
			Done:         view.Done,
			Weather:      view.Weather,
			Items:        make([]Item, 0, len(view.Items)),
			Carried:      make([]Carried, 0, len(view.Carried)),
			Devices:      []Device{},
			ActiveTimers: []ActiveTimer{},
			Habits:       []HabitChip{},
			Days:         []DayHighlight{},
		}
		for _, it := range view.Items {
			pi := panelItem(it)
			pi.Reminder = formatItemReminder(it, todayKey)
			out.Items = append(out.Items, pi)
		}
		for _, c := range view.Carried {
			out.Carried = append(out.Carried, Carried{ID: c.ID, Title: c.Title, Day: c.DayLabel})
		}
		if devices, err := p.h.remoteDevicesAsHost(ctx); err == nil {
			for _, d := range devices {
				out.Devices = append(out.Devices, deviceRow(d, lang))
			}
		}
		return out, nil
	}
	svc := p.h.srv.Service()
	view, err := svc.Today(ctx, server.Hint{})
	if err != nil {
		return TodayView{}, err
	}
	todayKey := view.Day.Key
	dateStr, weekdayStr, lunarStr := localizedTodayHeader(
		todayKey, view.Day.Label, view.Day.Weekday, view.Day.Lunar.Label, lang,
	)
	out := TodayView{
		Date:         dateStr,
		Weekday:      weekdayStr,
		Lunar:        lunarStr,
		Total:        view.Total,
		Done:         view.Done,
		Weather:      view.WeatherLine,
		Items:        make([]Item, 0, len(view.Items)),
		Carried:      make([]Carried, 0, len(view.Carried)),
		Devices:      []Device{},
		ActiveTimers: []ActiveTimer{},
		Habits:       []HabitChip{},
		Days:         []DayHighlight{},
	}
	for _, it := range view.Items {
		pi := panelItem(it)
		pi.Reminder = formatItemReminder(it, todayKey)
		out.Items = append(out.Items, pi)
	}
	for _, c := range view.Carried {
		out.Carried = append(out.Carried, Carried{ID: c.ID, Title: c.Title, Day: c.DayLabel})
	}
	devices, err := p.h.srv.Devices(ctx)
	if err != nil {
		return TodayView{}, err
	}
	for _, d := range devices {
		out.Devices = append(out.Devices, deviceRow(d, p.h.lang()))
	}
	if habits, timers, _, herr := p.h.srv.HostHabitsAndTimers(ctx); herr == nil {
		out.Habits, out.ActiveTimers = buildHabitChipsAndTimers(habits, timers)
	}
	if events, dToday, derr := p.h.srv.HostDayEvents(ctx); derr == nil {
		out.Days = buildDayHighlights(events, dToday, p.h.lang())
	}
	return out, nil
}

// QuickCheckinHabit records one default-step check-in for a simple habit chip.
func (p *Panel) QuickCheckinHabit(ctx context.Context, habitID, subprojectID string, step float64) error {
	if p == nil || p.h == nil {
		return errNoHost
	}
	habitID = strings.TrimSpace(habitID)
	subprojectID = strings.TrimSpace(subprojectID)
	if habitID == "" || subprojectID == "" {
		return fmt.Errorf("缺少习惯或子项目编号")
	}
	if step <= 0 {
		step = 1
	}
	if p.h.isRemote() {
		if err := p.h.remote.CheckinHabit(ctx, habitID, subprojectID, step); err != nil {
			return err
		}
		p.h.kick()
		return nil
	}
	if err := p.h.srv.QuickCheckinHabit(ctx, habitID, subprojectID, step); err != nil {
		return err
	}
	p.h.kick()
	return nil
}

// StopHabitTimer stops and commits a running positive habit timer.
func (p *Panel) StopHabitTimer(ctx context.Context, habitID, subprojectID string) error {
	if p == nil || p.h == nil {
		return errNoHost
	}
	habitID = strings.TrimSpace(habitID)
	subprojectID = strings.TrimSpace(subprojectID)
	if habitID == "" || subprojectID == "" {
		return fmt.Errorf("缺少习惯或子项目编号")
	}
	if p.h.isRemote() {
		if err := p.h.remote.StopHabitTimer(ctx, habitID, subprojectID); err != nil {
			return err
		}
		p.h.kick()
		return nil
	}
	if err := p.h.srv.StopHabitTimer(ctx, habitID, subprojectID); err != nil {
		return err
	}
	p.h.kick()
	return nil
}

func panelItem(it store.Item) Item {
	subDone := 0
	for _, st := range it.Subtasks {
		if st.Done {
			subDone++
		}
	}
	out := Item{
		ID:           it.ID,
		Title:        it.Title,
		Done:         it.Done(),
		Pinned:       it.Pinned,
		Carried:      it.CarriedFrom != "",
		Priority:     it.Priority,
		Important:    it.Important,
		Urgent:       it.Urgent,
		Inbox:        it.Inbox,
		SubtaskDone:  subDone,
		SubtaskTotal: len(it.Subtasks),
	}
	if it.StartsAt != nil && !it.AllDay {
		out.Time = it.StartsAt.Format("15:04")
	}
	return out
}

func panelItems(items []store.Item) []Item {
	out := make([]Item, 0, len(items))
	for _, it := range items {
		out = append(out, panelItem(it))
	}
	return out
}

// Inbox returns unscheduled inbox items in either local or remote mode.
func (p *Panel) Inbox(ctx context.Context) ([]Item, error) {
	if p == nil || p.h == nil {
		return nil, errNoHost
	}
	if p.h.isRemote() {
		items, err := p.h.remote.Inbox(ctx)
		if err != nil {
			return nil, err
		}
		return panelItems(items), nil
	}
	items, err := p.h.srv.Store().InboxItems(ctx)
	if err != nil {
		return nil, err
	}
	return panelItems(items), nil
}

// Matrix returns open items grouped into Q1..Q4 in either local or remote mode.
func (p *Panel) Matrix(ctx context.Context) (MatrixView, error) {
	if p == nil || p.h == nil {
		return MatrixView{}, errNoHost
	}
	var m store.Matrix
	var err error
	if p.h.isRemote() {
		m, err = p.h.remote.Matrix(ctx, false, "")
	} else {
		m, err = p.h.srv.Store().MatrixItems(ctx, false, "")
	}
	if err != nil {
		return MatrixView{}, err
	}
	return MatrixView{
		Q1: panelItems(m.Q1),
		Q2: panelItems(m.Q2),
		Q3: panelItems(m.Q3),
		Q4: panelItems(m.Q4),
	}, nil
}

// QuickAddInbox saves a quick-add line straight to the inbox (local or remote).
func (p *Panel) QuickAddInbox(ctx context.Context, text string) (Item, error) {
	if p == nil || p.h == nil {
		return Item{}, errNoHost
	}
	if strings.TrimSpace(text) == "" {
		return Item{}, fmt.Errorf("先写点什么")
	}
	if p.h.isRemote() {
		it, err := p.h.remote.QuickAddInbox(ctx, text)
		if err != nil {
			return Item{}, err
		}
		return panelItem(it), nil
	}
	it, err := p.h.srv.Service().CreateItem(ctx, server.ItemInput{Raw: text, Inbox: true})
	if err != nil {
		return Item{}, err
	}
	return panelItem(it), nil
}

// MoveQuadrant moves an item into Eisenhower quadrant 1..4 (local or remote).
func (p *Panel) MoveQuadrant(ctx context.Context, id string, quadrant int) error {
	if p == nil || p.h == nil {
		return errNoHost
	}
	if strings.TrimSpace(id) == "" {
		return fmt.Errorf("缺事项 id")
	}
	var important, urgent bool
	var priority int
	switch quadrant {
	case 1:
		important, urgent, priority = true, true, 3
	case 2:
		important, urgent, priority = true, false, 2
	case 3:
		important, urgent, priority = false, true, 1
	case 4:
		important, urgent, priority = false, false, 0
	default:
		return fmt.Errorf("象限只能是 1–4")
	}
	if p.h.isRemote() {
		if err := p.h.remote.PatchItem(ctx, id, map[string]any{
			"important": important,
			"urgent":    urgent,
			"priority":  priority,
		}); err != nil {
			return err
		}
		p.h.kick()
		return nil
	}
	if _, err := p.h.srv.Store().UpdateItem(ctx, id, store.Patch{
		Important: &important,
		Urgent:    &urgent,
		Priority:  &priority,
	}, time.Local); err != nil {
		return err
	}
	p.h.srv.ForceFullRefresh()
	p.h.kick()
	return nil
}

// RestartApp gracefully spawns a new instance after a short delay (so the
// single-instance lock is released) and quits the current process.
func (p *Panel) RestartApp() error {
	if p == nil || p.h == nil {
		return errNoHost
	}
	exe, err := os.Executable()
	if err != nil {
		return fmt.Errorf("无法定位程序路径：%w", err)
	}
	target := exe
	if runtime.GOOS == "darwin" {
		if idx := strings.Index(exe, ".app/Contents/MacOS/"); idx >= 0 {
			bundle := filepath.Clean(exe[:idx+4])
			cmd := exec.Command("sh", "-c", `sleep 1; exec open -n "$1"`, "_", bundle)
			if err := cmd.Start(); err != nil {
				return fmt.Errorf("重启失败：%w", err)
			}
			p.h.quitApp()
			return nil
		}
	}
	cmd := exec.Command("sh", "-c", `sleep 1; exec "$1"`, "_", target)
	if err := cmd.Start(); err != nil {
		return fmt.Errorf("重启失败：%w", err)
	}
	p.h.quitApp()
	return nil
}

func deviceRow(d server.HostDevice, lang ...string) Device {
	out := Device{
		ID:      d.ID,
		Name:    d.Name,
		Online:  d.Online,
		Battery: batteryLabel(d.BatteryP),
		Climate: climateLabel(d.TempC, d.Humidity),
		Since:   sinceLabel(d.Online, d.LastSeen, lang...),
	}
	return out
}

func batteryLabel(pct int) string {
	if pct < 0 {
		return ""
	}
	return fmt.Sprintf("%d%%", pct)
}

func climateLabel(temp, humidity float64) string {
	switch {
	case temp == 0 && humidity == 0:
		return ""
	case humidity == 0:
		return fmt.Sprintf("%.0f°", temp)
	default:
		return fmt.Sprintf("%.0f° %.0f%%", temp, humidity)
	}
}

func sinceLabel(online bool, lastSeen *time.Time, lang ...string) string {
	l := i18n.LangZH
	if len(lang) > 0 && lang[0] == i18n.LangEN {
		l = i18n.LangEN
	}
	if online {
		return i18n.Pick(l, "在线", "Online")
	}
	if lastSeen == nil {
		return i18n.Pick(l, "从未上线", "Never online")
	}
	return i18n.Pick(l, "离线 ", "Offline ") + humanSince(time.Since(*lastSeen), l)
}

// SetDone ticks one row. It writes through Server.SetItemDone, which is the
// same path the tray menu uses: the board is asked for a fresh frame and the
// op log stays out of it (ops only dedupe device acknowledgements).
func (p *Panel) SetDone(ctx context.Context, id string, done bool) error {
	if p == nil || p.h == nil {
		return errNoHost
	}
	if strings.TrimSpace(id) == "" {
		return fmt.Errorf("缺事项 id")
	}
	if p.h.isRemote() {
		status := store.StatusOpen
		if done {
			status = store.StatusDone
		}
		return p.h.remote.SetStatus(ctx, id, status)
	}
	return p.h.srv.SetItemDone(ctx, id, done)
}

// Add stores one line of natural language, exactly like the quick-add box on
// the page: the parser is the only difference between a natural-language dated task and a
// title with a date.
func (p *Panel) Add(ctx context.Context, text string) (Item, error) {
	if p == nil || p.h == nil {
		return Item{}, errNoHost
	}
	if strings.TrimSpace(text) == "" {
		return Item{}, fmt.Errorf("先写点什么")
	}
	if p.h.isRemote() {
		it, err := p.h.remote.CreateItem(ctx, text)
		if err != nil {
			return Item{}, err
		}
		return panelItem(it), nil
	}
	svc := p.h.srv.Service()
	it, err := svc.CreateItem(ctx, server.ItemInput{Raw: text})
	if err != nil {
		return Item{}, err
	}
	return panelItem(it), nil
}

// Parse previews what the parser understood, for the tags under the input.
func (p *Panel) Parse(ctx context.Context, text string) ([]string, error) {
	if p == nil || p.h == nil {
		return nil, errNoHost
	}
	if p.h.isRemote() {
		q, err := p.h.remote.Parse(ctx, text)
		if err != nil {
			return nil, err
		}
		out := make([]string, 0, len(q.Tags))
		for _, t := range q.Tags {
			out = append(out, t.Label)
		}
		return out, nil
	}
	svc := p.h.srv.Service()
	q, err := svc.Parse(ctx, text)
	if err != nil {
		return nil, err
	}
	out := make([]string, 0, 3)
	if q.Date != "" {
		if d, err := time.ParseInLocation(store.DateLayout, q.Date, time.Local); err == nil {
			out = append(out, d.Format("1月2日"))
		}
	}
	if q.Time != "" {
		out = append(out, q.Time)
	}
	if q.RRule != "" {
		out = append(out, "重复")
	}
	return out, nil
}

// Tags is Parse with the verbatim slices: the panel draws one chip per tag and
// removes a chip by cutting its Text out of the draft, so the label (which is
// normalized) is not enough.
func (p *Panel) Tags(ctx context.Context, text string) ([]Tag, error) {
	if p == nil || p.h == nil {
		return nil, errNoHost
	}
	if p.h.isRemote() {
		q, err := p.h.remote.Parse(ctx, text)
		if err != nil {
			return nil, err
		}
		return q.Tags, nil
	}
	q, err := p.h.srv.Service().Parse(ctx, text)
	if err != nil {
		return nil, err
	}
	out := make([]Tag, 0, len(q.Fragments))
	for _, f := range q.Fragments {
		label := f.Text
		switch f.Kind {
		case "date":
			if d, err := time.ParseInLocation(store.DateLayout, q.Date, time.Local); err == nil {
				label = d.Format("1月2日")
			}
		case "time":
			label = q.Time
		case "repeat":
			label = repeatLabel(q.RRule)
		case "category":
			label = "#" + q.Category
		case "priority":
			label = f.Text
		}
		out = append(out, Tag{Kind: f.Kind, Label: label, Text: f.Text})
	}
	return out, nil
}

// repeatLabel names a rule in the fewest words the panel can show.
func repeatLabel(expr string) string {
	switch {
	case strings.HasPrefix(expr, "FREQ=DAILY"):
		return "每天"
	case strings.HasPrefix(expr, "FREQ=WEEKLY"):
		return "每周"
	case strings.HasPrefix(expr, "FREQ=MONTHLY"):
		return "每月"
	default:
		return "重复"
	}
}

// PreviewSound asks one board for its test tone. The flag lives in memory
// until the board's next poll, so pressing twice before it polls is harmless.
func (p *Panel) PreviewSound(ctx context.Context, deviceID string) error {
	if p == nil || p.h == nil {
		return errNoHost
	}
	if strings.TrimSpace(deviceID) == "" {
		return fmt.Errorf("缺设备 id")
	}
	if p.h.isRemote() {
		return p.h.remote.PreviewSound(ctx, deviceID)
	}
	p.h.srv.RequestPreview(deviceID)
	p.h.srv.ForceRefresh(deviceID)
	return nil
}

// RefreshDevice forces one board to rebuild its frame on the next poll, which
// is what the "refresh now" action under a device means everywhere else.
func (p *Panel) RefreshDevice(ctx context.Context, deviceID string) error {
	if p == nil || p.h == nil {
		return errNoHost
	}
	if strings.TrimSpace(deviceID) == "" {
		return fmt.Errorf("缺设备 id")
	}
	if p.h.isRemote() {
		return p.h.remote.RefreshDevice(ctx, deviceID)
	}
	p.h.srv.ForceRefresh(deviceID)
	return nil
}

// RefreshAll is the panel's refresh button: every board rebuilds on its next
// poll, which is what "refresh" means in the tray and on the page alike.
func (p *Panel) RefreshAll(ctx context.Context) error {
	if p == nil || p.h == nil {
		return errNoHost
	}
	if p.h.isRemote() {
		p.h.kick()
		return nil
	}
	p.h.srv.ForceFullRefresh()
	p.h.kick()
	return nil
}

// Carry moves leftovers to today: one by id, or every leftover with all.
// The result is the number moved; skipped leftovers carry their reason.
func (p *Panel) Carry(ctx context.Context, ids []string, all bool) (CarryResult, error) {
	if p == nil || p.h == nil {
		return CarryResult{}, errNoHost
	}
	if p.h.isRemote() {
		return p.h.remote.Carry(ctx, ids, all)
	}
	res, err := p.h.srv.Service().Carry(ctx, ids, all)
	if err != nil {
		return CarryResult{}, err
	}
	return CarryResult{Moved: res.Moved, Skipped: res.Skipped}, nil
}

// CarryResult is what a carry moved and what it refused, with a reason.
type CarryResult struct {
	Moved   int               `json:"moved"`
	Skipped map[string]string `json:"skipped"`
}

// Settings returns the stored values with secrets masked, the same map the
// settings page shows. Update goes through Server so the tray menu rebuilds
// when a title-relevant key changes.
func (p *Panel) Settings(ctx context.Context) (map[string]string, error) {
	if p == nil || p.h == nil {
		return nil, errNoHost
	}
	if p.h.isRemote() {
		st, _, _, err := p.h.remote.Settings(ctx)
		return st, err
	}
	return p.h.srv.Service().Settings(ctx)
}

// UpdateSettings writes a diff. Empty values delete nothing: the page sends
// only what changed, and PutSettings keeps the rest.
//
// The rules live on the server side (PatchSettings), not here: the same
// settings are reachable from the browser's PATCH, and a binding that only
// checked IsKnownSetting would let the panel store a value the web route
// refuses — worst of all an auth_ row.
func (p *Panel) UpdateSettings(ctx context.Context, diff map[string]string) error {
	if p == nil || p.h == nil {
		return errNoHost
	}
	if len(diff) == 0 {
		return nil
	}
	if p.h.isRemote() {
		return p.h.remote.UpdateSettings(ctx, diff)
	}
	_, err := p.h.srv.PatchSettings(ctx, diff)
	return err
}

// Version is what the About pane prints.
func (p *Panel) Version() Config {
	return Config{Version: Version, Dev: p.h.dev}
}

// Prefs is the small slice of settings the shell needs before it draws:
// the theme, the color-blind switch and the language of the day header. It is
// separate from Settings so the panel can paint without waiting for the whole
// settings snapshot.
func (p *Panel) Prefs(ctx context.Context) (Prefs, error) {
	if p == nil || p.h == nil {
		return Prefs{}, errNoHost
	}
	var st map[string]string
	var err error
	if p.h.isRemote() {
		st, _, _, err = p.h.remote.Settings(ctx)
		if err != nil {
			// Return local mode metadata alongside friendly error so the UI can
			// still show the backend switcher when remote is unreachable.
			return Prefs{
				UIStyle:      store.DefaultUIStyle,
				UIStyleLight: store.DefaultUIStyleLight,
				UIStyleDark:  store.DefaultUIStyleDark,
				Dev:          p.h.dev,
				Version:      Version,
				BackendMode:  p.h.mode,
				RemoteURL:    p.h.remoteBaseURL(),
			}, err
		}
	} else {
		st, err = p.h.srv.Service().Settings(ctx)
		if err != nil {
			return Prefs{}, err
		}
	}
	uiStyle := store.NormalizeUIStyle(strings.TrimSpace(st["ui_style"]))
	if uiStyle == "" {
		uiStyle = store.DefaultUIStyle
	}
	uiStyleLight := strings.TrimSpace(st["ui_style_light"])
	if store.IsValidUIStyleLight(uiStyleLight) {
		uiStyleLight = store.NormalizeUIStyle(uiStyleLight)
	} else {
		uiStyleLight = store.DefaultUIStyleLight
	}
	uiStyleDark := store.NormalizeUIStyle(strings.TrimSpace(st["ui_style_dark"]))
	if uiStyleDark == "" {
		uiStyleDark = store.DefaultUIStyleDark
	}
	p.h.syncNativeThemeIfIdle(st["theme"], uiStyle)
	return Prefs{
		Theme:        st["theme"],
		UIStyle:      uiStyle,
		UIStyleLight: uiStyleLight,
		UIStyleDark:  uiStyleDark,
		ColorBlind:   st["color_blind"] == "true",
		Dev:          p.h.dev,
		Version:      Version,
		BackendMode:  p.h.mode,
		RemoteURL:    p.h.remoteBaseURL(),
	}, nil
}

// Prefs mirrors the settings the shell reads on every open.
type Prefs struct {
	Theme        string `json:"theme"`
	UIStyle      string `json:"ui_style"`
	UIStyleLight string `json:"ui_style_light"`
	UIStyleDark  string `json:"ui_style_dark"`
	ColorBlind   bool   `json:"color_blind"`
	Dev          bool   `json:"dev"`
	Version      string `json:"version"`
	BackendMode  string `json:"backend_mode,omitempty"`
	RemoteURL    string `json:"remote_url,omitempty"`
}

// OpenSettings opens the settings window on one tab: "", "devices",
// "display", "network", "data" or "about".
func (p *Panel) OpenSettings(ctx context.Context, tab string) error {
	p.h.openSettings(tab)
	return nil
}

// SettingsReady reveals the settings window after its theme and content render.
func (p *Panel) SettingsReady(ctx context.Context) error {
	if win := mygo.CallerWindow(ctx); win != nil && win == p.h.settingsWindow {
		win.Show()
	}
	return nil
}

// OpenPage opens a page of the web UI inside the embedded workspace window.
func (p *Panel) OpenPage(ctx context.Context, path string) error {
	p.h.openWebWindow(path)
	return nil
}

// OpenWebPath opens a path on the active local or remote Today web server
// (for example "/settings#devices") inside the embedded workspace window.
func (p *Panel) OpenWebPath(path string) error {
	if p == nil || p.h == nil {
		return errNoHost
	}
	p.h.openWebWindow(path)
	return nil
}

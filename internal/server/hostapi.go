package server

import (
	"context"
	"time"

	"today/internal/store"
)

// HostItem is one row the tray menu shows. It carries only what a menu needs:
// id, title, time, reminder, and whether it is done.
type HostItem struct {
	ID         string
	Title      string
	Done       bool
	At         *time.Time // start time for timed items; nil for all-day
	ReminderAt *time.Time // reminder timestamp if configured
	AllDay     bool
}

// HostDevice is one device as the menu and the settings card show it.
type HostDevice struct {
	ID             string
	Name           string
	Online         bool
	LastSeen       *time.Time
	Battery        int     // millivolts, as the board reports it
	BatteryP       int     // percent, mapped like the panel widget; -1 unknown
	TempC          float64 // 0 when the board has no climate reading
	Humidity       float64
	Firmware       string
	City           string
	Theme          string
	EffectiveTheme string
}

// OnlineWindow is the freshness that counts as "online": the board reports
// every 60 s, so three misses in a row means it is not there.
const OnlineWindow = 3 * time.Minute

// TodayItems returns today's visible items in display order. The tray uses it
// to render the checkboxes without importing store.
func (s *Server) TodayItems(ctx context.Context) ([]HostItem, error) {
	day, _, err := s.Today(ctx)
	if err != nil {
		return nil, err
	}
	items, err := s.st.ItemsOn(ctx, day.Format(store.DateLayout))
	if err != nil {
		return nil, err
	}
	out := make([]HostItem, 0, len(items))
	for _, it := range items {
		if it.Status == store.StatusCancelled {
			continue
		}
		out = append(out, HostItem{
			ID: it.ID, Title: it.Title, Done: it.Done(),
			At: it.StartsAt, ReminderAt: it.ReminderAt, AllDay: it.AllDay,
		})
	}
	return out, nil
}

// HostHabitsAndTimers returns active habits and running timers for the Mac panel/tray.
func (s *Server) HostHabitsAndTimers(ctx context.Context) ([]store.Habit, []store.HabitTimer, string, error) {
	todayKey, _ := s.localTodayKeyFor(ctx, s.st)
	habits, err := s.st.ListHabits(ctx, todayKey, false)
	if err != nil {
		return nil, nil, todayKey, err
	}
	timers, err := s.st.ListActiveHabitTimers(ctx)
	if err != nil {
		return habits, nil, todayKey, err
	}
	return habits, timers, todayKey, nil
}

// HostActiveHabitTimers returns only currently running habit timers for the tray.
func (s *Server) HostActiveHabitTimers(ctx context.Context) ([]store.HabitTimer, error) {
	return s.st.ListActiveHabitTimers(ctx)
}

// HostDayEvents returns countdown/countup day events relative to local today.
func (s *Server) HostDayEvents(ctx context.Context) ([]store.DayEvent, string, error) {
	todayKey, _ := s.localTodayKeyFor(ctx, s.st)
	events, err := s.st.ListDayEvents(ctx, todayKey)
	return events, todayKey, err
}

// QuickCheckinHabit records one default step check-in for the Mac panel.
func (s *Server) QuickCheckinHabit(ctx context.Context, habitID, subprojectID string, step float64) error {
	if step <= 0 {
		step = 1
	}
	todayKey, _ := s.localTodayKeyFor(ctx, s.st)
	_, err := s.st.CheckinHabit(ctx, habitID, todayKey, "", "", []store.HabitCheckinEntry{{
		SubprojectID: subprojectID,
		Value:        step,
	}})
	if err == nil {
		s.st.BumpRev()
	}
	return err
}

// StopHabitTimer stops and commits a running positive habit timer for the Mac panel.
func (s *Server) StopHabitTimer(ctx context.Context, habitID, subprojectID string) error {
	todayKey, _ := s.localTodayKeyFor(ctx, s.st)
	_, _, err := s.st.StopHabitTimer(ctx, habitID, subprojectID, todayKey, "", "", true)
	if err == nil {
		s.st.BumpRev()
	}
	return err
}

// SetItemDone toggles one item through the same store write the web page's
// checkbox uses, and asks every board for a fresh frame so the row shows up
// quickly. No ops row is written: ops exists to de-duplicate a device
// re-sending the same acknowledgement, and the menu has no such outbox. A
// device that had the old state simply gets the new frame and re-renders.
func (s *Server) SetItemDone(ctx context.Context, id string, done bool) error {
	status := store.StatusOpen
	if done {
		status = store.StatusDone
	}
	if err := s.st.SetStatus(ctx, id, status); err != nil {
		return err
	}
	s.ForceFullRefresh()
	return nil
}

// batteryPercent maps a cell voltage to 0..100, or -1 when the board reports
// no usable reading. The curve matches firmware/src/widgets.cpp and the web
// page; it lives here so the host does not have to import firmware numbers.
func batteryPercent(mv int) int {
	if mv < 2500 {
		return -1
	}
	if mv >= 4200 {
		return 100
	}
	if mv <= 2500 {
		return 0
	}
	return (mv - 2500) * 100 / (4200 - 2500)
}

// Devices returns the device list with the fields the menu shows.
func (s *Server) Devices(ctx context.Context) ([]HostDevice, error) {
	devices, err := s.st.Devices(ctx)
	if err != nil {
		return nil, err
	}
	st, _ := s.st.Settings(ctx)
	defaultTheme := st["board_theme"]
	if !store.IsValidBoardTheme(defaultTheme) {
		defaultTheme = store.DefaultBoardTheme
	}
	now := time.Now()
	out := make([]HostDevice, 0, len(devices))
	for _, d := range devices {
		if d.RevokedAt != nil {
			continue
		}
		effectiveTheme := defaultTheme
		if store.IsValidBoardTheme(d.Theme) {
			effectiveTheme = d.Theme
		}
		online := d.LastSeenAt != nil && now.Sub(*d.LastSeenAt) <= OnlineWindow
		out = append(out, HostDevice{
			ID: d.ID, Name: d.Name, Online: online, LastSeen: d.LastSeenAt,
			Battery: d.BatteryMV, BatteryP: batteryPercent(d.BatteryMV),
			TempC: d.TempC, Humidity: d.Humidity,
			Firmware: st["firmware_version"], City: st["weather_city_"+d.ID],
			Theme: d.Theme, EffectiveTheme: effectiveTheme,
		})
	}
	return out, nil
}

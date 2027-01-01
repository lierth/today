package server

import (
	"fmt"
	"net/http"
	"strings"
	"time"

	"today/internal/frame"
	"today/internal/store"
)

func (s *Server) registerTimelineAPI(m *http.ServeMux) {
	m.HandleFunc("GET /api/v2/timeline", s.requireSession(s.apiTimeline))
}

func (s *Server) apiTimeline(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	t := s.tenantFor(r)
	todayKey, loc := s.localTodayKeyFor(ctx, t.st)
	localNow := s.clock().In(loc)
	todayYear := localNow.Year()

	q := r.URL.Query()
	from := strings.TrimSpace(q.Get("from"))
	to := strings.TrimSpace(q.Get("to"))
	if from == "" {
		from = fmt.Sprintf("%04d-01-01", todayYear-1)
	}
	if to == "" {
		to = fmt.Sprintf("%04d-12-31", todayYear+1)
	}

	fromTime, err := time.Parse(store.DateLayout, from)
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, "开始日期格式须为 YYYY-MM-DD")
		return
	}
	toTime, err := time.Parse(store.DateLayout, to)
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, "结束日期格式须为 YYYY-MM-DD")
		return
	}
	if fromTime.Year() < 1901 || fromTime.Year() > 2100 || toTime.Year() < 1901 || toTime.Year() > 2100 {
		writeAPIError(w, http.StatusBadRequest, "年份须在 1901 到 2100 之间")
		return
	}
	if toTime.Before(fromTime) {
		writeAPIError(w, http.StatusBadRequest, "开始日期不能晚于结束日期")
		return
	}
	if toTime.After(fromTime.AddDate(5, 0, 0)) {
		writeAPIError(w, http.StatusBadRequest, "查询跨度不能超过 5 年")
		return
	}

	earliestYear, err := t.st.EarliestTimelineYear(ctx, todayYear, loc)
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, s.explain(err, "时间轴读取失败"))
		return
	}
	taskDays, err := t.st.ListTimelineTaskDays(ctx, from, to, loc)
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, s.explain(err, "时间轴读取失败"))
		return
	}
	if taskDays == nil {
		taskDays = []store.TimelineTaskDay{}
	}

	rawAlmanac := frame.RangeAlmanacEvents(fromTime.Year(), toTime.Year())
	almanac := make([]frame.AlmanacEvent, 0, len(rawAlmanac))
	for _, ev := range rawAlmanac {
		if ev.Date >= from && ev.Date <= to {
			almanac = append(almanac, ev)
		}
	}

	resp := map[string]any{
		"today":         todayKey,
		"from":          from,
		"to":            to,
		"earliest_year": earliestYear,
		"almanac":       almanac,
		"task_days":     taskDays,
	}
	if nh := frame.NextHolidayBreak(localNow); nh != nil {
		resp["next_holiday"] = nh
	}
	writeJSON(w, http.StatusOK, resp)
}

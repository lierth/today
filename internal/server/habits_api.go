package server

import (
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"

	"today/internal/store"
)

const maxMediaBytes = 5 << 20 // 5 MiB

var validMediaName = regexp.MustCompile(`^[a-f0-9-]{36}\.(jpg|png|webp)$`)

func (s *Server) registerHabitsAPI(m *http.ServeMux) {
	m.HandleFunc("GET /api/v2/habits", s.requireSession(s.apiHabitsList))
	m.HandleFunc("POST /api/v2/habits", s.requireSession(s.apiHabitCreate))
	m.HandleFunc("PATCH /api/v2/habits/{id}", s.requireSession(s.apiHabitUpdate))
	m.HandleFunc("DELETE /api/v2/habits/{id}", s.requireSession(s.apiHabitDelete))

	m.HandleFunc("POST /api/v2/habits/groups", s.requireSession(s.apiHabitGroupCreate))
	m.HandleFunc("DELETE /api/v2/habits/groups/{id}", s.requireSession(s.apiHabitGroupDelete))

	m.HandleFunc("POST /api/v2/habits/{id}/checkin", s.requireSession(s.apiHabitCheckin))
	m.HandleFunc("POST /api/v2/habits/{id}/toggle-day", s.requireSession(s.apiHabitToggleDay))
	m.HandleFunc("POST /api/v2/habits/{id}/timer/start", s.requireSession(s.apiHabitTimerStart))
	m.HandleFunc("POST /api/v2/habits/{id}/timer/stop", s.requireSession(s.apiHabitTimerStop))
	m.HandleFunc("GET /api/v2/habits/{id}/stats", s.requireSession(s.apiHabitStats))

	m.HandleFunc("GET /api/v2/habits/timeline", s.requireSession(s.apiHabitTimeline))
	m.HandleFunc("DELETE /api/v2/habits/logs/{logId}", s.requireSession(s.apiHabitLogDelete))

	m.HandleFunc("POST /api/v2/media", s.requireSession(s.apiMediaUpload))
	m.HandleFunc("GET /api/v2/media/{name}", s.requireSession(s.apiMediaServe))
}

func (s *Server) mediaDir() string {
	if s.cfg.DataDir != "" {
		return filepath.Join(s.cfg.DataDir, "media")
	}
	if s.cfg.Paths.Root != "" {
		return filepath.Join(s.cfg.Paths.Root, "media")
	}
	if p := s.st.Path(); p != "" && p != ":memory:" {
		return filepath.Join(filepath.Dir(p), "media")
	}
	return filepath.Join(os.TempDir(), "today-media")
}

func (s *Server) removeMediaFile(name string) {
	if !validMediaName.MatchString(name) {
		return
	}
	_ = os.Remove(filepath.Join(s.mediaDir(), name))
}

func (s *Server) apiHabitsList(w http.ResponseWriter, r *http.Request) {
	includeArchived := r.URL.Query().Get("archived") == "1" || r.URL.Query().Get("archived") == "true"
	payload, err := s.buildHabitsPayload(r.Context(), s.tenantFor(r), includeArchived)
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, s.explain(err, "习惯列表读取失败"))
		return
	}
	writeJSON(w, http.StatusOK, payload)
}

func (s *Server) apiHabitToggleDay(w http.ResponseWriter, r *http.Request) {
	t := s.tenantFor(r)
	id := strings.TrimSpace(r.PathValue("id"))
	if id == "" {
		writeAPIError(w, http.StatusBadRequest, "缺少习惯编号")
		return
	}
	var body struct {
		Date string `json:"date"`
	}
	if r.Body != nil && r.ContentLength != 0 {
		if !decodeJSON(w, r, &body) {
			return
		}
	}
	todayKey, _ := s.localTodayKeyFor(r.Context(), t.st)
	dateStr := strings.TrimSpace(body.Date)
	if dateStr == "" {
		dateStr = todayKey
	}
	if _, err := time.Parse(store.DateLayout, dateStr); err != nil {
		writeAPIError(w, http.StatusBadRequest, "打卡日期格式无效")
		return
	}
	if dateStr > todayKey {
		writeAPIError(w, http.StatusBadRequest, "不能给未来日期打卡")
		return
	}
	checked, photos, err := t.st.ToggleHabitDay(r.Context(), id, dateStr)
	if errors.Is(err, store.ErrNotFound) {
		writeAPIError(w, http.StatusNotFound, "习惯不存在")
		return
	}
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, s.explain(err, "切换打卡状态失败"))
		return
	}
	for _, p := range photos {
		if validMediaName.MatchString(p) {
			_ = os.Remove(filepath.Join(t.mediaDir, p))
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"checked": checked,
		"date":    dateStr,
	})
}

func (s *Server) apiHabitGroupCreate(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Name string `json:"name"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	g, err := s.tenantFor(r).st.CreateHabitGroup(r.Context(), body.Name)
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, s.explain(err, "创建分组失败"))
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"group": g})
}

func (s *Server) apiHabitGroupDelete(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	if err := s.tenantFor(r).st.DeleteHabitGroup(r.Context(), id); errors.Is(err, store.ErrNotFound) {
		writeAPIError(w, http.StatusNotFound, "分组不存在")
		return
	} else if err != nil {
		writeAPIError(w, http.StatusInternalServerError, s.explain(err, "删除分组失败"))
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) apiHabitCreate(w http.ResponseWriter, r *http.Request) {
	var body struct {
		GroupID     string                  `json:"group_id"`
		Name        string                  `json:"name"`
		Description string                  `json:"description"`
		Icon        string                  `json:"icon"`
		Color       string                  `json:"color"`
		Subprojects []store.HabitSubproject `json:"subprojects"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	t := s.tenantFor(r)
	todayKey, _ := s.localTodayKeyFor(r.Context(), t.st)
	h, err := t.st.CreateHabit(r.Context(), store.Habit{
		GroupID:     body.GroupID,
		Name:        body.Name,
		Description: body.Description,
		Icon:        body.Icon,
		Color:       body.Color,
		Subprojects: body.Subprojects,
	}, todayKey)
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, s.explain(err, "创建习惯失败"))
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"habit": h})
}

func (s *Server) apiHabitUpdate(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	var body struct {
		GroupID     *string                  `json:"group_id"`
		Name        *string                  `json:"name"`
		Description *string                  `json:"description"`
		Icon        *string                  `json:"icon"`
		Color       *string                  `json:"color"`
		Archived    *bool                    `json:"archived"`
		Subprojects *[]store.HabitSubproject `json:"subprojects"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	t := s.tenantFor(r)
	todayKey, _ := s.localTodayKeyFor(r.Context(), t.st)
	h, err := t.st.UpdateHabit(r.Context(), id, store.HabitPatch{
		GroupID:     body.GroupID,
		Name:        body.Name,
		Description: body.Description,
		Icon:        body.Icon,
		Color:       body.Color,
		Archived:    body.Archived,
		Subprojects: body.Subprojects,
	}, todayKey)
	if errors.Is(err, store.ErrNotFound) {
		writeAPIError(w, http.StatusNotFound, "习惯不存在")
		return
	}
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, s.explain(err, "更新习惯失败"))
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"habit": h})
}

func (s *Server) apiHabitDelete(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	t := s.tenantFor(r)
	photos, err := t.st.DeleteHabit(r.Context(), id)
	if errors.Is(err, store.ErrNotFound) {
		writeAPIError(w, http.StatusNotFound, "习惯不存在")
		return
	}
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, s.explain(err, "删除习惯失败"))
		return
	}
	for _, p := range photos {
		s.removeTenantMediaFile(t, p)
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) apiHabitCheckin(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	var body struct {
		DateLocal string                    `json:"date_local"`
		Note      string                    `json:"note"`
		PhotoPath string                    `json:"photo_path"`
		Entries   []store.HabitCheckinEntry `json:"entries"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	if body.PhotoPath != "" && !validMediaName.MatchString(body.PhotoPath) {
		writeAPIError(w, http.StatusBadRequest, "照片路径无效")
		return
	}
	t := s.tenantFor(r)
	todayKey, _ := s.localTodayKeyFor(r.Context(), t.st)
	dateLocal := strings.TrimSpace(body.DateLocal)
	if dateLocal == "" {
		dateLocal = todayKey
	}
	logs, err := t.st.CheckinHabit(r.Context(), id, dateLocal, body.Note, body.PhotoPath, body.Entries)
	if errors.Is(err, store.ErrNotFound) {
		writeAPIError(w, http.StatusNotFound, "习惯不存在")
		return
	}
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, s.explain(err, "打卡失败"))
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"logs": logs})
}

func (s *Server) apiHabitTimerStart(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	var body struct {
		SubprojectID string `json:"subproject_id"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	if strings.TrimSpace(body.SubprojectID) == "" {
		writeAPIError(w, http.StatusBadRequest, "请选择要计时的子项目")
		return
	}
	tm, err := s.tenantFor(r).st.StartHabitTimer(r.Context(), id, strings.TrimSpace(body.SubprojectID))
	if errors.Is(err, store.ErrNotFound) {
		writeAPIError(w, http.StatusNotFound, "子项目不存在")
		return
	}
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, s.explain(err, "开始计时失败"))
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"timer": tm})
}

func (s *Server) apiHabitTimerStop(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	var body struct {
		SubprojectID string `json:"subproject_id"`
		DateLocal    string `json:"date_local"`
		Note         string `json:"note"`
		PhotoPath    string `json:"photo_path"`
		Commit       *bool  `json:"commit"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	if strings.TrimSpace(body.SubprojectID) == "" {
		writeAPIError(w, http.StatusBadRequest, "缺少子项目编号")
		return
	}
	if body.PhotoPath != "" && !validMediaName.MatchString(body.PhotoPath) {
		writeAPIError(w, http.StatusBadRequest, "照片路径无效")
		return
	}
	commit := true
	if body.Commit != nil {
		commit = *body.Commit
	}
	t := s.tenantFor(r)
	todayKey, _ := s.localTodayKeyFor(r.Context(), t.st)
	dateLocal := strings.TrimSpace(body.DateLocal)
	if dateLocal == "" {
		dateLocal = todayKey
	}
	sec, logItem, err := t.st.StopHabitTimer(
		r.Context(), id, strings.TrimSpace(body.SubprojectID), dateLocal, body.Note, body.PhotoPath, commit,
	)
	if errors.Is(err, store.ErrNotFound) {
		writeAPIError(w, http.StatusNotFound, "计时器未运行")
		return
	}
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, s.explain(err, "停止计时失败"))
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"duration_sec": sec,
		"log":          logItem,
	})
}

func (s *Server) apiHabitStats(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	t := s.tenantFor(r)
	todayKey, _ := s.localTodayKeyFor(r.Context(), t.st)
	rangeKind := strings.TrimSpace(r.URL.Query().Get("range"))
	anchor := strings.TrimSpace(r.URL.Query().Get("anchor"))
	if anchor == "" {
		anchor = todayKey
	}
	year, _ := strconv.Atoi(strings.TrimSpace(r.URL.Query().Get("year")))
	stats, err := t.st.HabitStats(r.Context(), id, rangeKind, anchor, todayKey, year)
	if errors.Is(err, store.ErrNotFound) {
		writeAPIError(w, http.StatusNotFound, "习惯不存在")
		return
	}
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, s.explain(err, "统计数据读取失败"))
		return
	}
	writeJSON(w, http.StatusOK, stats)
}

func (s *Server) apiHabitTimeline(w http.ResponseWriter, r *http.Request) {
	year, _ := strconv.Atoi(strings.TrimSpace(r.URL.Query().Get("year")))
	habitID := strings.TrimSpace(r.URL.Query().Get("habit_id"))
	limit, _ := strconv.Atoi(strings.TrimSpace(r.URL.Query().Get("limit")))
	logs, err := s.tenantFor(r).st.ListHabitTimeline(r.Context(), year, habitID, limit)
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, s.explain(err, "时间轴读取失败"))
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"logs": logs})
}

func (s *Server) apiHabitLogDelete(w http.ResponseWriter, r *http.Request) {
	logID := strings.TrimSpace(r.PathValue("logId"))
	t := s.tenantFor(r)
	orphanPhoto, err := t.st.DeleteHabitLog(r.Context(), logID)
	if errors.Is(err, store.ErrNotFound) {
		writeAPIError(w, http.StatusNotFound, "打卡记录不存在")
		return
	}
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, s.explain(err, "删除记录失败"))
		return
	}
	if orphanPhoto != "" {
		s.removeTenantMediaFile(t, orphanPhoto)
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) apiMediaUpload(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, maxMediaBytes+64*1024)
	if err := r.ParseMultipartForm(maxMediaBytes); err != nil {
		writeAPIError(w, http.StatusBadRequest, "图片不能超过 5 MB")
		return
	}
	defer func() {
		if r.MultipartForm != nil {
			_ = r.MultipartForm.RemoveAll()
		}
	}()
	file, _, err := r.FormFile("file")
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, "请选择要上传的图片")
		return
	}
	defer file.Close()

	raw, err := io.ReadAll(io.LimitReader(file, maxMediaBytes+1))
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, "图片读取失败")
		return
	}
	if len(raw) == 0 {
		writeAPIError(w, http.StatusBadRequest, "图片内容为空")
		return
	}
	if len(raw) > maxMediaBytes {
		writeAPIError(w, http.StatusBadRequest, "图片不能超过 5 MB")
		return
	}
	ct := http.DetectContentType(raw)
	var ext string
	switch ct {
	case "image/jpeg":
		ext = ".jpg"
	case "image/png":
		ext = ".png"
	case "image/webp":
		ext = ".webp"
	default:
		writeAPIError(w, http.StatusBadRequest, "仅支持 JPG、PNG 或 WebP 格式图片")
		return
	}

	dir := s.tenantFor(r).mediaDir
	if err := os.MkdirAll(dir, 0o700); err != nil {
		writeAPIError(w, http.StatusInternalServerError, "图片目录创建失败")
		return
	}
	name := uuid.NewString() + ext
	dst := filepath.Join(dir, name)
	if err := os.WriteFile(dst, raw, 0o600); err != nil {
		writeAPIError(w, http.StatusInternalServerError, "图片保存失败")
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{
		"path": name,
		"url":  "/api/v2/media/" + name,
	})
}

func (s *Server) apiMediaServe(w http.ResponseWriter, r *http.Request) {
	name := strings.TrimSpace(r.PathValue("name"))
	if !validMediaName.MatchString(name) {
		http.NotFound(w, r)
		return
	}
	full := filepath.Join(s.tenantFor(r).mediaDir, name)
	f, err := os.Open(full)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil || info.IsDir() {
		http.NotFound(w, r)
		return
	}
	switch filepath.Ext(name) {
	case ".jpg":
		w.Header().Set("Content-Type", "image/jpeg")
	case ".png":
		w.Header().Set("Content-Type", "image/png")
	case ".webp":
		w.Header().Set("Content-Type", "image/webp")
	}
	w.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
	http.ServeContent(w, r, name, info.ModTime(), f)
}

package server

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"

	"today/internal/backup"
	"today/internal/release"
	"today/internal/store"
)

func (s *Server) registerManageAPI(m *http.ServeMux) {
	// Static device subpaths registered before /{id} wildcards.
	m.HandleFunc("GET /api/v2/devices/preview.png", s.requireSession(s.apiDevicePreviewPNG))
	m.HandleFunc("GET /api/v2/devices/setup", s.requireSession(s.apiDeviceSetup))
	m.HandleFunc("POST /api/v2/devices/pair", s.requireSession(s.apiDevicePair))

	m.HandleFunc("PATCH /api/v2/devices/{id}", s.requireSession(s.apiDevicePatch))
	m.HandleFunc("DELETE /api/v2/devices/{id}", s.requireSession(s.apiDeviceDelete))
	m.HandleFunc("POST /api/v2/devices/{id}/sound", s.requireSession(s.apiDevicePreviewSound))
	m.HandleFunc("POST /api/v2/devices/{id}/reset", s.requireSession(s.apiDeviceReset))

	m.HandleFunc("GET /api/v2/backups", s.requireAdmin(s.apiBackupsList))
	m.HandleFunc("POST /api/v2/backups", s.requireAdmin(s.apiBackupsCreate))
	m.HandleFunc("GET /api/v2/backup/export", s.requireAdmin(s.apiBackupExport))
	m.HandleFunc("POST /api/v2/backup/restore", s.requireAdmin(s.apiBackupRestore))

	m.HandleFunc("POST /api/v2/firmware", s.requireAdmin(s.apiFirmwareUpload))
}

func (s *Server) apiDevicePatch(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	if id == "" {
		writeAPIError(w, http.StatusBadRequest, "缺少设备 id")
		return
	}
	var body struct {
		Name  *string `json:"name"`
		Theme *string `json:"theme"`
		City  *string `json:"city"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	ctx := r.Context()
	t := s.tenantFor(r)
	if _, err := t.st.Device(ctx, id); errors.Is(err, store.ErrNotFound) {
		writeAPIError(w, http.StatusNotFound, "找不到这台设备")
		return
	} else if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "设备读取失败")
		return
	}
	if body.Name != nil {
		name := strings.TrimSpace(*body.Name)
		if name == "" || len([]rune(name)) > 40 {
			writeAPIError(w, http.StatusBadRequest, "设备名称需要 1–40 个字")
			return
		}
		if err := t.st.SetDeviceName(ctx, id, name); err != nil {
			writeAPIError(w, http.StatusInternalServerError, "设备名称保存失败")
			return
		}
	}
	if body.Theme != nil {
		theme := strings.TrimSpace(*body.Theme)
		if theme != "" && !store.IsValidBoardTheme(theme) {
			writeAPIError(w, http.StatusBadRequest, "不支持的墨水屏主题")
			return
		}
		if err := t.st.SetDeviceTheme(ctx, id, theme); err != nil {
			writeAPIError(w, http.StatusBadRequest, s.explain(err, "设备主题保存失败"))
			return
		}
		s.ForceRefresh(id)
	}
	if body.City != nil {
		key := "weather_city_" + id
		if err := t.st.PutSettings(ctx, map[string]string{key: strings.TrimSpace(*body.City)}); err != nil {
			writeAPIError(w, http.StatusInternalServerError, "设备城市保存失败")
			return
		}
		s.ForceRefresh(id)
	}
	d, err := t.st.Device(ctx, id)
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "设备读取失败")
		return
	}
	eff, _ := t.st.EffectiveDeviceTheme(ctx, id)
	writeJSON(w, http.StatusOK, map[string]any{
		"device":          d,
		"effective_theme": eff,
	})
}

func (s *Server) apiDeviceDelete(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	t := s.tenantFor(r)
	if t.user.ID == store.OwnerUserID {
		if err := s.RevokeDevice(r.Context(), id); err != nil {
			writeAPIError(w, http.StatusBadRequest, s.explain(err, "解绑设备失败"))
			return
		}
	} else {
		if err := t.st.RevokeDevice(r.Context(), id); err != nil {
			writeAPIError(w, http.StatusBadRequest, s.explain(err, "解绑设备失败"))
			return
		}
	}
	s.st.DeleteDeviceRoute(r.Context(), id)
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) apiDeviceReset(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	t := s.tenantFor(r)
	if _, err := t.st.Device(r.Context(), id); errors.Is(err, store.ErrNotFound) {
		writeAPIError(w, http.StatusNotFound, "找不到这台设备")
		return
	} else if err != nil {
		writeAPIError(w, http.StatusBadRequest, s.explain(err, "恢复出厂请求失败"))
		return
	}
	if s.deviceOwnedByOther(r.Context(), id, t.user.ID) {
		writeAPIError(w, http.StatusForbidden, store.ErrDeviceOwnedByOther.Error())
		return
	}
	s.factoryResetMu.Lock()
	if s.factoryReset == nil {
		s.factoryReset = make(map[string]bool)
	}
	s.factoryReset[id] = true
	s.factoryResetMu.Unlock()
	s.ForceRefresh(id)
	writeJSON(w, http.StatusOK, map[string]string{"result": "queued"})
}

func (s *Server) apiDevicePreviewPNG(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	t := s.tenantFor(r)
	_, loc := s.localTodayKeyFor(ctx, t.st)
	scale := 1
	if raw := r.URL.Query().Get("scale"); raw != "" {
		if n, err := strconv.Atoi(raw); err == nil && n >= 1 && n <= 4 {
			scale = n
		}
	}
	_, etag, entry, err := s.getOrBuildFrame(ctx, t, r, s.clock().In(loc), -1, false)
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "预览图渲染失败")
		return
	}
	pngETag := fmt.Sprintf(`W/"%s-s%d"`, strings.Trim(etag, `"`), scale)
	w.Header().Set("ETag", pngETag)
	w.Header().Set("Cache-Control", "private, no-cache")
	if apiIfNoneMatch(r.Header.Get("If-None-Match"), pngETag) {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	s.frameCacheMu.RLock()
	cachedPNG := entry.pngByScale[scale]
	s.frameCacheMu.RUnlock()
	if len(cachedPNG) == 0 {
		var buf bytes.Buffer
		if err := entry.fr.WritePNG(&buf, scale); err != nil {
			writeAPIError(w, http.StatusInternalServerError, "预览图编码失败")
			return
		}
		cachedPNG = buf.Bytes()
		s.frameCacheMu.Lock()
		if entry.pngByScale == nil {
			entry.pngByScale = make(map[int][]byte)
		}
		entry.pngByScale[scale] = cachedPNG
		s.frameCacheMu.Unlock()
	}
	w.Header().Set("Content-Type", "image/png")
	w.Header().Set("Content-Length", strconv.Itoa(len(cachedPNG)))
	_, _ = w.Write(cachedPNG)
}

func isLoopbackHost(host string) bool {
	h := strings.TrimSpace(strings.TrimSuffix(strings.TrimPrefix(host, "["), "]"))
	if h == "" {
		return true
	}
	lower := strings.ToLower(h)
	if lower == "localhost" || strings.HasSuffix(lower, ".localhost") || lower == "127.0.0.1" || lower == "::1" {
		return true
	}
	if ip := net.ParseIP(h); ip != nil && ip.IsLoopback() {
		return true
	}
	return false
}

// publicBase returns the origin a display should call back to: TODAY_ORIGIN
// first, then the request's non-loopback Host (honoring X-Forwarded-Proto),
// and finally lanBase().
func (s *Server) publicBase(r *http.Request) string {
	if base := strings.TrimRight(strings.TrimSpace(s.cfg.Origin), "/"); base != "" {
		return base
	}
	if r != nil && strings.TrimSpace(r.Host) != "" {
		rawHost := strings.TrimSpace(r.Host)
		hostOnly := rawHost
		if h, _, err := net.SplitHostPort(rawHost); err == nil {
			hostOnly = h
		}
		if !isLoopbackHost(hostOnly) {
			scheme := "http"
			if r.TLS != nil {
				scheme = "https"
			}
			if proto := strings.TrimSpace(r.Header.Get("X-Forwarded-Proto")); proto != "" {
				first := strings.ToLower(strings.TrimSpace(strings.Split(proto, ",")[0]))
				if first == "https" || first == "http" {
					scheme = first
				}
			}
			return scheme + "://" + rawHost
		}
	}
	return s.lanBase()
}

func generateBoardID() string {
	var b [3]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "board-000000"
	}
	return "board-" + hex.EncodeToString(b[:])
}

func (s *Server) apiDeviceSetup(w http.ResponseWriter, r *http.Request) {
	base := s.publicBase(r)
	devices, err := s.tenantFor(r).svc.Devices(r.Context())
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "设备读取失败")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"server_url":    base,
		"devices_count": len(devices),
	})
}

func (s *Server) apiDevicePair(w http.ResponseWriter, r *http.Request) {
	var body struct {
		ID     string `json:"id"`
		Name   string `json:"name"`
		Code   string `json:"code"`
		Rotate bool   `json:"rotate"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	ctx := r.Context()
	t := s.tenantFor(r)
	if strings.TrimSpace(body.Code) != "" {
		dev, err := s.PairBoardFor(ctx, t.st, t.user.ID, body.ID, body.Code, body.Name)
		if errors.Is(err, store.ErrDeviceOwnedByOther) {
			writeAPIError(w, http.StatusForbidden, err.Error())
			return
		}
		if err != nil {
			writeAPIError(w, http.StatusBadRequest, s.explain(err, "配对失败"))
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"device": dev})
		return
	}
	id := strings.ToLower(strings.TrimSpace(body.ID))
	if id == "" {
		id = generateBoardID()
	}
	if !deviceIDPattern.MatchString(id) {
		writeAPIError(w, http.StatusBadRequest, "设备 ID 只能用小写字母、数字、- 和 _（1–32 位）")
		return
	}
	if s.deviceOwnedByOther(ctx, id, t.user.ID) {
		writeAPIError(w, http.StatusForbidden, store.ErrDeviceOwnedByOther.Error())
		return
	}
	if err := s.st.SetDeviceOwner(ctx, id, t.user.ID); errors.Is(err, store.ErrDeviceOwnedByOther) {
		writeAPIError(w, http.StatusForbidden, err.Error())
		return
	} else if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "设备归属校验失败")
		return
	}
	base := s.publicBase(r)
	name := strings.TrimSpace(body.Name)
	if existing, err := t.st.Device(ctx, id); err == nil && name == "" {
		name = existing.Name
	} else if err != nil && !errors.Is(err, store.ErrNotFound) {
		writeAPIError(w, http.StatusInternalServerError, "设备读取失败")
		return
	}
	if name == "" {
		name = id
	}
	token := newDeviceToken()
	dev, err := t.st.PairDevice(ctx, id, name, tokenHash(token))
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, s.explain(err, "添加或轮换设备令牌失败"))
		return
	}
	hint := token
	if len(hint) > 4 {
		hint = "…" + hint[len(hint)-4:]
	}
	_, _ = t.svc.UpdateSettings(ctx, map[string]string{"device_token_hint": hint})
	writeJSON(w, http.StatusCreated, map[string]any{
		"device":     dev,
		"token":      token,
		"hint":       hint,
		"lines":      setupCommands(base, dev.ID, token),
		"server_url": base,
	})
}

func backupWhereLabel(cloud bool, lang ...string) string {
	l := ""
	if len(lang) > 0 {
		l = lang[0]
	}
	if cloud {
		return "iCloud"
	}
	if release.DetectDeployMode() == "docker" || runtime.GOOS != "darwin" {
		if l == "en" {
			return "Server"
		}
		return "服务端"
	}
	if l == "en" {
		return "Local"
	}
	return "本机"
}

func (s *Server) apiBackupsList(w http.ResponseWriter, r *http.Request) {
	status := s.BackupStatus()
	snaps, err := s.SnapshotList()
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "备份列表读取失败")
		return
	}
	lang := s.reqLang(r, s.tenantFor(r))
	type backupItem struct {
		Name  string `json:"name"`
		Size  int64  `json:"size"`
		When  string `json:"when"`
		Where string `json:"where"`
	}
	out := make([]backupItem, 0, len(snaps))
	for _, sn := range snaps {
		out = append(out, backupItem{
			Name:  sn.Name,
			Size:  sn.Size,
			When:  sn.ModTime.Format("2006-01-02 15:04"),
			Where: backupWhereLabel(sn.Cloud, lang),
		})
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"backups":    out,
		"last_local": status.LastLocal,
		"last_cloud": status.LastCloud,
		"error":      status.Error,
		"dir":        status.Dir,
		"cloud_on":   status.CloudOn,
		"cloud_dir":  status.CloudDir,
	})
}

func (s *Server) apiBackupsCreate(w http.ResponseWriter, r *http.Request) {
	day, _, err := s.Today(r.Context())
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "时区读取失败")
		return
	}
	if err := s.RunBackup(day.Format(store.DateLayout)); err != nil {
		writeAPIError(w, http.StatusConflict, s.explain(err, "备份失败"))
		return
	}
	s.apiBackupsList(w, r)
}

func addFileToTar(tw *tar.Writer, tarName, srcPath string) error {
	info, err := os.Stat(srcPath)
	if err != nil || info.IsDir() {
		return err
	}
	f, err := os.Open(srcPath)
	if err != nil {
		return err
	}
	defer f.Close()
	hdr := &tar.Header{
		Name:    filepath.ToSlash(tarName),
		Size:    info.Size(),
		Mode:    0o600,
		ModTime: info.ModTime(),
	}
	if err := tw.WriteHeader(hdr); err != nil {
		return err
	}
	_, err = io.Copy(tw, f)
	return err
}

func addMediaDirToTar(tw *tar.Writer, tarPrefix, dir string) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return
	}
	for _, entry := range entries {
		if entry.IsDir() || strings.HasPrefix(entry.Name(), ".") {
			continue
		}
		_ = addFileToTar(tw, tarPrefix+"/"+entry.Name(), filepath.Join(dir, entry.Name()))
	}
}

func (s *Server) apiBackupExport(w http.ResponseWriter, r *http.Request) {
	if s.cfg.Paths.DB == "" {
		writeAPIError(w, http.StatusBadRequest, "没有配置数据库路径")
		return
	}
	tmpDir, err := os.MkdirTemp("", "today-export-*")
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "导出准备失败")
		return
	}
	defer os.RemoveAll(tmpDir)
	now := s.clock()
	rootSnap, err := backup.Create(s.cfg.Paths.DB, tmpDir, "today-root", now)
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "数据库导出失败")
		return
	}

	filename := fmt.Sprintf("today-backup-%s.tar.gz", now.Format("20060102"))
	w.Header().Set("Content-Type", "application/gzip")
	w.Header().Set("Content-Disposition", `attachment; filename="`+filename+`"`)
	w.Header().Set("Cache-Control", "no-store")

	gz := gzip.NewWriter(w)
	defer gz.Close()
	tw := tar.NewWriter(gz)
	defer tw.Close()

	if err := addFileToTar(tw, "today.db", rootSnap); err != nil {
		s.log.Printf("server: export root db: %v", err)
		return
	}
	addMediaDirToTar(tw, "media", s.mediaDir())

	usersRoot := s.usersRootDir()
	if entries, err := os.ReadDir(usersRoot); err == nil {
		for _, entry := range entries {
			if !entry.IsDir() {
				continue
			}
			uid := entry.Name()
			if uid == "" || strings.HasPrefix(uid, ".") || strings.ContainsAny(uid, `/\`) {
				continue
			}
			userDB := filepath.Join(usersRoot, uid, "today.db")
			if info, err := os.Stat(userDB); err == nil && !info.IsDir() {
				userTmp := filepath.Join(tmpDir, "users", uid)
				if snap, err := backup.Create(userDB, userTmp, "today", now); err == nil {
					_ = addFileToTar(tw, "users/"+uid+"/today.db", snap)
				} else {
					s.log.Printf("server: export user %s db: %v", uid, err)
				}
			}
			addMediaDirToTar(tw, "users/"+uid+"/media", filepath.Join(usersRoot, uid, "media"))
		}
	}
}

func (s *Server) apiFirmwareUpload(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, maxFirmwareBytes+(64<<10))
	var (
		src     io.Reader
		version string
		pushNow bool
	)
	ct := r.Header.Get("Content-Type")
	if strings.HasPrefix(ct, "multipart/form-data") {
		if err := r.ParseMultipartForm(maxFirmwareBytes + (64 << 10)); err != nil {
			writeAPIError(w, http.StatusBadRequest, "固件文件过大或格式无效")
			return
		}
		file, _, err := r.FormFile("file")
		if err != nil {
			writeAPIError(w, http.StatusBadRequest, "请上传固件文件（字段名 file）")
			return
		}
		defer file.Close()
		src = file
		version = strings.TrimSpace(r.FormValue("version"))
		pushNow = r.FormValue("push") == "1" || r.FormValue("push") == "true"
	} else {
		src = r.Body
		version = strings.TrimSpace(r.URL.Query().Get("version"))
		pushNow = r.URL.Query().Get("push") == "1" || r.URL.Query().Get("push") == "true"
	}
	if err := s.StageFirmware(src, version); err != nil {
		writeAPIError(w, http.StatusBadRequest, s.explain(err, "固件校验失败"))
		return
	}
	st, _ := s.st.Settings(r.Context())
	staged := st["firmware_pending_version"]
	pushed := ""
	if pushNow {
		if v, err := s.ApplyPendingFirmware(r.Context()); err == nil {
			pushed = v
		}
	}
	writeJSON(w, http.StatusOK, map[string]string{
		"version": staged,
		"pushed":  pushed,
	})
}

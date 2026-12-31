package server

import (
	"archive/tar"
	"compress/gzip"
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"today/internal/backup"
	"today/internal/store"
)

// ErrBackupBusy is returned when another backup or restore is running.
var ErrBackupBusy = errors.New("正在备份或恢复，请稍后再试")

// backupState serialises backups and restores: two VACUUM INTO runs into the
// same name would fight, and a restore must not race a backup.
type backupState struct {
	mu        sync.Mutex
	lastLocal string
	lastCloud string
	lastErr   string
	running   bool
	daily     func(day string) error
	lastDay   string
}

// BackupStatus is what the settings page shows.
type BackupStatus struct {
	LastLocal string // 2006-01-02 15:04
	LastCloud string
	Error     string
	CloudOn   bool
	CloudPath string
	Dir       string
	CloudDir  string
}

func (s *Server) backupDir() string { return s.cfg.Paths.Backups }

// cloudDir is the iCloud target, or "" when this process has no iCloud folder.
// The folder comes from Config.Paths (app.Boot resolves it once); there is no
// fallback to the real home here, so a test that forgets to set it writes
// nothing rather than into the person's iCloud.
func (s *Server) cloudDir() string {
	docs := s.cfg.Paths.CloudDocs
	if docs == "" {
		return ""
	}
	// Defence in depth: a test that somehow configured a path under the real
	// iCloud folder is a bug in the test, and it must fail loudly before it
	// writes anything.
	if testing.Testing() && looksLikeRealICloud(docs) {
		panic("server: test configured the real iCloud folder: " + docs)
	}
	if !backup.CloudAvailable(docs) {
		return ""
	}
	return backup.CloudDir(docs)
}

// looksLikeRealICloud reports whether docs lives under a real user's iCloud
// Drive rather than a temp directory.
func looksLikeRealICloud(docs string) bool {
	home, err := os.UserHomeDir()
	if err != nil || home == "" {
		return false
	}
	real := backup.CloudDocs(home)
	rel, err := filepath.Rel(real, docs)
	if err != nil {
		return false
	}
	return rel == "." || (rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator)))
}

// backupKeepDays returns the configured rolling retention window (1..90,
// defaulting to backup.Keep = 7).
func (s *Server) backupKeepDays(ctx context.Context) int {
	raw, err := s.st.Setting(ctx, "backup_keep_days")
	if err != nil {
		return backup.Keep
	}
	n, err := strconv.Atoi(strings.TrimSpace(raw))
	if err != nil || n < 1 || n > 90 {
		return backup.Keep
	}
	return n
}

func (s *Server) pruneBackups(ctx context.Context) {
	keep := s.backupKeepDays(ctx)
	now := s.clock()
	for _, dir := range []string{s.backupDir(), s.cloudDir()} {
		if dir == "" {
			continue
		}
		if err := backup.PruneRolling(dir, keep, now); err != nil {
			s.log.Printf("server: prune backups %s: %v", dir, err)
		}
	}
	if s.backupDir() != "" {
		usersBackupDir := filepath.Join(s.backupDir(), "users")
		if entries, err := os.ReadDir(usersBackupDir); err == nil {
			for _, entry := range entries {
				if !entry.IsDir() || strings.HasPrefix(entry.Name(), ".") {
					continue
				}
				dir := filepath.Join(usersBackupDir, entry.Name())
				if err := backup.PruneRolling(dir, keep, now); err != nil {
					s.log.Printf("server: prune user backups %s: %v", dir, err)
				}
			}
		}
	}
}

// RunBackup writes one local snapshot and, when the setting is on and iCloud
// exists, the cloud copy. Safe to call from a ticker.
func (s *Server) RunBackup(day string) error {
	if s.backupDir() == "" {
		return errors.New("没有配置数据目录")
	}
	s.backups.mu.Lock()
	if s.backups.running {
		s.backups.mu.Unlock()
		// Answering nil would tell the "backup now" button it succeeded when
		// nothing was written, and would mark the day's automatic run done.
		return ErrBackupBusy
	}
	s.backups.running = true
	s.backups.mu.Unlock()
	defer func() {
		s.backups.mu.Lock()
		s.backups.running = false
		s.backups.mu.Unlock()
	}()

	ctx := context.Background()
	now := s.clock()
	keep := s.backupKeepDays(ctx)
	stamp := now.Format("2006-01-02 15:04")
	local, err := backup.CreateWithKeep(s.cfg.Paths.DB, s.backupDir(), "today", now, keep)
	s.backups.mu.Lock()
	if err != nil {
		s.backups.lastErr = err.Error()
		s.backups.mu.Unlock()
		return err
	}
	s.backups.lastLocal = stamp
	s.backups.lastErr = ""
	s.backups.mu.Unlock()

	cloud := s.cloudDir()
	if cloud != "" {
		if settings, err := s.st.Settings(ctx); err == nil && settings["backup_icloud"] != "false" {
			if _, err := backup.CopyCloudWithKeep(local, cloud, now, keep); err != nil {
				s.backups.mu.Lock()
				s.backups.lastErr = "iCloud 备份失败：" + err.Error()
				s.backups.mu.Unlock()
			} else {
				s.backups.mu.Lock()
				s.backups.lastCloud = stamp
				s.backups.mu.Unlock()
			}
		}
	}
	// Snapshot every member database under users/<user_id>/today.db into backups/users/<user_id>/.
	usersRoot := s.usersRootDir()
	if entries, err := os.ReadDir(usersRoot); err == nil {
		for _, entry := range entries {
			if !entry.IsDir() {
				continue
			}
			userID := entry.Name()
			if userID == "" || strings.HasPrefix(userID, ".") || strings.ContainsAny(userID, `/\`) {
				continue
			}
			userDB := filepath.Join(usersRoot, userID, "today.db")
			if info, err := os.Stat(userDB); err != nil || info.IsDir() {
				continue
			}
			userBackupDir := filepath.Join(s.backupDir(), "users", userID)
			if _, err := backup.CreateWithKeep(userDB, userBackupDir, "today", now, keep); err != nil {
				s.log.Printf("server: backup user %s: %v", userID, err)
			}
		}
	}

	s.pruneBackups(ctx)
	return nil
}

// BackupStatus reports the last runs and where the files are.
func (s *Server) BackupStatus() BackupStatus {
	s.backups.mu.Lock()
	defer s.backups.mu.Unlock()
	out := BackupStatus{
		LastLocal: s.backups.lastLocal,
		LastCloud: s.backups.lastCloud,
		Error:     s.backups.lastErr,
		Dir:       s.backupDir(),
		CloudDir:  s.cloudDir(),
	}
	out.CloudOn = out.CloudDir != ""
	if docs := s.cfg.Paths.CloudDocs; docs != "" && out.CloudOn {
		out.CloudPath = backup.CloudDir(docs)
	}
	return out
}

// SnapshotList is every restorable file, local and cloud.
func (s *Server) SnapshotList() ([]backup.Snapshot, error) {
	local, err := backup.List(s.backupDir(), false)
	if err != nil {
		return nil, err
	}
	cloud, err := backup.List(s.cloudDir(), true)
	if err != nil && !os.IsNotExist(err) {
		// A missing cloud folder is normal; anything else is worth reporting
		// but must not hide the local backups.
		s.log.Printf("server: list cloud backups: %v", err)
	}
	out := make([]backup.Snapshot, 0, len(local)+len(cloud))
	out = append(out, local...)
	// Cloud copies with the same name shadow nothing: they are separate files
	// and the page says where each one lives.
	out = append(out, cloud...)
	return out, nil
}

// installBackupHook wires the once-a-day backup into the ticker. It is a no-op
// when the config has no backup directory (a bare server.New in a test).
func (s *Server) installBackupHook() {
	if s.cfg.Paths.Backups == "" {
		return
	}
	s.SetDailyHook(func(day string) error {
		keep := s.backupKeepDays(context.Background())
		for _, dir := range []string{s.backupDir(), s.cloudDir()} {
			if err := backup.PruneRolling(dir, keep, s.clock()); err != nil {
				return err
			}
		}
		if err := s.RunBackup(day); err != nil {
			s.log.Printf("server: backup %s: %v", day, err)
			return err
		}
		return nil
	})
}

func (s *Server) DeleteSnapshot(name string) error {
	s.backups.mu.Lock()
	if s.backups.running {
		s.backups.mu.Unlock()
		return ErrBackupBusy
	}
	s.backups.running = true
	s.backups.mu.Unlock()
	defer func() { s.backups.mu.Lock(); s.backups.running = false; s.backups.mu.Unlock() }()
	snaps, err := s.SnapshotList()
	if err != nil {
		return err
	}
	snapshot, err := SnapshotByName(snaps, name)
	if err != nil {
		return err
	}
	return os.Remove(snapshot.Path)
}

// SetDailyBackupForTest installs the same hook a started server has; the test
// environment talks to the handler directly and never runs Start.
func (s *Server) SetDailyBackupForTest() error { s.installBackupHook(); return nil }

// SetDailyHook installs the callback the ticker runs once per local day.
func (s *Server) SetDailyHook(fn func(day string) error) {
	s.backups.mu.Lock()
	s.backups.daily = fn
	s.backups.mu.Unlock()
}

// runDailyHook runs the once-a-day callback when the local date has changed.
//
// The hook, not this function, decides what the day's work is (for the
// running server it is a backup); the ticker only owns the once-per-day gate.
// Marking the day after a successful run means a transient failure (a busy
// restore, a full disk) gets another chance on the next tick, while a
// successful run does not repeat.
func (s *Server) runDailyHook(now time.Time, loc *time.Location) {
	day := now.In(loc).Format(store.DateLayout)
	s.backups.mu.Lock()
	hooked := s.backups.daily
	if hooked == nil || day == s.backups.lastDay {
		s.backups.mu.Unlock()
		return
	}
	s.backups.mu.Unlock()
	if err := hooked(day); err == nil {
		s.backups.mu.Lock()
		s.backups.lastDay = day
		s.backups.mu.Unlock()
	}
}

// RestoreBackup copies a snapshot's rows back inside one transaction. The
// store stays open: SQLite serialises the writer, and a rollback leaves the
// current data exactly as it was.
func (s *Server) RestoreBackup(path string) error {
	dbPath := s.cfg.Paths.DB
	if dbPath == "" {
		return errors.New("没有配置数据库路径")
	}
	if err := backup.Restore(path, dbPath, s.backupDir(), s.clock()); err != nil {
		return err
	}
	// The snapshot has no session key (every backup blanks it), but the
	// running process still holds the old one in memory. Rotating now makes
	// every session signed by the pre-restore key invalid instead of leaving
	// them valid until the next restart.
	if err := s.RotateSessionKey(context.Background()); err != nil {
		s.log.Printf("server: restore rotated sessions: %v", err)
	}
	s.ForceFullRefresh()
	return nil
}

const (
	maxBackupUploadBytes = 128 << 20
	maxBackupEntryBytes  = 64 << 20
	maxBackupTotalBytes  = 256 << 20
)

func safeBackupUID(uid string) bool {
	if uid == "" || len(uid) > 64 {
		return false
	}
	for _, r := range uid {
		isAlnum := (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9')
		if !isAlnum && r != '_' && r != '-' {
			return false
		}
	}
	return true
}

func safeBackupMediaName(name string) bool {
	if name == "" || len(name) > 128 || strings.HasPrefix(name, ".") || strings.Contains(name, "..") {
		return false
	}
	if strings.ContainsAny(name, `/\`) {
		return false
	}
	for _, r := range name {
		if r < 0x20 || r == 0x7f {
			return false
		}
	}
	return true
}

func validateBackupTarPath(raw string) (kind, uid, name string, ok bool) {
	if raw == "" || strings.HasPrefix(raw, "/") || strings.Contains(raw, `\`) {
		return "", "", "", false
	}
	for _, r := range raw {
		if r < 0x20 || r == 0x7f {
			return "", "", "", false
		}
	}
	trimmed := strings.TrimPrefix(raw, "./")
	parts := strings.Split(trimmed, "/")
	for _, p := range parts {
		if p == "" || p == "." || p == ".." {
			return "", "", "", false
		}
	}
	switch len(parts) {
	case 1:
		if parts[0] == "today.db" {
			return "root_db", "", "", true
		}
	case 2:
		if parts[0] == "media" && safeBackupMediaName(parts[1]) {
			return "root_media", "", parts[1], true
		}
	case 3:
		if parts[0] == "users" && safeBackupUID(parts[1]) && parts[2] == "today.db" {
			return "user_db", parts[1], "", true
		}
	case 4:
		if parts[0] == "users" && safeBackupUID(parts[1]) && parts[2] == "media" && safeBackupMediaName(parts[3]) {
			return "user_media", parts[1], parts[3], true
		}
	}
	return "", "", "", false
}

func validateBackupDirEntry(raw string) bool {
	if raw == "" || strings.HasPrefix(raw, "/") || strings.Contains(raw, `\`) {
		return false
	}
	trimmed := strings.TrimSuffix(strings.TrimPrefix(raw, "./"), "/")
	if trimmed == "" {
		return true
	}
	for _, p := range strings.Split(trimmed, "/") {
		if p == "" || p == "." || p == ".." {
			return false
		}
	}
	return true
}

func validateSQLiteFile(path string) error {
	f, err := os.Open(path)
	if err != nil {
		return err
	}
	var magic [16]byte
	_, err = io.ReadFull(f, magic[:])
	_ = f.Close()
	if err != nil || string(magic[:]) != "SQLite format 3\x00" {
		return errors.New("文件不是有效的 SQLite 数据库")
	}
	dsn := "file:" + filepath.ToSlash(path) + "?mode=ro&_busy_timeout=5000"
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return errors.New("无法打开 SQLite 数据库进行校验")
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	var status string
	if err := db.QueryRow(`PRAGMA integrity_check`).Scan(&status); err != nil || !strings.EqualFold(strings.TrimSpace(status), "ok") {
		return errors.New("数据库完整性校验未通过")
	}
	return nil
}

func copyFileAtomic(src, dst string) error {
	if err := os.MkdirAll(filepath.Dir(dst), 0o700); err != nil {
		return err
	}
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	tmp, err := os.CreateTemp(filepath.Dir(dst), ".restore-*")
	if err != nil {
		return err
	}
	tmpPath := tmp.Name()
	cleanup := true
	defer func() {
		if cleanup {
			_ = os.Remove(tmpPath)
		}
	}()
	if _, err := io.Copy(tmp, in); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Chmod(0o600); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Sync(); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	if err := os.Rename(tmpPath, dst); err != nil {
		return err
	}
	cleanup = false
	return nil
}

func (s *Server) invalidateAllCaches() {
	s.st.BumpRev()
	s.sharedRev.Add(1)

	s.apiCacheMu.Lock()
	s.apiCache = nil
	s.apiCacheMu.Unlock()

	s.frameCacheMu.Lock()
	s.frameCache = nil
	s.frameCacheMu.Unlock()

	s.userCacheMu.Lock()
	s.userCache = nil
	s.userCacheRev = s.sharedRev.Load()
	for k := range s.userCacheGen {
		s.userCacheGen[k]++
	}
	s.userCacheMu.Unlock()
}

func (s *Server) apiBackupRestore(w http.ResponseWriter, r *http.Request) {
	if s.cfg.Paths.DB == "" {
		writeAPIError(w, http.StatusBadRequest, "没有配置数据库路径")
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxBackupUploadBytes)
	if err := r.ParseMultipartForm(16 << 20); err != nil {
		writeAPIError(w, http.StatusBadRequest, "备份文件过大或上传格式无效")
		return
	}
	file, header, err := r.FormFile("file")
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, "请上传备份文件（字段名 file）")
		return
	}
	defer file.Close()

	tmpDir, err := os.MkdirTemp("", "today-restore-*")
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "恢复准备失败")
		return
	}
	defer os.RemoveAll(tmpDir)

	uploadPath := filepath.Join(tmpDir, "upload.bin")
	out, err := os.OpenFile(uploadPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "恢复准备失败")
		return
	}
	written, copyErr := io.Copy(out, io.LimitReader(file, maxBackupUploadBytes+1))
	closeErr := out.Close()
	if copyErr != nil || closeErr != nil {
		writeAPIError(w, http.StatusBadRequest, "备份文件读取失败")
		return
	}
	if written == 0 {
		writeAPIError(w, http.StatusBadRequest, "备份文件为空")
		return
	}
	if written > maxBackupUploadBytes {
		writeAPIError(w, http.StatusBadRequest, "备份文件超过 128 MB 上限")
		return
	}

	var magic2 [2]byte
	if f, err := os.Open(uploadPath); err == nil {
		_, _ = io.ReadFull(f, magic2[:])
		_ = f.Close()
	}
	lowerName := strings.ToLower(header.Filename)
	isTarGz := (magic2[0] == 0x1f && magic2[1] == 0x8b) ||
		strings.HasSuffix(lowerName, ".tar.gz") ||
		strings.HasSuffix(lowerName, ".tgz") ||
		strings.HasSuffix(lowerName, ".gz")

	var (
		rootDB    string
		userDBs   = map[string]string{}
		rootMedia []string
		userMedia = map[string][]string{}
	)

	if isTarGz {
		stageDir := filepath.Join(tmpDir, "stage")
		if err := os.MkdirAll(stageDir, 0o700); err != nil {
			writeAPIError(w, http.StatusInternalServerError, "恢复准备失败")
			return
		}
		uf, err := os.Open(uploadPath)
		if err != nil {
			writeAPIError(w, http.StatusBadRequest, "备份文件读取失败")
			return
		}
		defer uf.Close()
		gzr, err := gzip.NewReader(uf)
		if err != nil {
			writeAPIError(w, http.StatusBadRequest, "备份压缩包已损坏或格式无效")
			return
		}
		defer gzr.Close()
		tr := tar.NewReader(gzr)
		var total int64
		for {
			hdr, err := tr.Next()
			if errors.Is(err, io.EOF) {
				break
			}
			if err != nil {
				writeAPIError(w, http.StatusBadRequest, "备份压缩包解析失败")
				return
			}
			if hdr.Typeflag == tar.TypeDir {
				if !validateBackupDirEntry(hdr.Name) {
					writeAPIError(w, http.StatusBadRequest, "备份包包含非法目录路径")
					return
				}
				continue
			}
			if hdr.Typeflag != tar.TypeReg && hdr.Typeflag != tar.TypeRegA {
				writeAPIError(w, http.StatusBadRequest, "备份包包含不允许的链接或特殊文件")
				return
			}
			kind, uid, name, ok := validateBackupTarPath(hdr.Name)
			if !ok {
				writeAPIError(w, http.StatusBadRequest, "备份包包含非法文件路径")
				return
			}
			if hdr.Size < 0 || hdr.Size > maxBackupEntryBytes {
				writeAPIError(w, http.StatusBadRequest, "备份包内单文件超过 64 MB 上限")
				return
			}
			var dstPath string
			switch kind {
			case "root_db":
				dstPath = filepath.Join(stageDir, "today.db")
				rootDB = dstPath
			case "root_media":
				dstPath = filepath.Join(stageDir, "media", name)
				rootMedia = append(rootMedia, dstPath)
			case "user_db":
				dstPath = filepath.Join(stageDir, "users", uid, "today.db")
				userDBs[uid] = dstPath
			case "user_media":
				dstPath = filepath.Join(stageDir, "users", uid, "media", name)
				userMedia[uid] = append(userMedia[uid], dstPath)
			}
			if err := os.MkdirAll(filepath.Dir(dstPath), 0o700); err != nil {
				writeAPIError(w, http.StatusInternalServerError, "恢复准备失败")
				return
			}
			ef, err := os.OpenFile(dstPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
			if err != nil {
				writeAPIError(w, http.StatusInternalServerError, "恢复准备失败")
				return
			}
			n, err := io.Copy(ef, io.LimitReader(tr, maxBackupEntryBytes+1))
			cerr := ef.Close()
			if err != nil || cerr != nil {
				writeAPIError(w, http.StatusBadRequest, "备份包内容写入失败")
				return
			}
			if n > maxBackupEntryBytes {
				writeAPIError(w, http.StatusBadRequest, "备份包内单文件超过 64 MB 上限")
				return
			}
			total += n
			if total > maxBackupTotalBytes {
				writeAPIError(w, http.StatusBadRequest, "备份包解压总大小超过 256 MB 上限")
				return
			}
		}
		if rootDB == "" {
			writeAPIError(w, http.StatusBadRequest, "备份包缺少主数据库 today.db")
			return
		}
	} else {
		rootDB = uploadPath
	}

	if err := validateSQLiteFile(rootDB); err != nil {
		writeAPIError(w, http.StatusBadRequest, err.Error())
		return
	}
	for uid, udb := range userDBs {
		if err := validateSQLiteFile(udb); err != nil {
			writeAPIError(w, http.StatusBadRequest, fmt.Sprintf("成员 %s 数据库校验失败：%s", uid, err.Error()))
			return
		}
	}

	// Take a protective pre-restore snapshot when backups are configured.
	if s.backupDir() != "" {
		if err := s.RunBackup(s.clock().Format(store.DateLayout)); err != nil && !errors.Is(err, ErrBackupBusy) {
			s.log.Printf("server: pre-restore backup: %v", err)
		}
	}

	s.closeTenants()

	if err := s.RestoreBackup(rootDB); err != nil {
		writeAPIError(w, http.StatusBadRequest, s.explain(err, "主数据库恢复失败"))
		return
	}

	if isTarGz {
		for _, src := range rootMedia {
			dst := filepath.Join(s.mediaDir(), filepath.Base(src))
			if err := copyFileAtomic(src, dst); err != nil {
				s.log.Printf("server: restore media %s: %v", filepath.Base(src), err)
			}
		}
		for uid, src := range userDBs {
			dst := filepath.Join(s.usersRootDir(), uid, "today.db")
			if err := copyFileAtomic(src, dst); err != nil {
				writeAPIError(w, http.StatusInternalServerError, fmt.Sprintf("成员 %s 数据库恢复失败", uid))
				return
			}
			_ = os.Remove(dst + "-wal")
			_ = os.Remove(dst + "-shm")
		}
		for uid, files := range userMedia {
			for _, src := range files {
				dst := filepath.Join(s.usersRootDir(), uid, "media", filepath.Base(src))
				if err := copyFileAtomic(src, dst); err != nil {
					s.log.Printf("server: restore user %s media %s: %v", uid, filepath.Base(src), err)
				}
			}
		}
	}

	s.invalidateAllCaches()
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":             true,
		"restored_users": len(userDBs),
	})
}

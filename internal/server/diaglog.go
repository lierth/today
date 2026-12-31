package server

import (
	"bytes"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"runtime/debug"
	"sort"
	"strconv"
	"strings"
	"time"

	"today/internal/release"
)

const (
	diagDefaultKeepDays = 7
	diagMaxTotalMB      = 50
)

var diagSlowThreshold = 500 * time.Millisecond

func (s *Server) logKeepDays() int {
	if s.cfg.LogKeepDays > 0 {
		return s.cfg.LogKeepDays
	}
	return diagDefaultKeepDays
}

func (s *Server) logsDir() string {
	if d := strings.TrimSpace(s.cfg.Paths.Logs); d != "" {
		return d
	}
	if d := strings.TrimSpace(s.cfg.DataDir); d != "" {
		return filepath.Join(d, "logs")
	}
	if d := strings.TrimSpace(s.cfg.Paths.Root); d != "" {
		return filepath.Join(d, "logs")
	}
	return ""
}

func (s *Server) logBootDiagnostics() {
	s.log.Printf("[diag] boot version=%s mode=%s logs_dir=%s log_keep_days=%d",
		BuildVersion, release.DetectDeployMode(), s.logsDir(), s.logKeepDays())
}

func (s *Server) maybeLogHealthAndPrune(now time.Time) {
	s.diagMu.Lock()
	doHealth := s.lastHealthLog.IsZero() || now.Sub(s.lastHealthLog) >= time.Hour
	if doHealth {
		s.lastHealthLog = now
	}
	doPrune := s.lastLogPrune.IsZero() || now.Sub(s.lastLogPrune) >= time.Hour
	if doPrune {
		s.lastLogPrune = now
	}
	s.diagMu.Unlock()

	if doPrune && s.cfg.PruneLogs != nil {
		s.cfg.PruneLogs()
	}
	if !doHealth {
		return
	}
	var ms runtime.MemStats
	runtime.ReadMemStats(&ms)
	heapMB := float64(ms.HeapAlloc) / (1024 * 1024)
	s.tenantsMu.RLock()
	tenantCount := len(s.tenants)
	s.tenantsMu.RUnlock()
	_, totalBytes := listLogFiles(s.logsDir())
	s.log.Printf("[diag] health goroutines=%d heap_mb=%.1f tenants=%d logs_kb=%d",
		runtime.NumGoroutine(), heapMB, tenantCount, totalBytes/1024)
}

func diagClientIP(r *http.Request) string {
	if xff := strings.TrimSpace(r.Header.Get("X-Forwarded-For")); xff != "" {
		first := strings.TrimSpace(strings.Split(xff, ",")[0])
		if first != "" {
			return first
		}
	}
	return remoteHost(r)
}

func isDiagAuthOrAPIPath(p string) bool {
	return strings.HasPrefix(p, "/api/") ||
		strings.HasPrefix(p, "/v1/") ||
		p == "/login" ||
		p == "/register"
}

func isDiagWritePath(p string) bool {
	return strings.HasPrefix(p, "/api/") || p == "/login" || p == "/register"
}

func isWriteMethod(method string) bool {
	switch method {
	case http.MethodPost, http.MethodPatch, http.MethodPut, http.MethodDelete:
		return true
	}
	return false
}

type diagResponseWriter struct {
	http.ResponseWriter
	status      int
	bytes       int
	wroteHeader bool
}

func (w *diagResponseWriter) WriteHeader(code int) {
	if w.wroteHeader {
		return
	}
	w.wroteHeader = true
	w.status = code
	w.ResponseWriter.WriteHeader(code)
}

func (w *diagResponseWriter) Write(p []byte) (int, error) {
	if !w.wroteHeader {
		w.wroteHeader = true
		if w.status == 0 {
			w.status = http.StatusOK
		}
	}
	n, err := w.ResponseWriter.Write(p)
	w.bytes += n
	return n, err
}

func (w *diagResponseWriter) Flush() {
	if f, ok := w.ResponseWriter.(http.Flusher); ok {
		f.Flush()
	}
}

func (w *diagResponseWriter) Unwrap() http.ResponseWriter {
	return w.ResponseWriter
}

func compactStack(raw []byte) string {
	lines := strings.Split(strings.TrimSpace(string(raw)), "\n")
	if len(lines) > 12 {
		lines = lines[:12]
	}
	return strings.Join(lines, " | ")
}

// withDiagnostics recovers panics and logs high-SNR request diagnostics
// (errors, API/auth 4xx, slow requests, and writes). Never logs query strings,
// cookies, authorization headers, device tokens, passwords, or request bodies.
func (s *Server) withDiagnostics(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		dw := &diagResponseWriter{ResponseWriter: w, status: http.StatusOK}
		path := r.URL.Path
		ip := diagClientIP(r)

		defer func() {
			if rec := recover(); rec != nil {
				s.log.Printf("[diag] PANIC method=%s path=%s ip=%s err=%v stack=%s",
					r.Method, path, ip, rec, compactStack(debug.Stack()))
				if !dw.wroteHeader {
					dw.Header().Set("Content-Type", "text/plain; charset=utf-8")
					dw.Header().Set("Cache-Control", "no-store")
					dw.WriteHeader(http.StatusInternalServerError)
					_, _ = dw.Write([]byte("internal server error\n"))
				}
			}
		}()

		next.ServeHTTP(dw, r)

		dur := time.Since(start)
		status := dw.status
		switch {
		case status >= 500:
			s.log.Printf("[diag] ERROR method=%s path=%s status=%d bytes=%d dur=%s ip=%s",
				r.Method, path, status, dw.bytes, dur.Round(time.Millisecond), ip)
		case status >= 400 && isDiagAuthOrAPIPath(path):
			s.log.Printf("[diag] WARN method=%s path=%s status=%d bytes=%d dur=%s ip=%s",
				r.Method, path, status, dw.bytes, dur.Round(time.Millisecond), ip)
		case dur >= diagSlowThreshold:
			s.log.Printf("[diag] SLOW method=%s path=%s status=%d bytes=%d dur=%s ip=%s",
				r.Method, path, status, dw.bytes, dur.Round(time.Millisecond), ip)
		case isWriteMethod(r.Method) && isDiagWritePath(path):
			s.log.Printf("[diag] WRITE method=%s path=%s status=%d bytes=%d dur=%s ip=%s",
				r.Method, path, status, dw.bytes, dur.Round(time.Millisecond), ip)
		}
	})
}

type logFileInfo struct {
	Name    string    `json:"name"`
	Size    int64     `json:"size"`
	ModTime time.Time `json:"mod_time"`
}

func listLogFiles(dir string) ([]logFileInfo, int64) {
	if dir == "" {
		return []logFileInfo{}, 0
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return []logFileInfo{}, 0
	}
	files := make([]logFileInfo, 0, len(entries))
	var total int64
	for _, ent := range entries {
		if ent.IsDir() || !strings.HasSuffix(ent.Name(), ".log") {
			continue
		}
		info, err := ent.Info()
		if err != nil {
			continue
		}
		files = append(files, logFileInfo{
			Name:    ent.Name(),
			Size:    info.Size(),
			ModTime: info.ModTime(),
		})
		total += info.Size()
	}
	sort.Slice(files, func(i, j int) bool {
		if !files[i].ModTime.Equal(files[j].ModTime) {
			return files[i].ModTime.After(files[j].ModTime)
		}
		return files[i].Name > files[j].Name
	})
	return files, total
}

// readLastLines efficiently reads up to maxLines trailing lines by seeking
// backwards from EOF in bounded chunks.
func readLastLines(path string, maxLines int) ([]string, error) {
	if maxLines <= 0 {
		return []string{}, nil
	}
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()

	info, err := f.Stat()
	if err != nil {
		return nil, err
	}
	size := info.Size()
	if size == 0 {
		return []string{}, nil
	}

	const chunkSize int64 = 16 << 10
	var tail []byte
	pos := size
	newlines := 0
	for pos > 0 && newlines <= maxLines+1 {
		readSize := chunkSize
		if pos < readSize {
			readSize = pos
		}
		pos -= readSize
		buf := make([]byte, readSize)
		if _, err := f.ReadAt(buf, pos); err != nil && err != io.EOF {
			return nil, err
		}
		newlines += bytes.Count(buf, []byte{'\n'})
		tail = append(buf, tail...)
	}

	text := strings.TrimRight(string(tail), "\r\n")
	if text == "" {
		return []string{}, nil
	}
	lines := strings.Split(text, "\n")
	if len(lines) > maxLines {
		lines = lines[len(lines)-maxLines:]
	}
	for i := range lines {
		lines[i] = strings.TrimRight(lines[i], "\r")
	}
	return lines, nil
}

func (s *Server) apiAdminLogs(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	limit := 200
	if raw := strings.TrimSpace(r.URL.Query().Get("lines")); raw != "" {
		if n, err := strconv.Atoi(raw); err == nil {
			if n < 10 {
				n = 10
			} else if n > 1000 {
				n = 1000
			}
			limit = n
		}
	}
	dir := s.logsDir()
	files, totalBytes := listLogFiles(dir)
	lines := []string{}
	if len(files) > 0 {
		if got, err := readLastLines(filepath.Join(dir, files[0].Name), limit); err == nil {
			lines = got
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"dir":          dir,
		"keep_days":    s.logKeepDays(),
		"max_total_mb": diagMaxTotalMB,
		"total_bytes":  totalBytes,
		"files":        files,
		"lines":        lines,
	})
}

func (s *Server) apiAdminLogsDownload(w http.ResponseWriter, _ *http.Request) {
	dir := s.logsDir()
	files, _ := listLogFiles(dir)
	day := s.clock().Format("2006-01-02")
	filename := fmt.Sprintf("today-diag-%s.log", day)
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("Content-Disposition", `attachment; filename="`+filename+`"`)
	w.Header().Set("Cache-Control", "no-store")
	if len(files) == 0 {
		w.WriteHeader(http.StatusOK)
		return
	}
	f, err := os.Open(filepath.Join(dir, files[0].Name))
	if err != nil {
		w.WriteHeader(http.StatusOK)
		return
	}
	defer f.Close()
	w.WriteHeader(http.StatusOK)
	_, _ = io.Copy(w, f)
}

package server

import (
	"compress/gzip"
	"net/http"
	"strconv"
	"strings"
	"sync"
)

var gzipWriterPool = sync.Pool{
	New: func() any {
		w, _ := gzip.NewWriterLevel(nil, gzip.DefaultCompression)
		return w
	},
}

// withGzip transparently compresses eligible text/JSON/JS/CSS/SVG/manifest
// responses when the client advertises Accept-Encoding: gzip. Binary responses,
// SSE streams, and responses that already set Content-Encoding are passed through.
func withGzip(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodHead || !acceptsGzip(r.Header.Get("Accept-Encoding")) {
			next.ServeHTTP(w, r)
			return
		}
		if strings.Contains(strings.ToLower(r.Header.Get("Accept")), "text/event-stream") ||
			strings.EqualFold(r.Header.Get("Connection"), "upgrade") {
			next.ServeHTTP(w, r)
			return
		}
		gw := &gzipResponseWriter{ResponseWriter: w}
		defer gw.Close()
		next.ServeHTTP(gw, r)
	})
}

func acceptsGzip(header string) bool {
	if header == "" {
		return false
	}
	for _, part := range strings.Split(header, ",") {
		part = strings.TrimSpace(part)
		if part == "" {
			continue
		}
		segs := strings.Split(part, ";")
		if !strings.EqualFold(strings.TrimSpace(segs[0]), "gzip") {
			continue
		}
		q := 1.0
		for _, param := range segs[1:] {
			kv := strings.SplitN(strings.TrimSpace(param), "=", 2)
			if len(kv) == 2 && strings.EqualFold(strings.TrimSpace(kv[0]), "q") {
				if parsed, err := strconv.ParseFloat(strings.TrimSpace(kv[1]), 64); err == nil {
					q = parsed
				}
			}
		}
		if q > 0 {
			return true
		}
	}
	return false
}

func isCompressibleContentType(ct string) bool {
	if ct == "" {
		return false
	}
	media := strings.ToLower(strings.TrimSpace(strings.SplitN(ct, ";", 2)[0]))
	if strings.HasPrefix(media, "text/") {
		return media != "text/event-stream"
	}
	switch media {
	case "application/json",
		"application/manifest+json",
		"application/javascript",
		"application/x-javascript",
		"application/xml",
		"application/xhtml+xml",
		"image/svg+xml":
		return true
	}
	return false
}

func addVaryHeader(h http.Header, value string) {
	for _, existing := range h.Values("Vary") {
		for _, part := range strings.Split(existing, ",") {
			if strings.EqualFold(strings.TrimSpace(part), value) {
				return
			}
		}
	}
	h.Add("Vary", value)
}

const gzipMinBytes = 256

type gzipResponseWriter struct {
	http.ResponseWriter
	gz          *gzip.Writer
	buf         []byte
	decided     bool
	eligible    bool
	wroteHeader bool
	status      int
}

func (w *gzipResponseWriter) init(status int, sniff []byte) {
	w.decided = true
	w.status = status
	if status < 200 || status == http.StatusNoContent || status == http.StatusNotModified {
		return
	}
	hdr := w.Header()
	if hdr.Get("Content-Encoding") != "" {
		return
	}
	ct := hdr.Get("Content-Type")
	if ct == "" && len(sniff) > 0 {
		ct = http.DetectContentType(sniff)
	}
	if !isCompressibleContentType(ct) {
		return
	}
	if hdr.Get("Content-Type") == "" && ct != "" {
		hdr.Set("Content-Type", ct)
	}
	w.eligible = true
}

func (w *gzipResponseWriter) startGzip() error {
	if w.gz != nil {
		return nil
	}
	hdr := w.Header()
	addVaryHeader(hdr, "Accept-Encoding")
	hdr.Set("Content-Encoding", "gzip")
	hdr.Del("Content-Length")
	if !w.wroteHeader {
		w.wroteHeader = true
		w.ResponseWriter.WriteHeader(w.status)
	}
	gz := gzipWriterPool.Get().(*gzip.Writer)
	gz.Reset(w.ResponseWriter)
	w.gz = gz
	if len(w.buf) > 0 {
		pending := w.buf
		w.buf = nil
		if _, err := w.gz.Write(pending); err != nil {
			return err
		}
	}
	return nil
}

func (w *gzipResponseWriter) WriteHeader(code int) {
	if w.decided {
		return
	}
	w.init(code, nil)
	if !w.eligible {
		w.wroteHeader = true
		w.ResponseWriter.WriteHeader(code)
	}
}

func (w *gzipResponseWriter) Write(p []byte) (int, error) {
	if !w.decided {
		w.init(http.StatusOK, p)
	}
	if !w.eligible {
		if !w.wroteHeader {
			w.wroteHeader = true
			w.ResponseWriter.WriteHeader(w.status)
		}
		return w.ResponseWriter.Write(p)
	}
	if w.gz != nil {
		return w.gz.Write(p)
	}
	if len(w.buf)+len(p) >= gzipMinBytes {
		if err := w.startGzip(); err != nil {
			return 0, err
		}
		return w.gz.Write(p)
	}
	w.buf = append(w.buf, p...)
	return len(p), nil
}

func (w *gzipResponseWriter) Flush() {
	if w.eligible && w.gz == nil {
		_ = w.startGzip()
	}
	if w.gz != nil {
		_ = w.gz.Flush()
	}
	if f, ok := w.ResponseWriter.(http.Flusher); ok {
		f.Flush()
	}
}

func (w *gzipResponseWriter) Unwrap() http.ResponseWriter {
	return w.ResponseWriter
}

func (w *gzipResponseWriter) Close() {
	if w.gz != nil {
		_ = w.gz.Close()
		gzipWriterPool.Put(w.gz)
		w.gz = nil
		return
	}
	if w.eligible && !w.wroteHeader {
		w.wroteHeader = true
		w.ResponseWriter.WriteHeader(w.status)
		if len(w.buf) > 0 {
			_, _ = w.ResponseWriter.Write(w.buf)
			w.buf = nil
		}
	}
}

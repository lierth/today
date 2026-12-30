package release

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"
)

// DefaultRepo is the official GitHub repository used when no custom feed is set.
const DefaultRepo = "lierth/today"

// DefaultUpdateFeed is the default GitHub releases/latest API endpoint.
const DefaultUpdateFeed = "https://api.github.com/repos/" + DefaultRepo + "/releases/latest"

// HTTPError records a non-2xx status from an update feed.
type HTTPError struct {
	StatusCode int
}

func (e *HTTPError) Error() string {
	return fmt.Sprintf("HTTP %d", e.StatusCode)
}

// ExplainUpdateError turns raw Go/HTTP/proxy errors into concise, end-user
// friendly Chinese messages. Raw details should only be logged, never shown in
// the UI or persisted in update_last_result.
func ExplainUpdateError(err error) string {
	if err == nil {
		return ""
	}
	var httpErr *HTTPError
	if errors.As(err, &httpErr) {
		switch httpErr.StatusCode {
		case http.StatusNotFound:
			return "仓库暂未发布正式版本"
		case http.StatusForbidden, http.StatusTooManyRequests:
			return "更新源请求频繁，请稍后再试"
		}
	}
	if errors.Is(err, context.DeadlineExceeded) {
		return "连接更新源超时，请检查网络或代理"
	}
	msg := strings.ToLower(err.Error())
	switch {
	case strings.Contains(msg, "proxyconnect") || (strings.Contains(msg, "proxy") && strings.Contains(msg, "connection refused")):
		return "代理无法连接，请检查『网络 → 代理』设置或关闭代理"
	case strings.Contains(msg, "http 404") || strings.Contains(msg, "status 404"):
		return "仓库暂未发布正式版本"
	case strings.Contains(msg, "http 403") || strings.Contains(msg, "http 429") || strings.Contains(msg, "rate limit"):
		return "更新源请求频繁，请稍后再试"
	case strings.Contains(msg, "timeout") || strings.Contains(msg, "deadline"):
		return "连接更新源超时，请检查网络或代理"
	case strings.Contains(msg, "no such host"):
		return "无法解析更新源地址，请检查网络"
	default:
		return "检查更新失败，请稍后重试"
	}
}

// DetectDeployMode reports whether this server process runs inside Docker.
func DetectDeployMode() string {
	if strings.TrimSpace(os.Getenv("TODAY_DOCKER")) == "1" {
		return "docker"
	}
	if _, err := os.Stat("/.dockerenv"); err == nil {
		return "docker"
	}
	return "binary"
}

// Asset describes one downloadable release artifact.
type Asset struct {
	Name string `json:"name"`
	URL  string `json:"browser_download_url"`
}

// LatestRelease is the normalized release metadata fetched from a feed.
type LatestRelease struct {
	Version    string
	PageURL    string
	Notes      string
	AssetsBase string
	Assets     []Asset
}

// GitHubLatestWebURL maps a GitHub releases/latest API or web URL to the
// public web redirect URL (which avoids GitHub's unauthenticated API rate limit).
func GitHubLatestWebURL(feed string) (webURL string, isDirectWeb bool) {
	u, err := url.Parse(strings.TrimSpace(feed))
	if err != nil {
		return "", false
	}
	parts := strings.Split(strings.Trim(u.Path, "/"), "/")
	switch strings.ToLower(u.Host) {
	case "api.github.com":
		if len(parts) == 5 && parts[0] == "repos" && parts[1] != "" && parts[2] != "" &&
			parts[3] == "releases" && parts[4] == "latest" {
			return "https://github.com/" + parts[1] + "/" + parts[2] + "/releases/latest", false
		}
	case "github.com":
		if len(parts) == 4 && parts[0] != "" && parts[1] != "" &&
			parts[2] == "releases" && parts[3] == "latest" {
			return "https://github.com/" + parts[0] + "/" + parts[1] + "/releases/latest", true
		}
	}
	return "", false
}

// ReleaseBase turns .../releases/tag/vX.Y.Z into .../releases/download/vX.Y.Z.
func ReleaseBase(pageURL string) string {
	if pageURL == "" {
		return ""
	}
	if i := strings.Index(pageURL, "/releases/tag/"); i >= 0 {
		return pageURL[:i] + "/releases/download/" + pageURL[i+len("/releases/tag/"):]
	}
	return ""
}

// FetchLatestRelease queries feed (supporting GitHub API, GitHub web redirect
// fallback on 403/429, and compact {"version","url"} JSON).
func FetchLatestRelease(ctx context.Context, client *http.Client, feed string) (*LatestRelease, error) {
	if client == nil {
		client = &http.Client{Timeout: 10 * time.Second}
	}
	if webURL, direct := GitHubLatestWebURL(feed); direct {
		return fetchRedirectRelease(ctx, client, webURL)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, feed, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("User-Agent", "Today")
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusForbidden || resp.StatusCode == http.StatusTooManyRequests {
		if webURL, _ := GitHubLatestWebURL(feed); webURL != "" {
			return fetchRedirectRelease(ctx, client, webURL)
		}
	}
	if resp.StatusCode != http.StatusOK {
		return nil, &HTTPError{StatusCode: resp.StatusCode}
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return nil, err
	}
	var gh struct {
		TagName string  `json:"tag_name"`
		Body    string  `json:"body"`
		HTMLURL string  `json:"html_url"`
		Assets  []Asset `json:"assets"`
	}
	if err := json.Unmarshal(body, &gh); err != nil || strings.TrimSpace(gh.TagName) == "" {
		var small struct {
			Version string `json:"version"`
			URL     string `json:"url"`
		}
		if err2 := json.Unmarshal(body, &small); err2 != nil {
			return nil, fmt.Errorf("invalid feed format")
		}
		ver := strings.TrimSpace(small.Version)
		page := strings.TrimSpace(small.URL)
		if ver == "" || page == "" || !StrictTag(ver) || (!strings.HasPrefix(page, "https://") && !strings.HasPrefix(page, "http://")) {
			return nil, fmt.Errorf("invalid feed metadata")
		}
		return &LatestRelease{Version: ver, PageURL: page}, nil
	}
	ver := strings.TrimSpace(gh.TagName)
	if !StrictTag(ver) {
		return nil, fmt.Errorf("invalid release tag %q", ver)
	}
	return &LatestRelease{
		Version:    ver,
		PageURL:    gh.HTMLURL,
		Notes:      gh.Body,
		AssetsBase: ReleaseBase(gh.HTMLURL),
		Assets:     gh.Assets,
	}, nil
}

func fetchRedirectRelease(ctx context.Context, client *http.Client, latestURL string) (*LatestRelease, error) {
	c := &http.Client{Timeout: 10 * time.Second}
	if client != nil {
		clone := *client
		c = &clone
	}
	c.CheckRedirect = func(*http.Request, []*http.Request) error {
		return http.ErrUseLastResponse
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, latestURL, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "Today")
	resp, err := c.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	var target string
	switch resp.StatusCode {
	case http.StatusMovedPermanently, http.StatusFound, http.StatusSeeOther,
		http.StatusTemporaryRedirect, http.StatusPermanentRedirect:
		loc := strings.TrimSpace(resp.Header.Get("Location"))
		if loc == "" {
			return nil, fmt.Errorf("redirect missing location")
		}
		resolved, err := resp.Request.URL.Parse(loc)
		if err != nil {
			return nil, fmt.Errorf("invalid redirect location")
		}
		target = resolved.String()
	case http.StatusOK:
		target = resp.Request.URL.String()
	default:
		return nil, &HTTPError{StatusCode: resp.StatusCode}
	}
	idx := strings.Index(target, "/releases/tag/")
	if idx < 0 {
		return nil, &HTTPError{StatusCode: http.StatusNotFound}
	}
	tag := target[idx+len("/releases/tag/"):]
	if cut := strings.IndexAny(tag, "?#/"); cut >= 0 {
		tag = tag[:cut]
	}
	tag = strings.TrimSpace(tag)
	if !StrictTag(tag) {
		return nil, fmt.Errorf("invalid redirect tag %q", tag)
	}
	pageURL := target[:idx] + "/releases/tag/" + tag
	if !strings.HasPrefix(pageURL, "https://") && !strings.HasPrefix(pageURL, "http://") {
		return nil, fmt.Errorf("invalid release URL")
	}
	return &LatestRelease{
		Version:    tag,
		PageURL:    pageURL,
		AssetsBase: ReleaseBase(pageURL),
	}, nil
}

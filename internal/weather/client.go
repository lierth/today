package weather

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// BaseURL is the WeatherAPI endpoint. Tests point it at an httptest server.
var BaseURL = "https://api.weatherapi.com/v1/forecast.json"

// AmapBaseURL is the primary mainland-China weather endpoint. Tests replace it
// alongside BaseURL.
var AmapBaseURL = "https://restapi.amap.com/v3/weather/weatherInfo"

var AmapGeocodeBaseURL = "https://restapi.amap.com/v3/geocode/geo"

// DefaultTimeout bounds one refresh; the frame path must never wait on it.
const DefaultTimeout = 5 * time.Second

// CacheTTL is how long one `q` result is reused. One board refreshes once an
// hour, which keeps the free provider quotas comfortable.
const CacheTTL = time.Hour

// ErrNoKey means the person has not configured WeatherAPI yet.
var ErrNoKey = errors.New("weather: no API key")

// ErrBadKey is returned for 401 and 403 so the settings page can say "key
// invalid" instead of "network problem".
var ErrBadKey = errors.New("weather: API key rejected")

// APIError carries a non-2xx answer for the log; it never reaches the frame.
type APIError struct {
	Status int
	Body   string
}

func (e *APIError) Error() string {
	// The body is capped: an upstream error page can be kilobytes of HTML and
	// must not land in the log or the settings page verbatim.
	body := strings.TrimSpace(e.Body)
	if n := len([]rune(body)); n > 120 {
		body = string([]rune(body)[:120]) + "…"
	}
	return fmt.Sprintf("weather: HTTP %d %s", e.Status, body)
}

// IsBadKey reports whether err means the key itself is wrong.
func IsBadKey(err error) bool {
	var api *APIError
	if errors.As(err, &api) {
		return api.Status == http.StatusUnauthorized || api.Status == http.StatusForbidden
	}
	return errors.Is(err, ErrBadKey)
}

type response struct {
	Location struct {
		Name   string `json:"name"`
		Region string `json:"region"`
	} `json:"location"`
	Current struct {
		TempC     float64 `json:"temp_c"`
		WindKph   float64 `json:"wind_kph"`
		Condition struct {
			Text string `json:"text"`
			Code int    `json:"code"`
		} `json:"condition"`
	} `json:"current"`
	Forecast struct {
		Forecastday []struct {
			Day struct {
				MaxC float64 `json:"maxtemp_c"`
				MinC float64 `json:"mintemp_c"`
			} `json:"day"`
		} `json:"forecastday"`
	} `json:"forecast"`
}

type amapResponse struct {
	Status string `json:"status"`
	Info   string `json:"info"`
	Lives  []struct {
		City        string    `json:"city"`
		Weather     string    `json:"weather"`
		Temperature amapFloat `json:"temperature"`
		WindPower   string    `json:"windpower"`
		Humidity    amapFloat `json:"humidity"`
	} `json:"lives"`
	Forecasts []struct {
		Casts []struct {
			DayTemp   amapFloat `json:"daytemp"`
			NightTemp amapFloat `json:"nighttemp"`
		} `json:"casts"`
	} `json:"forecasts"`
}

// Amap's JSON examples encode numeric weather fields as strings. Accept both
// that wire format and numeric values returned by compatible gateways.
type amapFloat float64

func (f *amapFloat) UnmarshalJSON(b []byte) error {
	var n float64
	if err := json.Unmarshal(b, &n); err == nil {
		*f = amapFloat(n)
		return nil
	}
	var s string
	if err := json.Unmarshal(b, &s); err != nil {
		return err
	}
	n, err := strconv.ParseFloat(strings.TrimSpace(s), 64)
	if err != nil {
		return err
	}
	*f = amapFloat(n)
	return nil
}

type amapGeocodeResponse struct {
	Status   string `json:"status"`
	Info     string `json:"info"`
	Geocodes []struct {
		Adcode string `json:"adcode"`
	} `json:"geocodes"`
}

// Parse reads one forecast.json body. It is exported for the tests and for the
// CLI, and it rejects a body that lacks the fields the panel draws, so a
// schema change surfaces as an error instead of a row of zeros.
func Parse(body []byte) (Report, error) {
	var r response
	if err := json.Unmarshal(body, &r); err != nil {
		return Report{}, fmt.Errorf("weather: parse: %w", err)
	}
	if len(r.Forecast.Forecastday) == 0 {
		return Report{}, errors.New("weather: no forecastday")
	}
	if r.Location.Name == "" {
		return Report{}, errors.New("weather: no location name")
	}
	day := r.Forecast.Forecastday[0]
	return Report{
		City:    r.Location.Name,
		Region:  r.Location.Region,
		Text:    r.Current.Condition.Text,
		Code:    r.Current.Condition.Code,
		TempC:   r.Current.TempC,
		WindKph: r.Current.WindKph,
		MaxC:    day.Day.MaxC,
		MinC:    day.Day.MinC,
	}, nil
}

func parseAmap(body []byte) (Report, error) {
	var r amapResponse
	if err := json.Unmarshal(body, &r); err != nil {
		return Report{}, fmt.Errorf("weather: amap parse: %w", err)
	}
	if r.Status != "1" || len(r.Lives) == 0 || r.Lives[0].City == "" {
		if r.Info == "" {
			r.Info = "unknown response"
		}
		return Report{}, fmt.Errorf("weather: amap: %s", r.Info)
	}
	live := r.Lives[0]
	report := Report{
		City: live.City, Code: -1, Text: live.Weather, TempC: float64(live.Temperature),
		WindKph: amapWindKph(live.WindPower),
	}
	if len(r.Forecasts) > 0 && len(r.Forecasts[0].Casts) > 0 {
		report.MaxC = float64(r.Forecasts[0].Casts[0].DayTemp)
		report.MinC = float64(r.Forecasts[0].Casts[0].NightTemp)
	}
	return report, nil
}

func parseAmapForecast(body []byte) (float64, float64, error) {
	var r amapResponse
	if err := json.Unmarshal(body, &r); err != nil {
		return 0, 0, fmt.Errorf("weather: amap forecast parse: %w", err)
	}
	if r.Status != "1" || len(r.Forecasts) == 0 || len(r.Forecasts[0].Casts) == 0 {
		return 0, 0, fmt.Errorf("weather: amap forecast: %s", r.Info)
	}
	cast := r.Forecasts[0].Casts[0]
	return float64(cast.DayTemp), float64(cast.NightTemp), nil
}

func amapWindKph(raw string) float64 {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return 0
	}
	if i := strings.IndexAny(raw, "-~至"); i >= 0 {
		raw = raw[:i]
	}
	n, err := strconv.ParseFloat(strings.Trim(raw, "级 "), 64)
	if err != nil {
		return 0
	}
	// Amap reports Beaufort force. Convert to a representative km/h value so
	// the existing wind formatter keeps one consistent display rule.
	return []float64{0, 5, 11, 19, 28, 38, 49, 61, 74, 88, 102, 117, 130}[minInt(int(n), 12)]
}

func minInt(a, b int) int {
	if a < b {
		return a
	}
	return b
}

// Client fetches and caches forecasts. One client per server process; it is
// safe for concurrent use because every frame request reads it.
type Client struct {
	HTTP *http.Client
	Now  func() time.Time // tests pin the clock

	mu      sync.Mutex
	cache   map[string]entry
	lastErr error
	lastAt  time.Time
	stamp   atomic.Uint64
}

// Stamp returns a monotonically increasing version bumped whenever cached weather changes.
func (c *Client) Stamp() uint64 { return c.stamp.Load() }

type entry struct {
	report   Report
	at       time.Time
	inflight bool
}

// New returns a client with a bounded HTTP timeout.
func New() *Client {
	return &Client{
		HTTP:  &http.Client{Timeout: DefaultTimeout},
		Now:   time.Now,
		cache: make(map[string]entry),
	}
}

// Report returns the forecast for q for drawing.
//
// It never waits for the network. A fresh cache entry is returned directly; a
// stale entry is returned as-is while a background refresh runs (stale-while-
// revalidate); with no entry at all the zero Report comes back and a refresh
// starts. The returned error is advisory: it is non-nil only when there is no
// usable value, so callers may draw whatever they got. A stale value is never
// paired with an error.
func (c *Client) Report(ctx context.Context, key, q string) (Report, error) {
	return c.ReportWithFallback(ctx, "", key, q)
}

// ReportWithFallback prefers Amap and falls back to WeatherAPI when the
// primary request fails. The frame path remains stale-while-revalidate.
func (c *Client) ReportWithFallback(_ context.Context, amapKey, weatherKey, q string) (Report, error) {
	if strings.TrimSpace(amapKey) == "" && strings.TrimSpace(weatherKey) == "" {
		return Report{}, ErrNoKey
	}
	if q == "" {
		return Report{}, errors.New("weather: empty q")
	}
	now := c.Now()
	c.mu.Lock()
	e, ok := c.cache[q]
	if ok && now.Sub(e.at) < CacheTTL {
		c.mu.Unlock()
		return e.report, nil
	}
	if e.inflight {
		c.mu.Unlock()
		return e.report, nil // stale value (or zero) while a refresh runs
	}
	e.inflight = true
	c.cache[q] = e
	c.mu.Unlock()

	// The refresh must not inherit the frame request's deadline: the client
	// has already been answered.
	go c.refresh(amapKey, weatherKey, q)
	if ok {
		return e.report, nil
	}
	return Report{}, nil
}

// refresh fetches one q in the background, with its own timeout, and clears
// the in-flight marker whatever happens.
func (c *Client) refresh(amapKey, weatherKey, q string) {
	ctx, cancel := context.WithTimeout(context.Background(), DefaultTimeout)
	defer cancel()
	now := c.Now()
	report, err := c.fetchWithFallback(ctx, amapKey, weatherKey, q, now)
	c.mu.Lock()
	defer c.mu.Unlock()
	e := c.cache[q]
	e.inflight = false
	if err != nil {
		c.lastErr = err
		c.lastAt = now
		c.cache[q] = e
		return
	}
	e.report = report
	e.at = now
	c.cache[q] = e
	c.lastErr = nil
	c.stamp.Add(1)
}

// WaitRefresh blocks until no refresh for q is in flight. It exists for tests
// and for the settings page's "refresh now"; production frame paths use
// Report, which never blocks.
func (c *Client) WaitRefresh(q string) {
	for {
		c.mu.Lock()
		busy := c.cache[q].inflight
		c.mu.Unlock()
		if !busy {
			return
		}
		time.Sleep(5 * time.Millisecond)
	}
}

// RefreshNow forces a synchronous fetch (settings page button). It returns the
// report and any error.
func (c *Client) RefreshNow(ctx context.Context, key, q string) (Report, error) {
	return c.RefreshNowWithFallback(ctx, "", key, q)
}

func (c *Client) RefreshNowWithFallback(ctx context.Context, amapKey, weatherKey, q string) (Report, error) {
	if strings.TrimSpace(amapKey) == "" && strings.TrimSpace(weatherKey) == "" {
		return Report{}, ErrNoKey
	}
	now := c.Now()
	report, err := c.fetchWithFallback(ctx, amapKey, weatherKey, q, now)
	c.mu.Lock()
	defer c.mu.Unlock()
	if err != nil {
		c.lastErr = err
		c.lastAt = now
		return c.cache[q].report, err
	}
	c.cache[q] = entry{report: report, at: now}
	c.lastErr = nil
	c.stamp.Add(1)
	return report, nil
}

// Cached returns the last value for q without touching the network, and
// whether it is still within CacheTTL. The settings page uses it so opening
// the page never waits on an API call.
func (c *Client) Cached(q string, now time.Time) (Report, bool, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	e, ok := c.cache[q]
	if !ok {
		return Report{}, false, false
	}
	return e.report, true, now.Sub(e.at) < CacheTTL
}

// LastError is what the settings page shows for the most recent fetch failure.
func (c *Client) LastError() (error, time.Time) {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.lastErr, c.lastAt
}

func (c *Client) fetchWithFallback(ctx context.Context, amapKey, weatherKey, q string, now time.Time) (Report, error) {
	if strings.TrimSpace(amapKey) != "" {
		report, err := c.fetchAmap(ctx, amapKey, q, now)
		if err == nil {
			return report, nil
		}
		if strings.TrimSpace(weatherKey) == "" {
			return Report{}, err
		}
	}
	return c.fetchWeatherAPI(ctx, weatherKey, q, now)
}

func (c *Client) fetchWeatherAPI(ctx context.Context, key, q string, now time.Time) (Report, error) {
	params := url.Values{}
	params.Set("key", key)
	params.Set("q", q)
	params.Set("days", "1")
	params.Set("lang", "zh")
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, BaseURL+"?"+params.Encode(), nil)
	if err != nil {
		return Report{}, err
	}
	resp, err := c.HTTP.Do(req)
	if err != nil {
		return Report{}, redactURLError(err)
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return Report{}, fmt.Errorf("weather: read: %w", err)
	}
	if resp.StatusCode != http.StatusOK {
		return Report{}, &APIError{Status: resp.StatusCode, Body: string(body)}
	}
	report, err := Parse(body)
	if err != nil {
		return Report{}, err
	}
	report.Fetched = now
	return report, nil
}

func (c *Client) fetchAmap(ctx context.Context, key, q string, now time.Time) (Report, error) {
	params := url.Values{}
	params.Set("key", key)
	params.Set("city", q)
	params.Set("extensions", "base")
	report, err := c.fetchAmapURL(ctx, params, now)
	if err == nil {
		params.Set("extensions", "all")
		maxC, minC, forecastErr := c.fetchAmapForecastURL(ctx, params)
		if forecastErr != nil {
			return Report{}, forecastErr
		}
		report.MaxC, report.MinC = maxC, minC
		return report, nil
	}
	// Amap's weather API documents city codes as the canonical input. Resolve
	// a human-entered city name once, then retry with the returned adcode.
	geo := url.Values{}
	geo.Set("key", key)
	geo.Set("address", q)
	req, reqErr := http.NewRequestWithContext(ctx, http.MethodGet, AmapGeocodeBaseURL+"?"+geo.Encode(), nil)
	if reqErr != nil {
		return Report{}, err
	}
	resp, reqErr := c.HTTP.Do(req)
	if reqErr != nil {
		return Report{}, err
	}
	body, reqErr := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	resp.Body.Close()
	if reqErr != nil {
		return Report{}, err
	}
	var gr amapGeocodeResponse
	if json.Unmarshal(body, &gr) != nil || gr.Status != "1" || len(gr.Geocodes) == 0 || gr.Geocodes[0].Adcode == "" {
		return Report{}, err
	}
	params.Set("city", gr.Geocodes[0].Adcode)
	report, err = c.fetchAmapURL(ctx, params, now)
	if err != nil {
		return Report{}, err
	}
	params.Set("extensions", "all")
	maxC, minC, err := c.fetchAmapForecastURL(ctx, params)
	if err != nil {
		return Report{}, err
	}
	report.MaxC, report.MinC = maxC, minC
	return report, nil
}

func (c *Client) fetchAmapURL(ctx context.Context, params url.Values, now time.Time) (Report, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, AmapBaseURL+"?"+params.Encode(), nil)
	if err != nil {
		return Report{}, err
	}
	resp, err := c.HTTP.Do(req)
	if err != nil {
		return Report{}, redactURLError(err)
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return Report{}, fmt.Errorf("weather: amap read: %w", err)
	}
	if resp.StatusCode != http.StatusOK {
		return Report{}, &APIError{Status: resp.StatusCode, Body: string(body)}
	}
	report, err := parseAmap(body)
	if err != nil {
		return Report{}, err
	}
	report.Fetched = now
	return report, nil
}

func (c *Client) fetchAmapForecastURL(ctx context.Context, params url.Values) (float64, float64, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, AmapBaseURL+"?"+params.Encode(), nil)
	if err != nil {
		return 0, 0, err
	}
	resp, err := c.HTTP.Do(req)
	if err != nil {
		return 0, 0, redactURLError(err)
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return 0, 0, fmt.Errorf("weather: amap forecast read: %w", err)
	}
	if resp.StatusCode != http.StatusOK {
		return 0, 0, &APIError{Status: resp.StatusCode, Body: string(body)}
	}
	return parseAmapForecast(body)
}

// RoundC formats a Celsius value the way the board draws it: whole degrees,
// no decimal point.
func RoundC(v float64) string { return strconv.Itoa(int(v + 0.5*sign(v))) }

func sign(v float64) float64 {
	if v < 0 {
		return -1
	}
	return 1
}

// redactURLError strips the request URL from transport errors. The key travels
// as a query parameter, and *url.Error.Error() prints the whole URL, so
// wrapping it verbatim would write the key into the log and the settings page.
// Only the operation and the underlying cause are kept.
func redactURLError(err error) error {
	var uerr *url.Error
	if errors.As(err, &uerr) {
		return fmt.Errorf("weather: %s: %w", uerr.Op, uerr.Err)
	}
	return fmt.Errorf("weather: %w", err)
}

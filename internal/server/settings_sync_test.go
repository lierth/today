package server

import (
	"context"
	"encoding/json"
	"net/http"
	"testing"
)

func TestSettingsWeatherStatusJSONTagsAndSync(t *testing.T) {
	e := newTestEnv(t)
	e.login(e.password())
	ctx := context.Background()

	// Simulate desktop writing settings directly into the store.
	if err := e.st.PutSettings(ctx, map[string]string{
		"amap_weather_key":     "amap-secret-1234",
		"weather_api_key":      "wapi-secret-5678",
		"weather_city":         "杭州",
		"weather_amap_enabled": "true",
		"weather_api_enabled":  "false",
		"weather_ip_fallback":  "false",
		"night_off":            "true",
		"night_start":          "22:30",
		"night_end":            "06:30",
		"sound_volume":         "40",
		"sound_keys":           "false",
		"sound_alarm":          "true",
		"alarm_lead_minutes":   "10",
		"backup_keep_days":     "14",
	}); err != nil {
		t.Fatal(err)
	}

	resp := e.get("/api/v2/settings")
	raw := e.readBody(resp)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("GET /api/v2/settings = %d body=%s", resp.StatusCode, raw)
	}
	var payload struct {
		Settings map[string]string `json:"settings"`
		Weather  map[string]any    `json:"weather"`
	}
	if err := json.Unmarshal([]byte(raw), &payload); err != nil {
		t.Fatalf("decode settings: %v", err)
	}

	// Keys must be masked.
	if got := payload.Settings["amap_weather_key"]; got != "••••1234" {
		t.Fatalf("amap_weather_key = %q, want ••••1234", got)
	}
	if got := payload.Settings["weather_api_key"]; got != "••••5678" {
		t.Fatalf("weather_api_key = %q, want ••••5678", got)
	}
	if got := payload.Settings["weather_city"]; got != "杭州" {
		t.Fatalf("weather_city = %q, want 杭州", got)
	}
	if payload.Settings["weather_amap_enabled"] != "true" || payload.Settings["weather_api_enabled"] != "false" ||
		payload.Settings["night_off"] != "true" || payload.Settings["sound_keys"] != "false" ||
		payload.Settings["sound_alarm"] != "true" || payload.Settings["alarm_lead_minutes"] != "10" ||
		payload.Settings["backup_keep_days"] != "14" {
		t.Fatalf("settings mismatch: %+v", payload.Settings)
	}

	// weatherStatus must serialize with lowercase snake_case keys only.
	for _, wantKey := range []string{"key_set", "key_bad", "masked", "city", "source", "detail", "fetched", "disabled"} {
		if _, ok := payload.Weather[wantKey]; !ok {
			t.Fatalf("weather missing JSON key %q: %+v", wantKey, payload.Weather)
		}
	}
	for _, badKey := range []string{"KeySet", "KeyBad", "Masked", "City", "Source", "Detail", "Fetched", "Disabled"} {
		if _, leaked := payload.Weather[badKey]; leaked {
			t.Fatalf("weather leaked PascalCase JSON key %q: %+v", badKey, payload.Weather)
		}
	}
	if payload.Weather["key_set"] != true || payload.Weather["masked"] != "••••1234" {
		t.Fatalf("unexpected weather status: %+v", payload.Weather)
	}

	// PATCH via web API updates values and clears keys/city with empty string "".
	patchResp := e.apiCall("PATCH", "/api/v2/settings", map[string]string{
		"weather_city":         "",
		"amap_weather_key":     "",
		"weather_api_key":      "",
		"weather_amap_enabled": "false",
		"weather_api_enabled":  "true",
		"weather_ip_fallback":  "true",
		"night_off":            "false",
		"night_start":          "23:30",
		"night_end":            "07:30",
		"sound_volume":         "80",
		"sound_keys":           "true",
		"sound_alarm":          "false",
		"alarm_lead_minutes":   "5",
		"backup_keep_days":     "30",
	})
	patchRaw := e.readBody(patchResp)
	if patchResp.StatusCode != http.StatusOK {
		t.Fatalf("PATCH /api/v2/settings = %d body=%s", patchResp.StatusCode, patchRaw)
	}

	// GET /api/v2/settings and Panel SettingsSnapshot must match identically.
	var after struct {
		Settings map[string]string `json:"settings"`
		Weather  map[string]any    `json:"weather"`
	}
	e.apiJSON("GET", "/api/v2/settings", nil, &after)
	snap, err := e.srv.SettingsSnapshot(ctx)
	if err != nil {
		t.Fatal(err)
	}
	for _, k := range []string{
		"weather_city", "amap_weather_key", "weather_api_key",
		"weather_amap_enabled", "weather_api_enabled", "weather_ip_fallback",
		"night_off", "night_start", "night_end",
		"sound_volume", "sound_keys", "sound_alarm", "alarm_lead_minutes", "backup_keep_days",
	} {
		if after.Settings[k] != snap[k] {
			t.Fatalf("key %s drifted: api=%q snapshot=%q", k, after.Settings[k], snap[k])
		}
	}
	if after.Settings["weather_city"] != "" || after.Settings["amap_weather_key"] != "" || after.Settings["weather_api_key"] != "" {
		t.Fatalf("expected cleared fields empty, got %+v", after.Settings)
	}
	if after.Weather["key_set"] != false || after.Weather["masked"] != "" {
		t.Fatalf("expected weather status cleared, got %+v", after.Weather)
	}
}

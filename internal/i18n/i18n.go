// Package i18n provides minimal zero-dependency Chinese/English helpers.
package i18n

import "strings"

const (
	LangSystem = "system"
	LangZH     = "zh"
	LangEN     = "en"
)

// Normalize maps raw language tags to system, zh, or en.
// Unknown or empty values fall back to system.
func Normalize(raw string) string {
	s := strings.ToLower(strings.TrimSpace(raw))
	switch {
	case s == LangZH || strings.HasPrefix(s, "zh-") || strings.HasPrefix(s, "zh_"):
		return LangZH
	case s == LangEN || strings.HasPrefix(s, "en-") || strings.HasPrefix(s, "en_"):
		return LangEN
	default:
		return LangSystem
	}
}

// Resolve picks the effective language ("zh" or "en") from an explicit setting
// and an HTTP Accept-Language header (or locale string).
func Resolve(setting, acceptLang string) string {
	switch Normalize(setting) {
	case LangZH:
		return LangZH
	case LangEN:
		return LangEN
	}
	// Check the primary preference in Accept-Language / locale env.
	for _, part := range strings.Split(acceptLang, ",") {
		tag := strings.ToLower(strings.TrimSpace(strings.SplitN(part, ";", 2)[0]))
		if tag == "" {
			continue
		}
		if strings.HasPrefix(tag, "en") {
			return LangEN
		}
		return LangZH
	}
	return LangZH
}

// Pick returns en when lang is "en", otherwise zh.
func Pick(lang, zh, en string) string {
	if lang == LangEN {
		return en
	}
	return zh
}

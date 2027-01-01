package store

import (
	"errors"
	"fmt"
	"math"
	"sync"
)

// FXSource identifies where the active currency conversion rates originated.
type FXSource string

const (
	FXSourceERAPI       FXSource = "er-api"
	FXSourceFrankfurter FXSource = "frankfurter"
	FXSourceFallback    FXSource = "fallback"
)

// FXSnapshot is an immutable snapshot of CNY conversion rates (1 foreign unit = ? CNY).
type FXSnapshot struct {
	Rates     map[SubCurrency]float64 `json:"rates"`
	UpdatedAt string                  `json:"updated_at"`
	Source    FXSource                `json:"source"`
}

type fxBound struct {
	min float64
	max float64
}

var foreignSubCurrencies = []SubCurrency{
	SubCurrencyUSD,
	SubCurrencyHKD,
	SubCurrencyEUR,
	SubCurrencyJPY,
}

// defaultFXRates holds ECB 1-year average fallback rates (1 foreign unit = ? CNY).
var defaultFXRates = map[SubCurrency]float64{
	SubCurrencyCNY: 1.0,
	SubCurrencyUSD: 6.7849,
	SubCurrencyHKD: 0.8662,
	SubCurrencyEUR: 7.7754,
	SubCurrencyJPY: 0.0427,
}

var fxRateBounds = map[SubCurrency]fxBound{
	SubCurrencyUSD: {min: 3.0, max: 15.0},
	SubCurrencyHKD: {min: 0.3, max: 2.0},
	SubCurrencyEUR: {min: 3.5, max: 16.0},
	SubCurrencyJPY: {min: 0.01, max: 0.2},
}

var (
	fxMu      sync.RWMutex
	currentFX = DefaultCurrencyRates()
)

func cloneFXRates(src map[SubCurrency]float64) map[SubCurrency]float64 {
	dst := make(map[SubCurrency]float64, len(src))
	for k, v := range src {
		dst[k] = v
	}
	return dst
}

// DefaultCurrencyRates returns a deep copy of the built-in fallback rates.
func DefaultCurrencyRates() FXSnapshot {
	return FXSnapshot{
		Rates:     cloneFXRates(defaultFXRates),
		UpdatedAt: "",
		Source:    FXSourceFallback,
	}
}

// CurrencyRates returns a deep copy of the currently active conversion rates.
func CurrencyRates() FXSnapshot {
	fxMu.RLock()
	defer fxMu.RUnlock()
	return FXSnapshot{
		Rates:     cloneFXRates(currentFX.Rates),
		UpdatedAt: currentFX.UpdatedAt,
		Source:    currentFX.Source,
	}
}

func currencyRate(c SubCurrency) float64 {
	if c == SubCurrencyCNY {
		return 1.0
	}
	fxMu.RLock()
	rate, ok := currentFX.Rates[c]
	fxMu.RUnlock()
	if !ok {
		return 1.0
	}
	return rate
}

// ValidateCurrencyRates verifies that all required foreign currencies are present,
// finite, positive, and within plausible market bounds.
func ValidateCurrencyRates(rates map[SubCurrency]float64) error {
	if len(rates) == 0 {
		return errors.New("汇率表为空")
	}
	for _, c := range foreignSubCurrencies {
		v, ok := rates[c]
		if !ok {
			return fmt.Errorf("缺少 %s 汇率", c)
		}
		if math.IsNaN(v) || math.IsInf(v, 0) || v <= 0 {
			return fmt.Errorf("%s 汇率无效", c)
		}
		b := fxRateBounds[c]
		if v < b.min || v > b.max {
			return fmt.Errorf("%s 汇率超出合理范围", c)
		}
	}
	return nil
}

// SetCurrencyRates validates and installs snap as the active conversion rates.
// CNY is always pinned to 1.0. Returns true when any foreign rate changed by more
// than 1e-6 or when transitioning from fallback to a live source.
func SetCurrencyRates(snap FXSnapshot) bool {
	if err := ValidateCurrencyRates(snap.Rates); err != nil {
		return false
	}
	nextRates := make(map[SubCurrency]float64, len(foreignSubCurrencies)+1)
	nextRates[SubCurrencyCNY] = 1.0
	for _, c := range foreignSubCurrencies {
		nextRates[c] = snap.Rates[c]
	}
	src := snap.Source
	if src == "" {
		src = FXSourceFallback
	}
	updatedAt := snap.UpdatedAt
	if src == FXSourceFallback {
		updatedAt = ""
	}

	fxMu.Lock()
	defer fxMu.Unlock()

	changed := currentFX.Source == FXSourceFallback && src != FXSourceFallback
	if !changed {
		for _, c := range foreignSubCurrencies {
			if math.Abs(currentFX.Rates[c]-nextRates[c]) > 1e-6 {
				changed = true
				break
			}
		}
	}
	currentFX = FXSnapshot{
		Rates:     nextRates,
		UpdatedAt: updatedAt,
		Source:    src,
	}
	return changed
}

// ResetCurrencyRatesForTest restores the built-in fallback rates for test cleanup.
func ResetCurrencyRatesForTest() {
	fxMu.Lock()
	currentFX = DefaultCurrencyRates()
	fxMu.Unlock()
}

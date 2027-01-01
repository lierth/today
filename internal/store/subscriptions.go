package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"math"
	"net/url"
	"regexp"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
)

// SubCycle defines the billing interval of a subscription.
type SubCycle string

const (
	SubCycleWeekly     SubCycle = "weekly"
	SubCycleMonthly    SubCycle = "monthly"
	SubCycleQuarterly  SubCycle = "quarterly"
	SubCycleSemiannual SubCycle = "semiannual"
	SubCycleYearly     SubCycle = "yearly"
	SubCycleOnce       SubCycle = "once"
)

// SubCurrency defines supported billing currencies.
type SubCurrency string

const (
	SubCurrencyCNY SubCurrency = "CNY"
	SubCurrencyUSD SubCurrency = "USD"
	SubCurrencyHKD SubCurrency = "HKD"
	SubCurrencyEUR SubCurrency = "EUR"
	SubCurrencyJPY SubCurrency = "JPY"
)

// SubStatus defines the lifecycle state of a subscription.
type SubStatus string

const (
	SubStatusActive    SubStatus = "active"
	SubStatusPaused    SubStatus = "paused"
	SubStatusCancelled SubStatus = "cancelled"
)

// SubCategory groups subscriptions for filtering and display.
type SubCategory string

const (
	SubCategoryAI         SubCategory = "ai"
	SubCategoryCloud      SubCategory = "cloud"
	SubCategoryMedia      SubCategory = "media"
	SubCategoryTools      SubCategory = "tools"
	SubCategoryMembership SubCategory = "membership"
	SubCategoryOther      SubCategory = "other"
)

const (
	maxSubAmountCents = 100_000_000
	maxSubNameRunes   = 80
	maxSubNotesRunes  = 500
	maxSubIconLen     = 32
)

var subIconPattern = regexp.MustCompile(`^[a-z0-9]+(?:-[a-z0-9]+)*$`)

// Subscription is a persisted recurring or one-off renewal entry with computed projection fields.
type Subscription struct {
	ID               string      `json:"id"`
	Name             string      `json:"name"`
	AmountCents      int64       `json:"amount_cents"`
	Currency         SubCurrency `json:"currency"`
	Cycle            SubCycle    `json:"cycle"`
	NextDate         string      `json:"next_date"`
	AutoRenew        bool        `json:"auto_renew"`
	RemindDaysBefore int         `json:"remind_days_before"`
	ReminderSentFor  string      `json:"reminder_sent_for,omitempty"`
	Status           SubStatus   `json:"status"`
	Category         SubCategory `json:"category"`
	Icon             string      `json:"icon"`
	ManageURL        string      `json:"manage_url"`
	Notes            string      `json:"notes"`
	CreatedAt        time.Time   `json:"created_at"`
	UpdatedAt        time.Time   `json:"updated_at"`

	// Computed projection relative to todayKey (not stored in SQLite).
	EffectiveDate      string `json:"effective_date"`
	DaysDelta          int    `json:"days_delta"`
	AmountCNYCents     int64  `json:"amount_cny_cents"`
	MonthlyCNYCents    int64  `json:"monthly_cny_cents"`
	RenewalCount       int    `json:"renewal_count,omitempty"`
	TotalSpentCNYCents int64  `json:"total_spent_cny_cents,omitempty"`
	LastPaidDate       string `json:"last_paid_date,omitempty"`
}

// SubscriptionLog records one actual payment/renewal for a subscription.
type SubscriptionLog struct {
	ID             string      `json:"id"`
	SubscriptionID string      `json:"subscription_id"`
	PaidDate       string      `json:"paid_date"`
	AmountCents    int64       `json:"amount_cents"`
	Currency       SubCurrency `json:"currency"`
	AmountCNYCents int64       `json:"amount_cny_cents"`
	Cycle          SubCycle    `json:"cycle"`
	PeriodStart    string      `json:"period_start,omitempty"`
	PeriodEnd      string      `json:"period_end,omitempty"`
	Note           string      `json:"note,omitempty"`
	CreatedAt      time.Time   `json:"created_at"`
}

// SubRenewOptions allows recording price changes, currency changes, cycle changes,
// or an explicit next billing date when renewing a subscription.
type SubRenewOptions struct {
	PaidDate    string `json:"paid_date,omitempty"`
	AmountCents *int64 `json:"amount_cents,omitempty"`
	Currency    string `json:"currency,omitempty"`
	Cycle       string `json:"cycle,omitempty"`
	NextDate    string `json:"next_date,omitempty"`
	Note        string `json:"note,omitempty"`
}

type subLogSummary struct {
	count         int
	totalCNYCents int64
	lastPaidDate  string
}

// SubscriptionsSummary aggregates spend and renewal counts for active subscriptions.
type SubscriptionsSummary struct {
	ActiveCount     int           `json:"active_count"`
	MonthlyCNYCents int64         `json:"monthly_cny_cents"`
	YearlyCNYCents  int64         `json:"yearly_cny_cents"`
	Due30dCount     int           `json:"due_30d_count"`
	Due30dCNYCents  int64         `json:"due_30d_cny_cents"`
	DueSoonCount    int           `json:"due_soon_count"`
	NextDue         *Subscription `json:"next_due,omitempty"`
}

// SubscriptionPatch carries optional updates for PATCH /api/v2/subscriptions/{id}.
type SubscriptionPatch struct {
	Name             *string
	AmountCents      *int64
	Currency         *string
	Cycle            *string
	NextDate         *string
	AutoRenew        *bool
	RemindDaysBefore *int
	Status           *string
	Category         *string
	Icon             *string
	ManageURL        *string
	Notes            *string
}

func isValidSubCycle(c SubCycle) bool {
	switch c {
	case SubCycleWeekly, SubCycleMonthly, SubCycleQuarterly, SubCycleSemiannual, SubCycleYearly, SubCycleOnce:
		return true
	}
	return false
}

func isValidSubCurrency(c SubCurrency) bool {
	switch c {
	case SubCurrencyCNY, SubCurrencyUSD, SubCurrencyHKD, SubCurrencyEUR, SubCurrencyJPY:
		return true
	}
	return false
}

func isValidSubStatus(st SubStatus) bool {
	switch st {
	case SubStatusActive, SubStatusPaused, SubStatusCancelled:
		return true
	}
	return false
}

func isValidSubCategory(cat SubCategory) bool {
	switch cat {
	case SubCategoryAI, SubCategoryCloud, SubCategoryMedia, SubCategoryTools, SubCategoryMembership, SubCategoryOther:
		return true
	}
	return false
}

func validateManageURL(raw string) (string, error) {
	uStr := strings.TrimSpace(raw)
	if uStr == "" {
		return "", nil
	}
	u, err := url.Parse(uStr)
	if err != nil || u.Host == "" {
		return "", errors.New("管理链接必须是有效的 http 或 https 地址")
	}
	scheme := strings.ToLower(u.Scheme)
	if scheme != "http" && scheme != "https" {
		return "", errors.New("管理链接仅支持 http 或 https 协议")
	}
	return uStr, nil
}

func validateSubscription(sub *Subscription) error {
	sub.Name = strings.TrimSpace(sub.Name)
	if sub.Name == "" {
		return errors.New("请填写订阅名称")
	}
	if utf8.RuneCountInString(sub.Name) > maxSubNameRunes {
		return errors.New("订阅名称不能超过 80 个字")
	}
	if sub.AmountCents < 0 || sub.AmountCents > maxSubAmountCents {
		return errors.New("订阅金额超出允许范围")
	}
	if sub.Currency == "" {
		sub.Currency = SubCurrencyCNY
	}
	sub.Currency = SubCurrency(strings.ToUpper(strings.TrimSpace(string(sub.Currency))))
	if !isValidSubCurrency(sub.Currency) {
		return errors.New("不支持的货币类型")
	}
	if sub.Cycle == "" {
		sub.Cycle = SubCycleMonthly
	}
	sub.Cycle = SubCycle(strings.ToLower(strings.TrimSpace(string(sub.Cycle))))
	if !isValidSubCycle(sub.Cycle) {
		return errors.New("不支持的续费周期")
	}
	sub.NextDate = strings.TrimSpace(sub.NextDate)
	if _, err := parseDateOnly(sub.NextDate); err != nil {
		return errors.New("续费日期格式无效，请使用 YYYY-MM-DD")
	}
	if sub.RemindDaysBefore < -1 || sub.RemindDaysBefore > 30 {
		return errors.New("提前提醒天数须为 -1 或 0–30")
	}
	if sub.Status == "" {
		sub.Status = SubStatusActive
	}
	sub.Status = SubStatus(strings.ToLower(strings.TrimSpace(string(sub.Status))))
	if !isValidSubStatus(sub.Status) {
		return errors.New("不支持的订阅状态")
	}
	if sub.Category == "" {
		sub.Category = SubCategoryOther
	}
	sub.Category = SubCategory(strings.ToLower(strings.TrimSpace(string(sub.Category))))
	if !isValidSubCategory(sub.Category) {
		return errors.New("不支持的订阅分类")
	}
	sub.Icon = strings.ToLower(strings.TrimSpace(sub.Icon))
	if sub.Icon != "" && (len(sub.Icon) > maxSubIconLen || !subIconPattern.MatchString(sub.Icon)) {
		return errors.New("图标标识格式无效")
	}
	cleanURL, err := validateManageURL(sub.ManageURL)
	if err != nil {
		return err
	}
	sub.ManageURL = cleanURL
	sub.Notes = strings.TrimSpace(sub.Notes)
	if utf8.RuneCountInString(sub.Notes) > maxSubNotesRunes {
		return errors.New("备注不能超过 500 个字")
	}
	return nil
}

func stepSubscriptionDate(base time.Time, anchorDay, step int, cycle SubCycle) time.Time {
	switch cycle {
	case SubCycleWeekly:
		return base.AddDate(0, 0, step*7)
	case SubCycleMonthly:
		return clampMonthDay(base.Year(), base.Month()+time.Month(step), anchorDay)
	case SubCycleQuarterly:
		return clampMonthDay(base.Year(), base.Month()+time.Month(step*3), anchorDay)
	case SubCycleSemiannual:
		return clampMonthDay(base.Year(), base.Month()+time.Month(step*6), anchorDay)
	case SubCycleYearly:
		return clampMonthDay(base.Year()+step, base.Month(), anchorDay)
	default:
		return base
	}
}

func amountToCNYCents(amountCents int64, currency SubCurrency) int64 {
	return int64(math.Round(float64(amountCents) * currencyRate(currency)))
}

func monthlyCNYCentsFor(sub Subscription) int64 {
	if sub.Status != SubStatusActive || sub.Cycle == SubCycleOnce {
		return 0
	}
	cny := float64(amountToCNYCents(sub.AmountCents, sub.Currency))
	switch sub.Cycle {
	case SubCycleWeekly:
		return int64(math.Round(cny * 52.0 / 12.0))
	case SubCycleMonthly:
		return int64(math.Round(cny))
	case SubCycleQuarterly:
		return int64(math.Round(cny / 3.0))
	case SubCycleSemiannual:
		return int64(math.Round(cny / 6.0))
	case SubCycleYearly:
		return int64(math.Round(cny / 12.0))
	default:
		return 0
	}
}

// ComputeSubscriptionProjection computes effective renewal date, signed days delta
// relative to todayKey, and CNY-normalized cost metrics.
func ComputeSubscriptionProjection(sub *Subscription, todayKey string) {
	if sub == nil {
		return
	}
	sub.AmountCNYCents = amountToCNYCents(sub.AmountCents, sub.Currency)
	sub.MonthlyCNYCents = monthlyCNYCentsFor(*sub)
	sub.EffectiveDate = sub.NextDate
	sub.DaysDelta = 0

	today, err := parseDateOnly(todayKey)
	if err != nil {
		return
	}
	base, err := parseDateOnly(sub.NextDate)
	if err != nil {
		return
	}
	daysBetween := func(a, b time.Time) int {
		return int(b.Sub(a).Hours() / 24)
	}

	occ := base
	if sub.Status == SubStatusActive && sub.AutoRenew && sub.Cycle != SubCycleOnce && occ.Before(today) {
		anchorDay := base.Day()
		if sub.Cycle == SubCycleWeekly {
			diff := daysBetween(occ, today)
			weeks := (diff + 6) / 7
			occ = occ.AddDate(0, 0, weeks*7)
		} else {
			for step := 1; step <= 6000; step++ {
				cand := stepSubscriptionDate(base, anchorDay, step, sub.Cycle)
				if !cand.Before(today) {
					occ = cand
					break
				}
			}
		}
	}
	sub.EffectiveDate = occ.Format("2006-01-02")
	sub.DaysDelta = daysBetween(today, occ)
}

// FormatSubscriptionAmount returns a compact human-readable amount string, e.g. "¥68" or "$20".
func FormatSubscriptionAmount(amountCents int64, currency SubCurrency) string {
	symbol := "¥"
	switch currency {
	case SubCurrencyUSD:
		symbol = "$"
	case SubCurrencyHKD:
		symbol = "HK$"
	case SubCurrencyEUR:
		symbol = "€"
	case SubCurrencyJPY:
		symbol = "JP¥"
	}
	if amountCents%100 == 0 {
		return fmt.Sprintf("%s%d", symbol, amountCents/100)
	}
	return fmt.Sprintf("%s%.2f", symbol, float64(amountCents)/100.0)
}

func scanSubscriptionRow(sc interface{ Scan(...any) error }) (Subscription, error) {
	var (
		sub       Subscription
		currency  string
		cycle     string
		autoInt   int
		status    string
		category  string
		createdAt string
		updatedAt string
	)
	if err := sc.Scan(
		&sub.ID, &sub.Name, &sub.AmountCents, &currency, &cycle, &sub.NextDate,
		&autoInt, &sub.RemindDaysBefore, &sub.ReminderSentFor, &status, &category,
		&sub.Icon, &sub.ManageURL, &sub.Notes, &createdAt, &updatedAt,
	); err != nil {
		return Subscription{}, err
	}
	sub.Currency = SubCurrency(currency)
	sub.Cycle = SubCycle(cycle)
	sub.AutoRenew = autoInt != 0
	sub.Status = SubStatus(status)
	sub.Category = SubCategory(category)
	if t := parseTime(createdAt); t != nil {
		sub.CreatedAt = *t
	}
	if t := parseTime(updatedAt); t != nil {
		sub.UpdatedAt = *t
	}
	return sub, nil
}

func subStatusOrder(st SubStatus) int {
	switch st {
	case SubStatusActive:
		return 0
	case SubStatusPaused:
		return 1
	default:
		return 2
	}
}

const subscriptionSelectCols = `id, name, amount_cents, currency, cycle, next_date, auto_renew,
	remind_days_before, reminder_sent_for, status, category, icon, manage_url, notes, created_at, updated_at`

// ListSubscriptions returns all subscriptions sorted active-first by DaysDelta ascending,
// along with aggregated CNY spend and due-soon summary metrics.
func (s *Store) ListSubscriptions(ctx context.Context, todayKey string) ([]Subscription, SubscriptionsSummary, error) {
	rows, err := s.readDB().QueryContext(ctx, `SELECT `+subscriptionSelectCols+` FROM subscriptions`)
	if err != nil {
		return nil, SubscriptionsSummary{}, fmt.Errorf("store: list subscriptions: %w", err)
	}
	defer rows.Close()

	subs := make([]Subscription, 0)
	for rows.Next() {
		sub, err := scanSubscriptionRow(rows)
		if err != nil {
			return nil, SubscriptionsSummary{}, fmt.Errorf("store: scan subscription: %w", err)
		}
		ComputeSubscriptionProjection(&sub, todayKey)
		subs = append(subs, sub)
	}
	if err := rows.Err(); err != nil {
		return nil, SubscriptionsSummary{}, fmt.Errorf("store: list subscriptions err: %w", err)
	}
	if err := rows.Close(); err != nil {
		return nil, SubscriptionsSummary{}, fmt.Errorf("store: close subscriptions rows: %w", err)
	}
	if len(subs) > 0 {
		sums, err := s.loadSubscriptionLogSummaries(ctx, "")
		if err != nil {
			return nil, SubscriptionsSummary{}, err
		}
		for i := range subs {
			if sum, ok := sums[subs[i].ID]; ok {
				subs[i].RenewalCount = sum.count
				subs[i].TotalSpentCNYCents = sum.totalCNYCents
				subs[i].LastPaidDate = sum.lastPaidDate
			}
		}
	}

	sort.Slice(subs, func(i, j int) bool {
		oi, oj := subStatusOrder(subs[i].Status), subStatusOrder(subs[j].Status)
		if oi != oj {
			return oi < oj
		}
		if subs[i].DaysDelta != subs[j].DaysDelta {
			return subs[i].DaysDelta < subs[j].DaysDelta
		}
		if subs[i].Name != subs[j].Name {
			return subs[i].Name < subs[j].Name
		}
		return subs[i].ID < subs[j].ID
	})

	var summary SubscriptionsSummary
	for i := range subs {
		sub := &subs[i]
		if sub.Status != SubStatusActive {
			continue
		}
		summary.ActiveCount++
		summary.MonthlyCNYCents += sub.MonthlyCNYCents
		if sub.DaysDelta >= 0 && sub.DaysDelta <= 30 {
			summary.Due30dCount++
			summary.Due30dCNYCents += sub.AmountCNYCents
		}
		if sub.DaysDelta <= 7 {
			summary.DueSoonCount++
		}
		if summary.NextDue == nil && sub.DaysDelta >= 0 {
			cp := *sub
			summary.NextDue = &cp
		}
	}
	if summary.NextDue == nil {
		for i := range subs {
			if subs[i].Status == SubStatusActive {
				cp := subs[i]
				summary.NextDue = &cp
				break
			}
		}
	}
	summary.YearlyCNYCents = summary.MonthlyCNYCents * 12
	return subs, summary, nil
}

// GetSubscription loads a single subscription by ID with its projection computed for todayKey.
func (s *Store) GetSubscription(ctx context.Context, id, todayKey string) (Subscription, error) {
	row := s.readDB().QueryRowContext(ctx, `SELECT `+subscriptionSelectCols+` FROM subscriptions WHERE id = ?`, id)
	sub, err := scanSubscriptionRow(row)
	if errors.Is(err, sql.ErrNoRows) {
		return Subscription{}, ErrNotFound
	}
	if err != nil {
		return Subscription{}, fmt.Errorf("store: get subscription: %w", err)
	}
	ComputeSubscriptionProjection(&sub, todayKey)
	sums, err := s.loadSubscriptionLogSummaries(ctx, sub.ID)
	if err != nil {
		return Subscription{}, err
	}
	if sum, ok := sums[sub.ID]; ok {
		sub.RenewalCount = sum.count
		sub.TotalSpentCNYCents = sum.totalCNYCents
		sub.LastPaidDate = sum.lastPaidDate
	}
	return sub, nil
}

// CreateSubscription validates and inserts a new subscription row.
func (s *Store) CreateSubscription(ctx context.Context, sub Subscription, todayKey string) (Subscription, error) {
	if err := validateSubscription(&sub); err != nil {
		return Subscription{}, err
	}
	now := s.Now().UTC()
	sub.ID = "sub-" + uuid.NewString()
	sub.ReminderSentFor = ""
	sub.CreatedAt = now
	sub.UpdatedAt = now
	autoInt := 0
	if sub.AutoRenew {
		autoInt = 1
	}
	if _, err := s.db.ExecContext(ctx, `INSERT INTO subscriptions (
		id, name, amount_cents, currency, cycle, next_date, auto_renew,
		remind_days_before, reminder_sent_for, status, category, icon, manage_url, notes, created_at, updated_at
	) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
		sub.ID, sub.Name, sub.AmountCents, string(sub.Currency), string(sub.Cycle), sub.NextDate,
		autoInt, sub.RemindDaysBefore, sub.ReminderSentFor, string(sub.Status), string(sub.Category),
		sub.Icon, sub.ManageURL, sub.Notes, timeStr(now), timeStr(now),
	); err != nil {
		return Subscription{}, fmt.Errorf("store: create subscription: %w", err)
	}
	s.BumpRev()
	ComputeSubscriptionProjection(&sub, todayKey)
	return sub, nil
}

// UpdateSubscription applies patch to an existing subscription, clearing reminder_sent_for
// when schedule or reminder settings change.
func (s *Store) UpdateSubscription(ctx context.Context, id string, patch SubscriptionPatch, todayKey string) (Subscription, error) {
	sub, err := s.GetSubscription(ctx, id, todayKey)
	if err != nil {
		return Subscription{}, err
	}
	prevDate := sub.NextDate
	prevCycle := sub.Cycle
	prevRemind := sub.RemindDaysBefore
	prevStatus := sub.Status

	if patch.Name != nil {
		sub.Name = *patch.Name
	}
	if patch.AmountCents != nil {
		sub.AmountCents = *patch.AmountCents
	}
	if patch.Currency != nil {
		sub.Currency = SubCurrency(*patch.Currency)
	}
	if patch.Cycle != nil {
		sub.Cycle = SubCycle(*patch.Cycle)
	}
	if patch.NextDate != nil {
		sub.NextDate = *patch.NextDate
	}
	if patch.AutoRenew != nil {
		sub.AutoRenew = *patch.AutoRenew
	}
	if patch.RemindDaysBefore != nil {
		sub.RemindDaysBefore = *patch.RemindDaysBefore
	}
	if patch.Status != nil {
		sub.Status = SubStatus(*patch.Status)
	}
	if patch.Category != nil {
		sub.Category = SubCategory(*patch.Category)
	}
	if patch.Icon != nil {
		sub.Icon = *patch.Icon
	}
	if patch.ManageURL != nil {
		sub.ManageURL = *patch.ManageURL
	}
	if patch.Notes != nil {
		sub.Notes = *patch.Notes
	}

	if err := validateSubscription(&sub); err != nil {
		return Subscription{}, err
	}
	if sub.NextDate != prevDate || sub.Cycle != prevCycle || sub.RemindDaysBefore != prevRemind ||
		(prevStatus != SubStatusActive && sub.Status == SubStatusActive) {
		sub.ReminderSentFor = ""
	}
	now := s.Now().UTC()
	sub.UpdatedAt = now
	autoInt := 0
	if sub.AutoRenew {
		autoInt = 1
	}
	if _, err := s.db.ExecContext(ctx, `UPDATE subscriptions SET
		name=?, amount_cents=?, currency=?, cycle=?, next_date=?, auto_renew=?,
		remind_days_before=?, reminder_sent_for=?, status=?, category=?, icon=?, manage_url=?, notes=?, updated_at=?
		WHERE id=?`,
		sub.Name, sub.AmountCents, string(sub.Currency), string(sub.Cycle), sub.NextDate,
		autoInt, sub.RemindDaysBefore, sub.ReminderSentFor, string(sub.Status), string(sub.Category),
		sub.Icon, sub.ManageURL, sub.Notes, timeStr(now), sub.ID,
	); err != nil {
		return Subscription{}, fmt.Errorf("store: update subscription: %w", err)
	}
	s.BumpRev()
	ComputeSubscriptionProjection(&sub, todayKey)
	return sub, nil
}

// RenewSubscription marks the current occurrence as renewed using current price/cycle
// and todayKey as the payment date.
func (s *Store) RenewSubscription(ctx context.Context, id, todayKey string) (Subscription, error) {
	sub, _, err := s.RenewSubscriptionWithOptions(ctx, id, SubRenewOptions{}, todayKey)
	return sub, err
}

// RenewSubscriptionWithOptions records a payment log (supporting price, currency, cycle,
// or explicit next_date adjustments) and updates the subscription in a single transaction.
func (s *Store) RenewSubscriptionWithOptions(ctx context.Context, id string, opts SubRenewOptions, todayKey string) (Subscription, SubscriptionLog, error) {
	id = strings.TrimSpace(id)
	if id == "" {
		return Subscription{}, SubscriptionLog{}, ErrNotFound
	}
	paidRaw := strings.TrimSpace(opts.PaidDate)
	if paidRaw == "" {
		paidRaw = todayKey
	}
	paidTime, paidDate, err := parseStrictDateOnly(paidRaw)
	if err != nil {
		return Subscription{}, SubscriptionLog{}, errors.New("付款日期格式无效，应为 YYYY-MM-DD")
	}
	note := normalizeDayLogNote(opts.Note)

	var explicitNext string
	if strings.TrimSpace(opts.NextDate) != "" {
		_, explicitNext, err = parseStrictDateOnly(opts.NextDate)
		if err != nil {
			return Subscription{}, SubscriptionLog{}, errors.New("下次续费日期格式无效，应为 YYYY-MM-DD")
		}
	}

	now := s.Now().UTC()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return Subscription{}, SubscriptionLog{}, fmt.Errorf("store: begin renew subscription: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	row := tx.QueryRowContext(ctx, `SELECT `+subscriptionSelectCols+` FROM subscriptions WHERE id = ?`, id)
	sub, err := scanSubscriptionRow(row)
	if errors.Is(err, sql.ErrNoRows) {
		return Subscription{}, SubscriptionLog{}, ErrNotFound
	}
	if err != nil {
		return Subscription{}, SubscriptionLog{}, fmt.Errorf("store: load subscription for renew: %w", err)
	}
	origStatus := sub.Status
	origBase, _ := parseDateOnly(sub.NextDate)
	ComputeSubscriptionProjection(&sub, todayKey)

	newAmount := sub.AmountCents
	if opts.AmountCents != nil {
		if *opts.AmountCents < 0 || *opts.AmountCents > maxSubAmountCents {
			return Subscription{}, SubscriptionLog{}, errors.New("订阅金额超出允许范围")
		}
		newAmount = *opts.AmountCents
	}
	newCurrency := sub.Currency
	if strings.TrimSpace(opts.Currency) != "" {
		c := SubCurrency(strings.ToUpper(strings.TrimSpace(opts.Currency)))
		if !isValidSubCurrency(c) {
			return Subscription{}, SubscriptionLog{}, errors.New("不支持的币种")
		}
		newCurrency = c
	}
	newCycle := sub.Cycle
	if strings.TrimSpace(opts.Cycle) != "" {
		cy := SubCycle(strings.ToLower(strings.TrimSpace(opts.Cycle)))
		if !isValidSubCycle(cy) {
			return Subscription{}, SubscriptionLog{}, errors.New("不支持的续费周期")
		}
		newCycle = cy
	}

	var periodStart, periodEnd string
	if explicitNext != "" {
		periodStart = paidDate
		periodEnd = explicitNext
		sub.NextDate = explicitNext
		sub.Status = SubStatusActive
	} else if newCycle == SubCycleOnce {
		periodStart = paidDate
		periodEnd = paidDate
		sub.Status = SubStatusCancelled
	} else {
		var startTime time.Time
		var anchorDay int
		if origStatus == SubStatusActive && sub.EffectiveDate != "" && sub.EffectiveDate >= paidDate {
			periodStart = sub.EffectiveDate
			if effTime, err := parseDateOnly(sub.EffectiveDate); err == nil {
				startTime = effTime
			} else {
				startTime = paidTime
			}
			if !origBase.IsZero() {
				anchorDay = origBase.Day()
			} else {
				anchorDay = startTime.Day()
			}
		} else {
			periodStart = paidDate
			startTime = paidTime
			anchorDay = paidTime.Day()
		}
		periodEnd = stepSubscriptionDate(startTime, anchorDay, 1, newCycle).Format("2006-01-02")
		sub.NextDate = periodEnd
		sub.Status = SubStatusActive
	}

	sub.AmountCents = newAmount
	sub.Currency = newCurrency
	sub.Cycle = newCycle
	sub.ReminderSentFor = ""
	sub.UpdatedAt = now

	logEntry := SubscriptionLog{
		ID:             uuid.NewString(),
		SubscriptionID: sub.ID,
		PaidDate:       paidDate,
		AmountCents:    newAmount,
		Currency:       newCurrency,
		AmountCNYCents: amountToCNYCents(newAmount, newCurrency),
		Cycle:          newCycle,
		PeriodStart:    periodStart,
		PeriodEnd:      periodEnd,
		Note:           note,
		CreatedAt:      now,
	}

	if _, err := tx.ExecContext(ctx, `
		INSERT INTO subscription_logs (
			id, subscription_id, paid_date, amount_cents, currency,
			amount_cny_cents, cycle, period_start, period_end, note, created_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		logEntry.ID, logEntry.SubscriptionID, logEntry.PaidDate, logEntry.AmountCents,
		string(logEntry.Currency), logEntry.AmountCNYCents, string(logEntry.Cycle),
		logEntry.PeriodStart, logEntry.PeriodEnd, logEntry.Note, timeStr(logEntry.CreatedAt),
	); err != nil {
		return Subscription{}, SubscriptionLog{}, fmt.Errorf("store: insert subscription log: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `UPDATE subscriptions SET
		amount_cents=?, currency=?, cycle=?, next_date=?, status=?, reminder_sent_for=?, updated_at=?
		WHERE id=?`,
		sub.AmountCents, string(sub.Currency), string(sub.Cycle), sub.NextDate,
		string(sub.Status), sub.ReminderSentFor, timeStr(now), sub.ID,
	); err != nil {
		return Subscription{}, SubscriptionLog{}, fmt.Errorf("store: renew subscription: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return Subscription{}, SubscriptionLog{}, fmt.Errorf("store: commit renew subscription: %w", err)
	}
	s.BumpRev()

	ComputeSubscriptionProjection(&sub, todayKey)
	if sums, err := s.loadSubscriptionLogSummaries(ctx, sub.ID); err == nil {
		if sum, ok := sums[sub.ID]; ok {
			sub.RenewalCount = sum.count
			sub.TotalSpentCNYCents = sum.totalCNYCents
			sub.LastPaidDate = sum.lastPaidDate
		}
	}
	return sub, logEntry, nil
}

// DeleteSubscription removes a subscription row and its renewal logs in one transaction.
func (s *Store) DeleteSubscription(ctx context.Context, id string) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("store: begin delete subscription: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	res, err := tx.ExecContext(ctx, `DELETE FROM subscriptions WHERE id = ?`, id)
	if err != nil {
		return fmt.Errorf("store: delete subscription: %w", err)
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		return ErrNotFound
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM subscription_logs WHERE subscription_id = ?`, id); err != nil {
		return fmt.Errorf("store: delete subscription logs: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("store: commit delete subscription: %w", err)
	}
	s.BumpRev()
	return nil
}

func (s *Store) loadSubscriptionLogSummaries(ctx context.Context, subID string) (map[string]subLogSummary, error) {
	query := `SELECT subscription_id, COUNT(*), COALESCE(SUM(amount_cny_cents), 0), COALESCE(MAX(paid_date), '')
		FROM subscription_logs`
	var args []any
	if subID != "" {
		query += ` WHERE subscription_id = ?`
		args = append(args, subID)
	}
	query += ` GROUP BY subscription_id`

	rows, err := s.readDB().QueryContext(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("store: load subscription log summaries: %w", err)
	}
	defer rows.Close()

	out := make(map[string]subLogSummary)
	for rows.Next() {
		var id string
		var sum subLogSummary
		if err := rows.Scan(&id, &sum.count, &sum.totalCNYCents, &sum.lastPaidDate); err != nil {
			return nil, fmt.Errorf("store: scan subscription log summary: %w", err)
		}
		out[id] = sum
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("store: subscription log summary rows: %w", err)
	}
	return out, nil
}

func scanSubscriptionLog(s interface{ Scan(...any) error }) (SubscriptionLog, error) {
	var l SubscriptionLog
	var currency, cycle, createdRaw string
	if err := s.Scan(
		&l.ID, &l.SubscriptionID, &l.PaidDate, &l.AmountCents, &currency,
		&l.AmountCNYCents, &cycle, &l.PeriodStart, &l.PeriodEnd, &l.Note, &createdRaw,
	); err != nil {
		return SubscriptionLog{}, err
	}
	l.Currency = SubCurrency(currency)
	l.Cycle = SubCycle(cycle)
	if t := parseTime(createdRaw); t != nil {
		l.CreatedAt = *t
	}
	return l, nil
}

// ListSubscriptionLogs returns payment logs for one subscription ordered newest first.
// Returns ErrNotFound if the parent subscription does not exist.
func (s *Store) ListSubscriptionLogs(ctx context.Context, subID string) ([]SubscriptionLog, error) {
	subID = strings.TrimSpace(subID)
	if subID == "" {
		return nil, ErrNotFound
	}
	var exists int
	if err := s.readDB().QueryRowContext(ctx, `SELECT 1 FROM subscriptions WHERE id = ?`, subID).Scan(&exists); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, fmt.Errorf("store: check subscription: %w", err)
	}
	rows, err := s.readDB().QueryContext(ctx, `
		SELECT id, subscription_id, paid_date, amount_cents, currency,
		       amount_cny_cents, cycle, period_start, period_end, note, created_at
		FROM subscription_logs
		WHERE subscription_id = ?
		ORDER BY paid_date DESC, created_at DESC`, subID)
	if err != nil {
		return nil, fmt.Errorf("store: list subscription logs: %w", err)
	}
	defer rows.Close()

	out := make([]SubscriptionLog, 0)
	for rows.Next() {
		l, err := scanSubscriptionLog(rows)
		if err != nil {
			return nil, fmt.Errorf("store: scan subscription log: %w", err)
		}
		out = append(out, l)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("store: list subscription logs rows: %w", err)
	}
	return out, nil
}

// ListAllSubscriptionLogs returns all subscription logs for account export.
func (s *Store) ListAllSubscriptionLogs(ctx context.Context) ([]SubscriptionLog, error) {
	rows, err := s.readDB().QueryContext(ctx, `
		SELECT id, subscription_id, paid_date, amount_cents, currency,
		       amount_cny_cents, cycle, period_start, period_end, note, created_at
		FROM subscription_logs
		ORDER BY paid_date DESC, created_at DESC
		LIMIT 10000`)
	if err != nil {
		return nil, fmt.Errorf("store: list all subscription logs: %w", err)
	}
	defer rows.Close()

	out := make([]SubscriptionLog, 0)
	for rows.Next() {
		l, err := scanSubscriptionLog(rows)
		if err != nil {
			return nil, fmt.Errorf("store: scan subscription log: %w", err)
		}
		out = append(out, l)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("store: list all subscription logs rows: %w", err)
	}
	return out, nil
}

// DeleteSubscriptionLog removes a single renewal log entry for subID.
func (s *Store) DeleteSubscriptionLog(ctx context.Context, subID, logID string) error {
	subID = strings.TrimSpace(subID)
	logID = strings.TrimSpace(logID)
	if subID == "" || logID == "" {
		return ErrNotFound
	}
	res, err := s.db.ExecContext(ctx, `DELETE FROM subscription_logs WHERE id = ? AND subscription_id = ?`, logID, subID)
	if err != nil {
		return fmt.Errorf("store: delete subscription log: %w", err)
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	s.BumpRev()
	return nil
}

// DueSubscriptionReminders returns active subscriptions within their remind_days_before window
// (and at most 3 days overdue for manual renewals) that have not been notified today.
func (s *Store) DueSubscriptionReminders(ctx context.Context, todayKey string) ([]Subscription, error) {
	subs, _, err := s.ListSubscriptions(ctx, todayKey)
	if err != nil {
		return nil, err
	}
	due := make([]Subscription, 0)
	for _, sub := range subs {
		if sub.Status != SubStatusActive || sub.RemindDaysBefore < 0 {
			continue
		}
		if sub.DaysDelta > sub.RemindDaysBefore || sub.DaysDelta < -3 {
			continue
		}
		sentKey := sub.EffectiveDate + ":" + todayKey
		if sub.ReminderSentFor == sentKey {
			continue
		}
		due = append(due, sub)
	}
	return due, nil
}

// MarkSubscriptionReminderSent records that a reminder notification was delivered for sentKey.
func (s *Store) MarkSubscriptionReminderSent(ctx context.Context, id, sentKey string) error {
	if _, err := s.db.ExecContext(ctx, `UPDATE subscriptions SET reminder_sent_for=?, updated_at=? WHERE id=?`,
		sentKey, timeStr(s.Now().UTC()), id,
	); err != nil {
		return fmt.Errorf("store: mark subscription reminder sent: %w", err)
	}
	s.BumpRev()
	return nil
}

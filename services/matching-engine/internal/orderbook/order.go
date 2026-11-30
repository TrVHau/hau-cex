package orderbook

import (
	"github.com/TrVHau/hau-cex/services/matching-engine/internal/fixed"
)

type Side string

const (
	Buy  Side = "BUY"
	Sell Side = "SELL"
)

type OrderType string

const (
	TypeLimit     OrderType = "LIMIT"
	TypeMarket    OrderType = "MARKET"
	TypeStopLimit OrderType = "STOP_LIMIT"
)

type TimeInForce string

const (
	TifGTC      TimeInForce = "GTC"
	TifIOC      TimeInForce = "IOC"
	TifFOK      TimeInForce = "FOK"
	TifPostOnly TimeInForce = "POST_ONLY"
)

type TriggerDirection string

const (
	TriggerGTE TriggerDirection = "GTE"
	TriggerLTE TriggerDirection = "LTE"
)

type Order struct {
	OrderID           string
	UserID            string
	TradingPairID     string
	Side              Side
	Type              OrderType
	TimeInForce       TimeInForce
	Price             fixed.Decimal
	StopPrice         fixed.Decimal
	TriggerDirection  TriggerDirection
	OriginalQuantity  fixed.Decimal
	RemainingQuantity fixed.Decimal
	MaxQuoteBudget    fixed.Decimal
	QuoteBudgetMode   bool
	StepSize          fixed.Decimal
	OrderSeq          uint64
}

func (o *Order) IsMarket() bool {
	return o.Type == TypeMarket
}

func (o *Order) IsStopLimit() bool {
	return o.Type == TypeStopLimit
}

func (o *Order) EffectiveTIF() TimeInForce {
	if o.TimeInForce == "" {
		return TifGTC
	}
	return o.TimeInForce
}

func (o *Order) IsStopTriggered(lastPrice fixed.Decimal) bool {
	if lastPrice.Cmp(fixed.Zero()) <= 0 {
		return false
	}
	if o.TriggerDirection == TriggerLTE {
		return lastPrice.Cmp(o.StopPrice) <= 0
	}
	return lastPrice.Cmp(o.StopPrice) >= 0
}

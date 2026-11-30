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
	TypeLimit  OrderType = "LIMIT"
	TypeMarket OrderType = "MARKET"
)

type TimeInForce string

const (
	TifGTC      TimeInForce = "GTC"
	TifIOC      TimeInForce = "IOC"
	TifFOK      TimeInForce = "FOK"
	TifPostOnly TimeInForce = "POST_ONLY"
)

type Order struct {
	OrderID           string
	UserID            string
	TradingPairID     string
	Side              Side
	Type              OrderType
	TimeInForce       TimeInForce
	Price             fixed.Decimal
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

func (o *Order) EffectiveTIF() TimeInForce {
	if o.TimeInForce == "" {
		return TifGTC
	}
	return o.TimeInForce
}

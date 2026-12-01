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
	TypeLimit        OrderType = "LIMIT"
	TypeMarket       OrderType = "MARKET"
	TypeStopLimit    OrderType = "STOP_LIMIT"
	TypeTrailingStop OrderType = "TRAILING_STOP"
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
	OrderID              string
	UserID               string
	TradingPairID        string
	Side                 Side
	Type                 OrderType
	TimeInForce          TimeInForce
	Price                fixed.Decimal
	StopPrice            fixed.Decimal
	TriggerDirection     TriggerDirection
	OriginalQuantity     fixed.Decimal
	RemainingQuantity    fixed.Decimal
	MaxQuoteBudget       fixed.Decimal
	QuoteBudgetMode      bool
	StepSize             fixed.Decimal
	OrderSeq             uint64
	OcoGroupID           string        `json:"ocoGroupId,omitempty"`
	LinkedOrderID        string        `json:"linkedOrderId,omitempty"`
	CallbackRate         fixed.Decimal `json:"callbackRate,omitempty"`
	ActivationPrice      fixed.Decimal `json:"activationPrice,omitempty"`
	TrailingExtremePrice fixed.Decimal `json:"trailingExtremePrice,omitempty"`
	TriggerMarketOrder   bool          `json:"triggerMarketOrder,omitempty"`
}

func (o *Order) IsMarket() bool {
	return o.Type == TypeMarket
}

func (o *Order) IsStopLimit() bool {
	return o.Type == TypeStopLimit
}

func (o *Order) IsTrailingStop() bool {
	return o.Type == TypeTrailingStop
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
	if o.Type == TypeTrailingStop {
		_, triggered := o.UpdateAndCheckTrailing(lastPrice)
		return triggered
	}
	if o.TriggerDirection == TriggerLTE {
		return lastPrice.Cmp(o.StopPrice) <= 0
	}
	return lastPrice.Cmp(o.StopPrice) >= 0
}

func (o *Order) UpdateAndCheckTrailing(lastPrice fixed.Decimal) (bool, bool) {
	if lastPrice.Cmp(fixed.Zero()) <= 0 || o.CallbackRate.Cmp(fixed.Zero()) <= 0 {
		return false, false
	}

	if o.TrailingExtremePrice.Cmp(fixed.Zero()) <= 0 {
		if o.ActivationPrice.Cmp(fixed.Zero()) > 0 {
			if o.Side == Sell && lastPrice.Cmp(o.ActivationPrice) < 0 {
				return false, false
			}
			if o.Side == Buy && lastPrice.Cmp(o.ActivationPrice) > 0 {
				return false, false
			}
		}
		o.TrailingExtremePrice = lastPrice
		o.StopPrice = o.ComputeTrailingStopPrice(lastPrice)
		return true, false
	}

	updated := false
	if o.Side == Sell {
		if lastPrice.Cmp(o.TrailingExtremePrice) > 0 {
			o.TrailingExtremePrice = lastPrice
			o.StopPrice = o.ComputeTrailingStopPrice(lastPrice)
			updated = true
		}
		if o.StopPrice.Cmp(fixed.Zero()) > 0 && lastPrice.Cmp(o.StopPrice) <= 0 {
			return updated, true
		}
		return updated, false
	}

	if lastPrice.Cmp(o.TrailingExtremePrice) < 0 {
		o.TrailingExtremePrice = lastPrice
		o.StopPrice = o.ComputeTrailingStopPrice(lastPrice)
		updated = true
	}
	if o.StopPrice.Cmp(fixed.Zero()) > 0 && lastPrice.Cmp(o.StopPrice) >= 0 {
		return updated, true
	}
	return updated, false
}

func (o *Order) ComputeTrailingStopPrice(extreme fixed.Decimal) fixed.Decimal {
	hundred := fixed.MustParse("100")
	one := fixed.MustParse("1")
	ratio := o.CallbackRate.DivFloor(hundred)
	if o.Side == Sell {
		factor := one.Sub(ratio)
		if factor.Cmp(fixed.Zero()) <= 0 {
			return fixed.Zero()
		}
		return extreme.Mul(factor)
	}
	return extreme.Mul(one.Add(ratio))
}

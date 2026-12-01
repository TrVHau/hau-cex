package message

import (
	"github.com/TrVHau/hau-cex/services/matching-engine/internal/fixed"
	"github.com/TrVHau/hau-cex/services/matching-engine/internal/orderbook"
)

type CommandType string

const (
	CommandOpenMarket    CommandType = "OpenMarket"
	CommandPlaceOrder    CommandType = "PlaceOrder"
	CommandPlaceOco      CommandType = "PlaceOco"
	CommandCancelOrder   CommandType = "CancelOrder"
	CommandAmendOrder    CommandType = "AmendOrder"
	CommandSuspendMarket CommandType = "SuspendMarket"
)

type Command interface {
	CommandType() CommandType
}

type OpenMarketCommand struct {
	TradingPairID     string        `json:"tradingPairId"`
	Market            string        `json:"market"`
	BaseAssetID       string        `json:"baseAssetId"`
	QuoteAssetID      string        `json:"quoteAssetId"`
	PricePrecision    int           `json:"pricePrecision"`
	QuantityPrecision int           `json:"quantityPrecision"`
	TickSize          fixed.Decimal `json:"tickSize"`
	StepSize          fixed.Decimal `json:"stepSize"`
	MinQuantity       fixed.Decimal `json:"minQuantity"`
	MinNotional       fixed.Decimal `json:"minNotional"`
	OpenedAt          string        `json:"openedAt"`
}

func (c *OpenMarketCommand) CommandType() CommandType {
	return CommandOpenMarket
}

type PlaceOrderCommand struct {
	TradingPairID   string         `json:"tradingPairId"`
	Market          string         `json:"market"`
	OrderID         string         `json:"orderId"`
	UserID          string         `json:"userId"`
	Side            orderbook.Side `json:"side"`
	Type            string         `json:"type"`
	TimeInForce     string         `json:"timeInForce,omitempty"`
	Price           fixed.Decimal  `json:"price"`
	StopPrice       fixed.Decimal  `json:"stopPrice,omitempty"`
	Quantity        fixed.Decimal  `json:"quantity"`
	MaxQuoteBudget  fixed.Decimal  `json:"maxQuoteBudget"`
	QuoteBudgetMode bool           `json:"quoteBudgetMode"`
	CallbackRate    fixed.Decimal  `json:"callbackRate,omitempty"`
	ActivationPrice fixed.Decimal  `json:"activationPrice,omitempty"`
	OrderSequence   uint64         `json:"orderSequence,string"`
	CreatedAt       string         `json:"createdAt"`
}

func (c *PlaceOrderCommand) CommandType() CommandType {
	return CommandPlaceOrder
}

type PlaceOcoCommand struct {
	TradingPairID      string         `json:"tradingPairId"`
	Market             string         `json:"market"`
	OcoGroupID         string         `json:"ocoGroupId"`
	UserID             string         `json:"userId"`
	Side               orderbook.Side `json:"side"`
	Quantity           fixed.Decimal  `json:"quantity"`
	LimitOrderID       string         `json:"limitOrderId"`
	LimitPrice         fixed.Decimal  `json:"limitPrice"`
	LimitTimeInForce   string         `json:"limitTimeInForce,omitempty"`
	LimitOrderSequence uint64         `json:"limitOrderSequence,string"`
	StopOrderID        string         `json:"stopOrderId"`
	StopPrice          fixed.Decimal  `json:"stopPrice"`
	StopLimitPrice     fixed.Decimal  `json:"stopLimitPrice"`
	StopOrderSequence  uint64         `json:"stopOrderSequence,string"`
	CreatedAt          string         `json:"createdAt"`
}

func (c *PlaceOcoCommand) CommandType() CommandType {
	return CommandPlaceOco
}

type CancelOrderCommand struct {
	TradingPairID string `json:"tradingPairId"`
	Market        string `json:"market"`
	OrderID       string `json:"orderId"`
	UserID        string `json:"userId"`
	RequestedBy   string `json:"requestedBy"`
	RequestedAt   string `json:"requestedAt"`
}

func (c *CancelOrderCommand) CommandType() CommandType {
	return CommandCancelOrder
}

type AmendOrderCommand struct {
	TradingPairID  string        `json:"tradingPairId"`
	Market         string        `json:"market"`
	OrderID        string        `json:"orderId"`
	UserID         string        `json:"userId"`
	Price          fixed.Decimal `json:"price,omitempty"`
	Quantity       fixed.Decimal `json:"quantity,omitempty"`
	OrderSequence  uint64        `json:"orderSequence,string"`
	PreLockedDelta string        `json:"preLockedDelta,omitempty"`
	AmendedAt      string        `json:"amendedAt"`
}

func (c *AmendOrderCommand) CommandType() CommandType {
	return CommandAmendOrder
}

type SuspendMarketCommand struct {
	TradingPairID string `json:"tradingPairId"`
	Market        string `json:"market"`
	Reason        string `json:"reason"`
	SuspendedAt   string `json:"suspendedAt"`
}

func (c *SuspendMarketCommand) CommandType() CommandType {
	return CommandSuspendMarket
}

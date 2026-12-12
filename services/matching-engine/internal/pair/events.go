package pair

import (
	"encoding/json"
	"strconv"
	"time"

	"github.com/TrVHau/hau-cex/services/matching-engine/internal/fixed"
	"github.com/TrVHau/hau-cex/services/matching-engine/internal/matching"
	"github.com/TrVHau/hau-cex/services/matching-engine/internal/message"
	"github.com/TrVHau/hau-cex/services/matching-engine/internal/orderbook"
	"github.com/google/uuid"
)

// ─── Payload structs ────────────────────────────────────────────────────────

type MarketOpenedPayload struct {
	TradingPairID string    `json:"tradingPairId"`
	Market        string    `json:"market"`
	OpenedAt      time.Time `json:"openedAt"`
}

type OrderOpenedPayload struct {
	TradingPairID     string    `json:"tradingPairId"`
	Market            string    `json:"market"`
	OrderID           string    `json:"orderId"`
	RemainingQuantity string    `json:"remainingQuantity"`
	OpenedAt          time.Time `json:"openedAt"`
}

type OrderTriggerPendingPayload struct {
	TradingPairID        string    `json:"tradingPairId"`
	Market               string    `json:"market"`
	OrderID              string    `json:"orderId"`
	StopPrice            string    `json:"stopPrice"`
	TriggerDirection     string    `json:"triggerDirection"`
	OcoGroupID           string    `json:"ocoGroupId,omitempty"`
	TrailingExtremePrice string    `json:"trailingExtremePrice,omitempty"`
	CreatedAt            time.Time `json:"createdAt"`
}

type OrderTriggeredPayload struct {
	TradingPairID        string    `json:"tradingPairId"`
	Market               string    `json:"market"`
	OrderID              string    `json:"orderId"`
	TriggerPrice         string    `json:"triggerPrice"`
	OcoGroupID           string    `json:"ocoGroupId,omitempty"`
	SynchronizedQuantity string    `json:"synchronizedQuantity,omitempty"`
	TrailingExtremePrice string    `json:"trailingExtremePrice,omitempty"`
	TriggeredAt          time.Time `json:"triggeredAt"`
}

type OrderAmendedPayload struct {
	TradingPairID        string    `json:"tradingPairId"`
	Market               string    `json:"market"`
	OrderID              string    `json:"orderId"`
	NewPrice             string    `json:"newPrice"`
	NewQuantity          string    `json:"newQuantity"`
	NewRemainingQuantity string    `json:"newRemainingQuantity"`
	OldPrice             string    `json:"oldPrice"`
	OldQuantity          string    `json:"oldQuantity"`
	PreLockedDelta       string    `json:"preLockedDelta,omitempty"`
	AmendedAt            time.Time `json:"amendedAt"`
}

type AmendOrderRejectedPayload struct {
	TradingPairID  string    `json:"tradingPairId"`
	Market         string    `json:"market"`
	OrderID        string    `json:"orderId"`
	ReasonCode     string    `json:"reasonCode"`
	Reason         string    `json:"reason"`
	PreLockedDelta string    `json:"preLockedDelta,omitempty"`
	RejectedAt     time.Time `json:"rejectedAt"`
}

type TradeCreatedPayload struct {
	TradeID                    string    `json:"tradeId"`
	EngineMatchID              string    `json:"engineMatchId"`
	TradingPairID              string    `json:"tradingPairId"`
	Market                     string    `json:"market"`
	TradeSequence              string    `json:"tradeSequence"`
	MatchIndex                 int       `json:"matchIndex"`
	BuyOrderID                 string    `json:"buyOrderId"`
	SellOrderID                string    `json:"sellOrderId"`
	MakerOrderID               string    `json:"makerOrderId"`
	TakerOrderID               string    `json:"takerOrderId"`
	TakerSide                  string    `json:"takerSide"`
	ExecutionPrice             string    `json:"executionPrice"`
	ExecutedQuantity           string    `json:"executedQuantity"`
	BuyOrderRemainingQuantity  string    `json:"buyOrderRemainingQuantity"`
	SellOrderRemainingQuantity string    `json:"sellOrderRemainingQuantity"`
	MatchedAt                  time.Time `json:"matchedAt"`
}

type OrderCancelledPayload struct {
	TradingPairID     string    `json:"tradingPairId"`
	Market            string    `json:"market"`
	OrderID           string    `json:"orderId"`
	CancelledQuantity string    `json:"cancelledQuantity"`
	ReasonCode        string    `json:"reasonCode,omitempty"`
	CancelledAt       time.Time `json:"cancelledAt"`
}

type EngineFailedPayload struct {
	TradingPairID  string    `json:"tradingPairId"`
	Market         string    `json:"market"`
	FailureCode    string    `json:"failureCode"`
	FailureMessage string    `json:"failureMessage"`
	FailedAt       time.Time `json:"failedAt"`
}

type OrderBookChangedPayload struct {
	TradingPairID string      `json:"tradingPairId"`
	Market        string      `json:"market"`
	BookSequence  string      `json:"bookSequence"`
	Bids          [][3]string `json:"bids"` // [price, totalQuantity, orderCount]
	Asks          [][3]string `json:"asks"`
	ChangedAt     time.Time   `json:"changedAt"`
}

type OrderRejectedPayload struct {
	TradingPairID string    `json:"tradingPairId"`
	Market        string    `json:"market"`
	OrderID       string    `json:"orderId"`
	ReasonCode    string    `json:"reasonCode"`
	Reason        string    `json:"reason"`
	RejectedAt    time.Time `json:"rejectedAt"`
}

type CancelOrderRejectedPayload struct {
	TradingPairID string    `json:"tradingPairId"`
	Market        string    `json:"market"`
	OrderID       string    `json:"orderId"`
	ReasonCode    string    `json:"reasonCode"`
	Reason        string    `json:"reason"`
	RejectedAt    time.Time `json:"rejectedAt"`
}

type MarketSuspendedPayload struct {
	TradingPairID string    `json:"tradingPairId"`
	Market        string    `json:"market"`
	Reason        string    `json:"reason"`
	SuspendedAt   time.Time `json:"suspendedAt"`
}

// ─── Builder functions ───────────────────────────────────────────────────────

func buildMarketOpened(e *PairEngine, cmdSeq uint64) message.EventEnvelope {
	return envelope(e, "MarketOpened", cmdSeq, MarketOpenedPayload{
		TradingPairID: e.PairID,
		Market:        e.Market,
		OpenedAt:      time.Now().UTC(),
	})
}

func buildEngineFailed(e *PairEngine, cmdSeq uint64, failureCode string, failureMessage string) message.EventEnvelope {
	return envelope(e, "EngineFailed", cmdSeq, EngineFailedPayload{
		TradingPairID:  e.PairID,
		Market:         e.Market,
		FailureCode:    failureCode,
		FailureMessage: failureMessage,
		FailedAt:       time.Now().UTC(),
	})
}

func buildOrderRejectedByID(e *PairEngine, orderID string, cmdSeq uint64, reasonCode string) message.EventEnvelope {
	return envelope(e, "OrderRejected", cmdSeq, OrderRejectedPayload{
		TradingPairID: e.PairID,
		Market:        e.Market,
		OrderID:       orderID,
		ReasonCode:    reasonCode,
		Reason:        reasonCode,
		RejectedAt:    time.Now().UTC(),
	})
}

func buildOrderRejected(e *PairEngine, cmd message.PlaceOrderCommand, cmdSeq uint64, reasonCode string) message.EventEnvelope {
	return buildOrderRejectedByID(e, cmd.OrderID, cmdSeq, reasonCode)
}

func optionalPositiveString(d fixed.Decimal) string {
	if d.Cmp(fixed.Zero()) > 0 {
		return d.String()
	}
	return ""
}

func buildOrderTriggerPending(e *PairEngine, ord *orderbook.Order, cmdSeq uint64) message.EventEnvelope {
	return envelope(e, "OrderTriggerPending", cmdSeq, OrderTriggerPendingPayload{
		TradingPairID:        e.PairID,
		Market:               e.Market,
		OrderID:              ord.OrderID,
		StopPrice:            ord.StopPrice.String(),
		TriggerDirection:     string(ord.TriggerDirection),
		OcoGroupID:           ord.OcoGroupID,
		TrailingExtremePrice: optionalPositiveString(ord.TrailingExtremePrice),
		CreatedAt:            time.Now().UTC(),
	})
}

func buildOrderTriggered(e *PairEngine, ord *orderbook.Order, triggerPrice fixed.Decimal, cmdSeq uint64) message.EventEnvelope {
	return envelope(e, "OrderTriggered", cmdSeq, OrderTriggeredPayload{
		TradingPairID:        e.PairID,
		Market:               e.Market,
		OrderID:              ord.OrderID,
		TriggerPrice:         triggerPrice.String(),
		OcoGroupID:           ord.OcoGroupID,
		SynchronizedQuantity: ord.RemainingQuantity.String(),
		TrailingExtremePrice: optionalPositiveString(ord.TrailingExtremePrice),
		TriggeredAt:          time.Now().UTC(),
	})
}

func buildOrderAmended(
	e *PairEngine,
	ord *orderbook.Order,
	oldPrice fixed.Decimal,
	oldQty fixed.Decimal,
	preLockedDelta string,
	cmdSeq uint64,
) message.EventEnvelope {
	return envelope(e, "OrderAmended", cmdSeq, OrderAmendedPayload{
		TradingPairID:        e.PairID,
		Market:               e.Market,
		OrderID:              ord.OrderID,
		NewPrice:             ord.Price.String(),
		NewQuantity:          ord.OriginalQuantity.String(),
		NewRemainingQuantity: ord.RemainingQuantity.String(),
		OldPrice:             oldPrice.String(),
		OldQuantity:          oldQty.String(),
		PreLockedDelta:       preLockedDelta,
		AmendedAt:            time.Now().UTC(),
	})
}

func buildAmendOrderRejected(e *PairEngine, cmd message.AmendOrderCommand, cmdSeq uint64, reasonCode string) message.EventEnvelope {
	return envelope(e, "AmendOrderRejected", cmdSeq, AmendOrderRejectedPayload{
		TradingPairID:  e.PairID,
		Market:         e.Market,
		OrderID:        cmd.OrderID,
		ReasonCode:     reasonCode,
		Reason:         reasonCode,
		PreLockedDelta: cmd.PreLockedDelta,
		RejectedAt:     time.Now().UTC(),
	})
}

func buildTradeCreated(
	e *PairEngine,
	takerOrderID string,
	takerSide orderbook.Side,
	trade matching.TradeResult,
	engineMatchID string,
	cmdSeq uint64,
) message.EventEnvelope {
	makerOrderID := trade.RestingOrderId
	var buyOrderID, sellOrderID string
	var buyRemaining, sellRemaining fixed.Decimal

	if takerSide == orderbook.Buy {
		buyOrderID = takerOrderID
		sellOrderID = trade.RestingOrderId
		buyRemaining = trade.IncomingRemainingQuantity
		sellRemaining = trade.RestingRemainingQuantity
	} else {
		buyOrderID = trade.RestingOrderId
		sellOrderID = takerOrderID
		buyRemaining = trade.RestingRemainingQuantity
		sellRemaining = trade.IncomingRemainingQuantity
	}

	return envelope(e, "TradeCreated", cmdSeq, TradeCreatedPayload{
		TradeID:                    uuid.NewSHA1(uuid.NameSpaceOID, []byte("hau-cex-trade:"+engineMatchID)).String(),
		EngineMatchID:              engineMatchID,
		TradingPairID:              e.PairID,
		Market:                     e.Market,
		TradeSequence:              strconv.FormatUint(e.LastTradeSequence, 10),
		MatchIndex:                 trade.MatchIndex,
		BuyOrderID:                 buyOrderID,
		SellOrderID:                sellOrderID,
		MakerOrderID:               makerOrderID,
		TakerOrderID:               takerOrderID,
		TakerSide:                  string(takerSide),
		ExecutionPrice:             trade.ExecutionPrice.String(),
		ExecutedQuantity:           trade.ExecutedQuantity.String(),
		BuyOrderRemainingQuantity:  buyRemaining.String(),
		SellOrderRemainingQuantity: sellRemaining.String(),
		MatchedAt:                  time.Now().UTC(),
	})
}

func buildOrderOpened(e *PairEngine, orderID string, cmdSeq uint64, remainingQuantity fixed.Decimal) message.EventEnvelope {
	return envelope(e, "OrderOpened", cmdSeq, OrderOpenedPayload{
		TradingPairID:     e.PairID,
		Market:            e.Market,
		OrderID:           orderID,
		RemainingQuantity: remainingQuantity.String(),
		OpenedAt:          time.Now().UTC(),
	})
}

func BuildOrderBookChanged(e *PairEngine, cmdSeq uint64) message.EventEnvelope {
	return buildOrderBookChanged(e, cmdSeq)
}

func buildOrderBookChanged(e *PairEngine, cmdSeq uint64) message.EventEnvelope {
	return envelope(e, "OrderBookChanged", cmdSeq, OrderBookChangedPayload{
		TradingPairID: e.PairID,
		Market:        e.Market,
		BookSequence:  strconv.FormatUint(e.LastBookSequence, 10),
		Bids:          bookLevels(e.Book.Bids, true),
		Asks:          bookLevels(e.Book.Asks, false),
		ChangedAt:     time.Now().UTC(),
	})
}

func buildCancelOrderRejected(e *PairEngine, cmd message.CancelOrderCommand, cmdSeq uint64, reasonCode string) message.EventEnvelope {
	return envelope(e, "CancelOrderRejected", cmdSeq, CancelOrderRejectedPayload{
		TradingPairID: e.PairID,
		Market:        e.Market,
		OrderID:       cmd.OrderID,
		ReasonCode:    reasonCode,
		Reason:        reasonCode,
		RejectedAt:    time.Now().UTC(),
	})
}

func buildOrderCancelled(e *PairEngine, cmd message.CancelOrderCommand, cmdSeq uint64, remainingQuantity fixed.Decimal) message.EventEnvelope {
	return buildOrderCancelledByID(e, cmd.OrderID, cmdSeq, remainingQuantity, "USER_CANCEL")
}

func buildOrderCancelledByID(
	e *PairEngine,
	orderID string,
	cmdSeq uint64,
	cancelledQuantity fixed.Decimal,
	reasonCode string,
) message.EventEnvelope {
	return envelope(e, "OrderCancelled", cmdSeq, OrderCancelledPayload{
		TradingPairID:     e.PairID,
		Market:            e.Market,
		OrderID:           orderID,
		CancelledQuantity: cancelledQuantity.String(),
		ReasonCode:        reasonCode,
		CancelledAt:       time.Now().UTC(),
	})
}

func buildMarketSuspended(e *PairEngine, cmdSeq uint64, reason string) message.EventEnvelope {
	return envelope(e, "MarketSuspended", cmdSeq, MarketSuspendedPayload{
		TradingPairID: e.PairID,
		Market:        e.Market,
		Reason:        reason,
		SuspendedAt:   time.Now().UTC(),
	})
}

// ─── Helpers ────────────────────────────────────────────────────────────────

func envelope(e *PairEngine, messageType string, cmdSeq uint64, payload any) message.EventEnvelope {
	return message.EventEnvelope{
		MessageID:       uuid.NewString(),
		MessageType:     messageType,
		Version:         1,
		CorrelationID:   uuid.NewString(),
		OccurredAt:      time.Now().UTC(),
		PartitionKey:    e.PairID,
		CommandSequence: strconv.FormatUint(cmdSeq, 10),
		Payload:         payload,
	}
}

// bookLevels converts a SideBook into the [][3]string wire format.
// Bids are sorted descending (best bid first), asks ascending (best ask first).
func bookLevels(book orderbook.SideBook, descending bool) [][3]string {
	rawLevels := book.SortedLevels(descending)

	levels := make([][3]string, len(rawLevels))
	for i, level := range rawLevels {
		levels[i] = [3]string{
			level.Price.String(),
			level.TotalQuantity.String(),
			strconv.Itoa(level.Count()),
		}
	}
	return levels
}

// BuildSequenceGapRejectionEvents creates compensating rejection events for order/amend/cancel
// commands aborted due to COMMAND_SEQUENCE_GAP so database locks are released cleanly.
func BuildSequenceGapRejectionEvents(
	e *PairEngine,
	msgType string,
	payloadJSON []byte,
	cmdSeq uint64,
) ([]message.EventEnvelope, error) {
	if e == nil {
		return nil, nil
	}
	switch msgType {
	case "PlaceOrder":
		var cmd message.PlaceOrderCommand
		if err := json.Unmarshal(payloadJSON, &cmd); err != nil {
			return nil, err
		}
		if cmd.OrderID == "" {
			return nil, nil
		}
		return []message.EventEnvelope{buildOrderRejectedByID(e, cmd.OrderID, cmdSeq, "COMMAND_SEQUENCE_GAP")}, nil
	case "PlaceOco":
		var cmd message.PlaceOcoCommand
		if err := json.Unmarshal(payloadJSON, &cmd); err != nil {
			return nil, err
		}
		events := make([]message.EventEnvelope, 0, 2)
		if cmd.LimitOrderID != "" {
			events = append(events, buildOrderRejectedByID(e, cmd.LimitOrderID, cmdSeq, "COMMAND_SEQUENCE_GAP"))
		}
		if cmd.StopOrderID != "" {
			events = append(events, buildOrderRejectedByID(e, cmd.StopOrderID, cmdSeq, "COMMAND_SEQUENCE_GAP"))
		}
		return events, nil
	case "AmendOrder":
		var cmd message.AmendOrderCommand
		if err := json.Unmarshal(payloadJSON, &cmd); err != nil {
			return nil, err
		}
		if cmd.OrderID == "" {
			return nil, nil
		}
		return []message.EventEnvelope{buildAmendOrderRejected(e, cmd, cmdSeq, "COMMAND_SEQUENCE_GAP")}, nil
	case "CancelOrder":
		var cmd message.CancelOrderCommand
		if err := json.Unmarshal(payloadJSON, &cmd); err != nil {
			return nil, err
		}
		if cmd.OrderID == "" {
			return nil, nil
		}
		return []message.EventEnvelope{buildCancelOrderRejected(e, cmd, cmdSeq, "COMMAND_SEQUENCE_GAP")}, nil
	default:
		return nil, nil
	}
}

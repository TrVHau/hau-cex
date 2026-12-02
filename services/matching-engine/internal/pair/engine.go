package pair

import (
	"errors"
	"fmt"
	"strings"

	"github.com/TrVHau/hau-cex/services/matching-engine/internal/fixed"
	"github.com/TrVHau/hau-cex/services/matching-engine/internal/matching"
	"github.com/TrVHau/hau-cex/services/matching-engine/internal/message"
	"github.com/TrVHau/hau-cex/services/matching-engine/internal/orderbook"
)

type EngineState string

const (
	StateRecovering EngineState = "RECOVERING"
	StateReady      EngineState = "READY"
	StateSuspended  EngineState = "SUSPENDED"
	StateFailed     EngineState = "FAILED"
)

var (
	ErrDuplicateCommand = errors.New("duplicate command sequence")
	ErrSequenceGap      = errors.New("command sequence gap")
)

type PairEngine struct {
	PairID              string
	Market              string
	State               EngineState
	Book                *orderbook.OrderBook
	StepSize            fixed.Decimal
	LastTradePrice      fixed.Decimal
	StopOrders          []*orderbook.Order
	LastProcessedCmdSeq uint64
	LastTradeSequence   uint64
	LastBookSequence    uint64
	InFlight            *InFlightBatch
}

type InFlightBatch struct {
	CommandSequence uint64
	Events          []message.EventEnvelope
}

func (e *PairEngine) HandleOpenMarket(cmd message.OpenMarketCommand, cmdSeq uint64) []message.EventEnvelope {
	if e.LastProcessedCmdSeq > 0 {
		if err := e.validateSeq(cmdSeq); errors.Is(err, ErrDuplicateCommand) {
			return nil
		} else if errors.Is(err, ErrSequenceGap) {
			e.State = StateFailed
			return []message.EventEnvelope{buildEngineFailed(e, cmdSeq, "COMMAND_SEQUENCE_GAP", "Expected command sequence gap")}
		}
	}

	if e.Book == nil {
		e.Book = orderbook.NewOrderBook()
	}
	e.Market = cmd.Market
	e.StepSize = cmd.StepSize
	e.State = StateReady
	e.LastProcessedCmdSeq = cmdSeq

	events := []message.EventEnvelope{buildMarketOpened(e, cmdSeq)}
	e.storeInFlight(cmdSeq, events)
	return events
}

func (e *PairEngine) HandlePlaceOrder(cmd message.PlaceOrderCommand, cmdSeq uint64) []message.EventEnvelope {
	if err := e.validateSeq(cmdSeq); errors.Is(err, ErrDuplicateCommand) {
		return nil
	} else if errors.Is(err, ErrSequenceGap) {
		e.State = StateFailed
		return []message.EventEnvelope{buildEngineFailed(e, cmdSeq, "COMMAND_SEQUENCE_GAP", fmt.Sprintf("Expected %d got %d", e.LastProcessedCmdSeq+1, cmdSeq))}
	}

	if e.State != StateReady {
		events := []message.EventEnvelope{buildOrderRejected(e, cmd, cmdSeq, "MARKET_NOT_READY")}
		e.LastProcessedCmdSeq = cmdSeq
		e.storeInFlight(cmdSeq, events)
		return events
	}

	orderType := normalizeOrderType(cmd.Type)
	tif := normalizeTIF(cmd.TimeInForce)

	incoming := &orderbook.Order{
		OrderID:           cmd.OrderID,
		UserID:            cmd.UserID,
		TradingPairID:     cmd.TradingPairID,
		Side:              cmd.Side,
		Type:              orderType,
		TimeInForce:       tif,
		Price:             cmd.Price,
		StopPrice:         cmd.StopPrice,
		OriginalQuantity:  cmd.Quantity,
		RemainingQuantity: cmd.Quantity,
		MaxQuoteBudget:    cmd.MaxQuoteBudget,
		QuoteBudgetMode:   cmd.QuoteBudgetMode,
		StepSize:          e.StepSize,
		OrderSeq:          cmd.OrderSequence,
	}

	if orderType == orderbook.TypeTrailingStop {
		maxRate := fixed.MustParse("20")
		if cmd.CallbackRate.Cmp(fixed.Zero()) <= 0 || cmd.CallbackRate.Cmp(maxRate) > 0 {
			events := []message.EventEnvelope{buildOrderRejected(e, cmd, cmdSeq, "INVALID_CALLBACK_RATE")}
			e.LastProcessedCmdSeq = cmdSeq
			e.storeInFlight(cmdSeq, events)
			return events
		}
		incoming.CallbackRate = cmd.CallbackRate
		incoming.ActivationPrice = cmd.ActivationPrice
		incoming.TriggerMarketOrder = cmd.Price.Cmp(fixed.Zero()) <= 0
		if cmd.ActivationPrice.Cmp(fixed.Zero()) <= 0 && e.LastTradePrice.Cmp(fixed.Zero()) > 0 {
			incoming.TrailingExtremePrice = e.LastTradePrice
			incoming.StopPrice = incoming.ComputeTrailingStopPrice(e.LastTradePrice)
		}
		e.StopOrders = append(e.StopOrders, incoming)
		events := []message.EventEnvelope{buildOrderTriggerPending(e, incoming, cmdSeq)}
		e.LastProcessedCmdSeq = cmdSeq
		e.storeInFlight(cmdSeq, events)
		return events
	}

	if orderType == orderbook.TypeStopLimit {
		if cmd.StopPrice.Cmp(fixed.Zero()) <= 0 {
			events := []message.EventEnvelope{buildOrderRejected(e, cmd, cmdSeq, "INVALID_STOP_PRICE")}
			e.LastProcessedCmdSeq = cmdSeq
			e.storeInFlight(cmdSeq, events)
			return events
		}
		incoming.TriggerDirection = e.resolveTriggerDirection(incoming.Side, incoming.StopPrice)
		e.StopOrders = append(e.StopOrders, incoming)
		events := []message.EventEnvelope{buildOrderTriggerPending(e, incoming, cmdSeq)}
		e.LastProcessedCmdSeq = cmdSeq
		e.storeInFlight(cmdSeq, events)
		return events
	}

	events, rejected := e.matchAndCascade(incoming, cmdSeq, true, false, nil)
	if rejected {
		e.LastProcessedCmdSeq = cmdSeq
		e.storeInFlight(cmdSeq, events)
		return events
	}

	e.LastProcessedCmdSeq = cmdSeq
	e.storeInFlight(cmdSeq, events)
	return events
}

func (e *PairEngine) HandlePlaceOco(cmd message.PlaceOcoCommand, cmdSeq uint64) []message.EventEnvelope {
	if err := e.validateSeq(cmdSeq); errors.Is(err, ErrDuplicateCommand) {
		return nil
	} else if errors.Is(err, ErrSequenceGap) {
		e.State = StateFailed
		return []message.EventEnvelope{buildEngineFailed(e, cmdSeq, "COMMAND_SEQUENCE_GAP", fmt.Sprintf("Expected %d got %d", e.LastProcessedCmdSeq+1, cmdSeq))}
	}

	if e.State != StateReady {
		events := []message.EventEnvelope{
			buildOrderRejectedByID(e, cmd.LimitOrderID, cmdSeq, "MARKET_NOT_READY"),
			buildOrderRejectedByID(e, cmd.StopOrderID, cmdSeq, "MARKET_NOT_READY"),
		}
		e.LastProcessedCmdSeq = cmdSeq
		e.storeInFlight(cmdSeq, events)
		return events
	}

	limitTIF := normalizeTIF(cmd.LimitTimeInForce)
	limitIncoming := &orderbook.Order{
		OrderID:           cmd.LimitOrderID,
		UserID:            cmd.UserID,
		TradingPairID:     cmd.TradingPairID,
		Side:              cmd.Side,
		Type:              orderbook.TypeLimit,
		TimeInForce:       limitTIF,
		Price:             cmd.LimitPrice,
		OriginalQuantity:  cmd.Quantity,
		RemainingQuantity: cmd.Quantity,
		StepSize:          e.StepSize,
		OrderSeq:          cmd.LimitOrderSequence,
		OcoGroupID:        cmd.OcoGroupID,
		LinkedOrderID:     cmd.StopOrderID,
	}

	stopIncoming := &orderbook.Order{
		OrderID:           cmd.StopOrderID,
		UserID:            cmd.UserID,
		TradingPairID:     cmd.TradingPairID,
		Side:              cmd.Side,
		Type:              orderbook.TypeStopLimit,
		TimeInForce:       orderbook.TifGTC,
		Price:             cmd.StopLimitPrice,
		StopPrice:         cmd.StopPrice,
		OriginalQuantity:  cmd.Quantity,
		RemainingQuantity: cmd.Quantity,
		StepSize:          e.StepSize,
		OrderSeq:          cmd.StopOrderSequence,
		OcoGroupID:        cmd.OcoGroupID,
		LinkedOrderID:     cmd.LimitOrderID,
	}

	if limitTIF == orderbook.TifPostOnly && matching.WouldCrossOpposite(e.Book, limitIncoming) {
		events := []message.EventEnvelope{
			buildOrderRejectedByID(e, cmd.LimitOrderID, cmdSeq, "POST_ONLY_WOULD_TAKE"),
			buildOrderRejectedByID(e, cmd.StopOrderID, cmdSeq, "POST_ONLY_WOULD_TAKE"),
		}
		e.LastProcessedCmdSeq = cmdSeq
		e.storeInFlight(cmdSeq, events)
		return events
	}

	result := matching.Match(e.Book, limitIncoming)
	if result.RejectCode != "" {
		events := []message.EventEnvelope{
			buildOrderRejectedByID(e, cmd.LimitOrderID, cmdSeq, result.RejectCode),
			buildOrderRejectedByID(e, cmd.StopOrderID, cmdSeq, result.RejectCode),
		}
		e.LastProcessedCmdSeq = cmdSeq
		e.storeInFlight(cmdSeq, events)
		return events
	}

	events := make([]message.EventEnvelope, 0, 10)
	// If limit leg partially filled immediately and rests, register paired stop leg first so
	// TradeSettlement sees stopOrder in TRIGGER_PENDING when settling the initial partial fill.
	restedOco := limitIncoming.RemainingQuantity.Cmp(fixed.Zero()) > 0 && result.IncomingRested
	if restedOco {
		stopIncoming.RemainingQuantity = limitIncoming.RemainingQuantity
		stopIncoming.TriggerDirection = e.resolveTriggerDirection(cmd.Side, cmd.StopPrice)
		e.StopOrders = append(e.StopOrders, stopIncoming)
		events = append(events, buildOrderTriggerPending(e, stopIncoming, cmdSeq))
	}

	matchIdx := 0
	traded := e.appendMatchEvents(&events, limitIncoming, result, cmdSeq, true, &matchIdx)
	bookChanged := traded || result.IncomingRested || len(result.CancelledOrders) > 0

	if !restedOco {
		events = append(events, buildOrderCancelledByID(
			e,
			stopIncoming.OrderID,
			cmdSeq,
			stopIncoming.RemainingQuantity,
			"OCO_PAIRED_FILLED",
		))
	}

	if traded {
		e.cascadeTriggeredStops(&events, &bookChanged, cmdSeq, &matchIdx)
	}

	if bookChanged {
		e.LastBookSequence++
		events = append(events, buildOrderBookChanged(e, cmdSeq))
	}

	e.LastProcessedCmdSeq = cmdSeq
	e.storeInFlight(cmdSeq, events)
	return events
}

func (e *PairEngine) HandleAmendOrder(cmd message.AmendOrderCommand, cmdSeq uint64) []message.EventEnvelope {
	if err := e.validateSeq(cmdSeq); errors.Is(err, ErrDuplicateCommand) {
		return nil
	} else if errors.Is(err, ErrSequenceGap) {
		e.State = StateFailed
		return []message.EventEnvelope{buildEngineFailed(e, cmdSeq, "COMMAND_SEQUENCE_GAP", fmt.Sprintf("Expected %d got %d", e.LastProcessedCmdSeq+1, cmdSeq))}
	}

	if e.State != StateReady {
		events := []message.EventEnvelope{buildAmendOrderRejected(e, cmd, cmdSeq, "MARKET_NOT_READY")}
		e.LastProcessedCmdSeq = cmdSeq
		e.storeInFlight(cmdSeq, events)
		return events
	}

	existing, ok := e.Book.ActiveOrders[cmd.OrderID]
	if !ok {
		events := []message.EventEnvelope{buildAmendOrderRejected(e, cmd, cmdSeq, "ORDER_NOT_FOUND")}
		e.LastProcessedCmdSeq = cmdSeq
		e.storeInFlight(cmdSeq, events)
		return events
	}
	if cmd.UserID != "" && existing.UserID != cmd.UserID {
		events := []message.EventEnvelope{buildAmendOrderRejected(e, cmd, cmdSeq, "UNAUTHORIZED")}
		e.LastProcessedCmdSeq = cmdSeq
		e.storeInFlight(cmdSeq, events)
		return events
	}
	if existing.OcoGroupID != "" {
		events := []message.EventEnvelope{buildAmendOrderRejected(e, cmd, cmdSeq, "OCO_AMEND_NOT_SUPPORTED")}
		e.LastProcessedCmdSeq = cmdSeq
		e.storeInFlight(cmdSeq, events)
		return events
	}

	newPrice := existing.Price
	if cmd.Price.Cmp(fixed.Zero()) > 0 {
		newPrice = cmd.Price
	}
	newTotalQty := existing.OriginalQuantity
	if cmd.Quantity.Cmp(fixed.Zero()) > 0 {
		newTotalQty = cmd.Quantity
	}

	filledQty := existing.OriginalQuantity.Sub(existing.RemainingQuantity)
	if newTotalQty.Cmp(filledQty) <= 0 {
		events := []message.EventEnvelope{buildAmendOrderRejected(e, cmd, cmdSeq, "AMEND_QTY_BELOW_FILLED")}
		e.LastProcessedCmdSeq = cmdSeq
		e.storeInFlight(cmdSeq, events)
		return events
	}

	newRemaining := newTotalQty.Sub(filledQty)
	oldPrice := existing.Price
	oldQty := existing.OriginalQuantity
	priceUnchanged := newPrice.Cmp(oldPrice) == 0

	// Pure quantity reduction at the same price preserves FIFO time priority.
	if priceUnchanged && newRemaining.Cmp(existing.RemainingQuantity) <= 0 {
		if newRemaining.Cmp(existing.RemainingQuantity) < 0 {
			e.Book.ReduceOrderQuantity(existing.OrderID, newTotalQty, newRemaining)
			e.LastBookSequence++
			events := []message.EventEnvelope{
				buildOrderAmended(e, existing, oldPrice, oldQty, cmd.PreLockedDelta, cmdSeq),
				buildOrderBookChanged(e, cmdSeq),
			}
			e.LastProcessedCmdSeq = cmdSeq
			e.storeInFlight(cmdSeq, events)
			return events
		}
		events := []message.EventEnvelope{
			buildOrderAmended(e, existing, oldPrice, oldQty, cmd.PreLockedDelta, cmdSeq),
		}
		e.LastProcessedCmdSeq = cmdSeq
		e.storeInFlight(cmdSeq, events)
		return events
	}

	// Guard POST_ONLY against crossing BEFORE removing the resting order.
	if !priceUnchanged && existing.EffectiveTIF() == orderbook.TifPostOnly {
		probe := &orderbook.Order{Side: existing.Side, Price: newPrice}
		if matching.WouldCrossOpposite(e.Book, probe) {
			events := []message.EventEnvelope{buildAmendOrderRejected(e, cmd, cmdSeq, "POST_ONLY_WOULD_TAKE")}
			e.LastProcessedCmdSeq = cmdSeq
			e.storeInFlight(cmdSeq, events)
			return events
		}
	}

	e.Book.RemoveOrder(existing.OrderID)
	existing.Price = newPrice
	existing.OriginalQuantity = newTotalQty
	existing.RemainingQuantity = newRemaining
	if cmd.OrderSequence > 0 {
		existing.OrderSeq = cmd.OrderSequence
	}

	prefix := []message.EventEnvelope{
		buildOrderAmended(e, existing, oldPrice, oldQty, cmd.PreLockedDelta, cmdSeq),
	}
	events, _ := e.matchAndCascade(existing, cmdSeq, false, true, prefix)
	e.LastProcessedCmdSeq = cmdSeq
	e.storeInFlight(cmdSeq, events)
	return events
}

func (e *PairEngine) HandleCancelOrder(cmd message.CancelOrderCommand, cmdSeq uint64) []message.EventEnvelope {
	if err := e.validateSeq(cmdSeq); errors.Is(err, ErrDuplicateCommand) {
		return nil
	} else if errors.Is(err, ErrSequenceGap) {
		e.State = StateFailed
		return []message.EventEnvelope{buildEngineFailed(e, cmdSeq, "COMMAND_SEQUENCE_GAP", fmt.Sprintf("Expected %d got %d", e.LastProcessedCmdSeq+1, cmdSeq))}
	}

	if e.State != StateReady && e.State != StateSuspended {
		events := []message.EventEnvelope{buildCancelOrderRejected(e, cmd, cmdSeq, "MARKET_NOT_READY")}
		e.LastProcessedCmdSeq = cmdSeq
		e.storeInFlight(cmdSeq, events)
		return events
	}

	if order, ok := e.Book.ActiveOrders[cmd.OrderID]; ok {
		cancelledQty := order.RemainingQuantity
		e.Book.RemoveOrder(cmd.OrderID)
		e.LastBookSequence++
		e.LastProcessedCmdSeq = cmdSeq

		events := []message.EventEnvelope{
			buildOrderCancelled(e, cmd, cmdSeq, cancelledQty),
		}
		if order.LinkedOrderID != "" {
			if linkedStop := e.removeStopOrder(order.LinkedOrderID); linkedStop != nil {
				events = append(events, buildOrderCancelledByID(
					e,
					linkedStop.OrderID,
					cmdSeq,
					linkedStop.RemainingQuantity,
					"OCO_CANCELLED",
				))
			}
		}
		events = append(events, buildOrderBookChanged(e, cmdSeq))
		e.storeInFlight(cmdSeq, events)
		return events
	}

	if stopOrd := e.removeStopOrder(cmd.OrderID); stopOrd != nil {
		e.LastProcessedCmdSeq = cmdSeq
		events := make([]message.EventEnvelope, 0, 3)
		bookChanged := false

		// Cancel paired limit leg first so shared pool lock unlocks in DB before closing stop leg.
		if stopOrd.LinkedOrderID != "" {
			if linkedLimit, ok := e.Book.ActiveOrders[stopOrd.LinkedOrderID]; ok {
				linkedRem := linkedLimit.RemainingQuantity
				e.Book.RemoveOrder(linkedLimit.OrderID)
				e.LastBookSequence++
				bookChanged = true
				events = append(events, buildOrderCancelledByID(
					e,
					linkedLimit.OrderID,
					cmdSeq,
					linkedRem,
					"OCO_CANCELLED",
				))
			}
		}

		events = append(events, buildOrderCancelled(e, cmd, cmdSeq, stopOrd.RemainingQuantity))
		if bookChanged {
			events = append(events, buildOrderBookChanged(e, cmdSeq))
		}
		e.storeInFlight(cmdSeq, events)
		return events
	}

	events := []message.EventEnvelope{buildCancelOrderRejected(e, cmd, cmdSeq, "ORDER_NOT_FOUND")}
	e.LastProcessedCmdSeq = cmdSeq
	e.storeInFlight(cmdSeq, events)
	return events
}

func (e *PairEngine) HandleSuspendMarket(cmd message.SuspendMarketCommand, cmdSeq uint64) []message.EventEnvelope {
	if err := e.validateSeq(cmdSeq); errors.Is(err, ErrDuplicateCommand) {
		return nil
	} else if errors.Is(err, ErrSequenceGap) {
		e.State = StateFailed
		return []message.EventEnvelope{buildEngineFailed(e, cmdSeq, "COMMAND_SEQUENCE_GAP", fmt.Sprintf("Expected %d got %d", e.LastProcessedCmdSeq+1, cmdSeq))}
	}

	e.State = StateSuspended
	e.LastProcessedCmdSeq = cmdSeq
	events := []message.EventEnvelope{buildMarketSuspended(e, cmdSeq, cmd.Reason)}
	e.storeInFlight(cmdSeq, events)
	return events
}

// matchAndCascade runs matching.Match for incoming, emits resulting events, and triggers
// any conditional STOP_LIMIT orders whose stop condition is crossed by resulting trades.
func (e *PairEngine) matchAndCascade(
	incoming *orderbook.Order,
	cmdSeq uint64,
	emitOpened bool,
	forceBookChanged bool,
	prefix []message.EventEnvelope,
) ([]message.EventEnvelope, bool) {
	result := matching.Match(e.Book, incoming)
	if result.RejectCode != "" {
		events := make([]message.EventEnvelope, 0, len(prefix)+1)
		events = append(events, prefix...)
		events = append(events, buildOrderRejectedByID(e, incoming.OrderID, cmdSeq, result.RejectCode))
		return events, true
	}

	events := make([]message.EventEnvelope, 0, len(prefix)+8)
	events = append(events, prefix...)
	matchIdx := 0
	traded := e.appendMatchEvents(&events, incoming, result, cmdSeq, emitOpened, &matchIdx)
	bookChanged := forceBookChanged || traded || result.IncomingRested || len(result.CancelledOrders) > 0

	if traded {
		e.cascadeTriggeredStops(&events, &bookChanged, cmdSeq, &matchIdx)
	}

	if bookChanged {
		e.LastBookSequence++
		events = append(events, buildOrderBookChanged(e, cmdSeq))
	}

	return events, false
}

func (e *PairEngine) appendMatchEvents(
	events *[]message.EventEnvelope,
	incoming *orderbook.Order,
	result matching.MatchResult,
	cmdSeq uint64,
	emitOpened bool,
	matchIdx *int,
) bool {
	for _, cancelled := range result.CancelledOrders {
		*events = append(*events, buildOrderCancelledByID(
			e,
			cancelled.OrderID,
			cmdSeq,
			cancelled.CancelledQuantity,
			cancelled.ReasonCode,
		))
		if linkedStop := e.findStopOrderByLinkedID(cancelled.OrderID); linkedStop != nil {
			e.removeStopOrder(linkedStop.OrderID)
			*events = append(*events, buildOrderCancelledByID(
				e,
				linkedStop.OrderID,
				cmdSeq,
				linkedStop.RemainingQuantity,
				"OCO_PAIRED_CANCELLED",
			))
		}
	}

	for _, trade := range result.Trades {
		e.LastTradeSequence++
		e.LastTradePrice = trade.ExecutionPrice
		idx := *matchIdx
		*matchIdx++
		trade.MatchIndex = idx
		engineMatchID := fmt.Sprintf("%s:%d:%d", e.PairID, cmdSeq, idx)
		*events = append(*events, buildTradeCreated(e, incoming.OrderID, incoming.Side, trade, engineMatchID, cmdSeq))

		if linkedStop := e.findStopOrderByLinkedID(trade.RestingOrderId); linkedStop != nil {
			if trade.RestingRemainingQuantity.Cmp(fixed.Zero()) <= 0 {
				e.removeStopOrder(linkedStop.OrderID)
				*events = append(*events, buildOrderCancelledByID(
					e,
					linkedStop.OrderID,
					cmdSeq,
					linkedStop.RemainingQuantity,
					"OCO_PAIRED_FILLED",
				))
			} else {
				linkedStop.RemainingQuantity = trade.RestingRemainingQuantity
			}
		}
	}

	if linkedStop := e.findStopOrderByLinkedID(incoming.OrderID); linkedStop != nil {
		if incoming.RemainingQuantity.Cmp(fixed.Zero()) <= 0 {
			e.removeStopOrder(linkedStop.OrderID)
			*events = append(*events, buildOrderCancelledByID(
				e,
				linkedStop.OrderID,
				cmdSeq,
				linkedStop.RemainingQuantity,
				"OCO_PAIRED_FILLED",
			))
		} else {
			linkedStop.RemainingQuantity = incoming.RemainingQuantity
		}
	}

	if result.IncomingRested && emitOpened {
		*events = append(*events, buildOrderOpened(e, incoming.OrderID, cmdSeq, incoming.RemainingQuantity))
	} else if !result.IncomingFull && result.IncomingCancelCode != "" {
		*events = append(*events, buildOrderCancelledByID(
			e,
			incoming.OrderID,
			cmdSeq,
			incoming.RemainingQuantity,
			result.IncomingCancelCode,
		))
	}

	return len(result.Trades) > 0
}

func (e *PairEngine) cascadeTriggeredStops(events *[]message.EventEnvelope, bookChanged *bool, cmdSeq uint64, matchIdx *int) {
	var readyQueue []*orderbook.Order
	evaluatedFirst := false
	lastEvaluatedPrice := fixed.Zero()

	for {
		if !evaluatedFirst || e.LastTradePrice.Cmp(lastEvaluatedPrice) != 0 {
			evaluatedFirst = true
			lastEvaluatedPrice = e.LastTradePrice
			readyQueue = append(readyQueue, e.collectTriggeredStopOrders(e.LastTradePrice)...)
		}
		if len(readyQueue) == 0 {
			return
		}
		stopOrd := readyQueue[0]
		readyQueue = readyQueue[1:]

		// If OCO stop leg triggers, cancel paired resting limit leg first and sync unfilled quantity.
		if stopOrd.LinkedOrderID != "" {
			if linkedLimit, ok := e.Book.ActiveOrders[stopOrd.LinkedOrderID]; ok {
				stopOrd.RemainingQuantity = linkedLimit.RemainingQuantity
				e.Book.RemoveOrder(linkedLimit.OrderID)
				*bookChanged = true
				*events = append(*events, buildOrderCancelledByID(
					e,
					linkedLimit.OrderID,
					cmdSeq,
					linkedLimit.RemainingQuantity,
					"OCO_STOP_TRIGGERED",
				))
			}
		}

		*events = append(*events, buildOrderTriggered(e, stopOrd, e.LastTradePrice, cmdSeq))
		if stopOrd.Type == orderbook.TypeTrailingStop && (stopOrd.TriggerMarketOrder || stopOrd.Price.Cmp(fixed.Zero()) <= 0) {
			stopOrd.Type = orderbook.TypeMarket
			stopOrd.TimeInForce = orderbook.TifIOC
			stopOrd.Price = fixed.Zero()
		} else {
			stopOrd.Type = orderbook.TypeLimit
		}
		stopOrd.StopPrice = fixed.Zero()
		stopOrd.TriggerDirection = ""
		stopOrd.LinkedOrderID = ""

		res := matching.Match(e.Book, stopOrd)
		if res.RejectCode != "" {
			*events = append(*events, buildOrderRejectedByID(e, stopOrd.OrderID, cmdSeq, res.RejectCode))
			continue
		}

		if res.IncomingRested || len(res.Trades) > 0 || len(res.CancelledOrders) > 0 {
			*bookChanged = true
		}
		e.appendMatchEvents(events, stopOrd, res, cmdSeq, true, matchIdx)
	}
}

func (e *PairEngine) resolveTriggerDirection(side orderbook.Side, stopPrice fixed.Decimal) orderbook.TriggerDirection {
	if e.LastTradePrice.Cmp(fixed.Zero()) > 0 {
		cmp := stopPrice.Cmp(e.LastTradePrice)
		if cmp > 0 {
			return orderbook.TriggerGTE
		}
		if cmp < 0 {
			return orderbook.TriggerLTE
		}
	}
	if side == orderbook.Buy {
		return orderbook.TriggerGTE
	}
	return orderbook.TriggerLTE
}

func (e *PairEngine) collectTriggeredStopOrders(lastPrice fixed.Decimal) []*orderbook.Order {
	if len(e.StopOrders) == 0 {
		return nil
	}
	triggered := make([]*orderbook.Order, 0)
	remaining := make([]*orderbook.Order, 0, len(e.StopOrders))
	for _, ord := range e.StopOrders {
		if ord.IsStopTriggered(lastPrice) {
			triggered = append(triggered, ord)
		} else {
			remaining = append(remaining, ord)
		}
	}
	e.StopOrders = remaining
	return triggered
}

func (e *PairEngine) findStopOrderByLinkedID(linkedID string) *orderbook.Order {
	if linkedID == "" {
		return nil
	}
	for _, ord := range e.StopOrders {
		if ord.LinkedOrderID == linkedID {
			return ord
		}
	}
	return nil
}

func (e *PairEngine) removeStopOrder(orderID string) *orderbook.Order {
	for i, ord := range e.StopOrders {
		if ord.OrderID == orderID {
			e.StopOrders = append(e.StopOrders[:i], e.StopOrders[i+1:]...)
			return ord
		}
	}
	return nil
}

func normalizeOrderType(raw string) orderbook.OrderType {
	switch orderbook.OrderType(strings.ToUpper(strings.TrimSpace(raw))) {
	case orderbook.TypeMarket:
		return orderbook.TypeMarket
	case orderbook.TypeStopLimit:
		return orderbook.TypeStopLimit
	case orderbook.TypeTrailingStop:
		return orderbook.TypeTrailingStop
	default:
		return orderbook.TypeLimit
	}
}

func normalizeTIF(raw string) orderbook.TimeInForce {
	switch orderbook.TimeInForce(strings.ToUpper(strings.TrimSpace(raw))) {
	case orderbook.TifIOC:
		return orderbook.TifIOC
	case orderbook.TifFOK:
		return orderbook.TifFOK
	case orderbook.TifPostOnly:
		return orderbook.TifPostOnly
	default:
		return orderbook.TifGTC
	}
}

func (e *PairEngine) storeInFlight(cmdSeq uint64, events []message.EventEnvelope) {
	e.InFlight = &InFlightBatch{
		CommandSequence: cmdSeq,
		Events:          events,
	}
}

// validateSeq returns nil if cmdSeq is next expected, ErrDuplicateCommand if already
// processed, ErrSequenceGap if a gap is detected.
func (e *PairEngine) validateSeq(cmdSeq uint64) error {
	expected := e.LastProcessedCmdSeq + 1
	if cmdSeq < expected {
		return ErrDuplicateCommand
	}
	if cmdSeq > expected {
		return ErrSequenceGap
	}
	return nil
}

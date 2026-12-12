package pair

import (
	"errors"
	"fmt"
	"slices"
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
	triggeringQueue     []*orderbook.Order
	LastProcessedCmdSeq uint64
	LastTradeSequence   uint64
	LastBookSequence    uint64
	InFlight            *InFlightBatch
}

type InFlightBatch struct {
	CommandSequence uint64                  `json:"commandSequence"`
	Events          []message.EventEnvelope `json:"events"`
}

var (
	maxTrailingCallbackRate = fixed.MustParse("20")

	orderTypeAliases = map[string]orderbook.OrderType{
		string(orderbook.TypeMarket):       orderbook.TypeMarket,
		string(orderbook.TypeStopLimit):    orderbook.TypeStopLimit,
		string(orderbook.TypeTrailingStop): orderbook.TypeTrailingStop,
	}

	tifAliases = map[string]orderbook.TimeInForce{
		string(orderbook.TifIOC):      orderbook.TifIOC,
		string(orderbook.TifFOK):      orderbook.TifFOK,
		string(orderbook.TifPostOnly): orderbook.TifPostOnly,
	}
)

func (e *PairEngine) checkSeq(cmdSeq uint64) ([]message.EventEnvelope, bool) {
	err := e.validateSeq(cmdSeq)
	if errors.Is(err, ErrDuplicateCommand) {
		return nil, false
	}
	if errors.Is(err, ErrSequenceGap) {
		e.State = StateFailed
		msg := fmt.Sprintf("Expected %d got %d", e.LastProcessedCmdSeq+1, cmdSeq)
		return []message.EventEnvelope{buildEngineFailed(e, cmdSeq, "COMMAND_SEQUENCE_GAP", msg)}, false
	}
	return nil, true
}

func (e *PairEngine) commitEvents(cmdSeq uint64, events ...message.EventEnvelope) []message.EventEnvelope {
	e.LastProcessedCmdSeq = cmdSeq
	e.storeInFlight(cmdSeq, events)
	return events
}

func (e *PairEngine) HandleOpenMarket(cmd message.OpenMarketCommand, cmdSeq uint64) []message.EventEnvelope {
	if errEvents, ok := e.checkSeq(cmdSeq); !ok {
		return errEvents
	}
	if e.State == StateFailed {
		return e.commitEvents(cmdSeq, buildEngineFailed(
			e,
			cmdSeq,
			"ENGINE_IN_FAILED_STATE",
			"Cannot open market while engine is in FAILED state",
		))
	}

	if e.Book == nil {
		e.Book = orderbook.NewOrderBook()
	}
	e.Market = cmd.Market
	e.StepSize = cmd.StepSize
	e.State = StateReady
	return e.commitEvents(cmdSeq, buildMarketOpened(e, cmdSeq))
}

func (e *PairEngine) HandlePlaceOrder(cmd message.PlaceOrderCommand, cmdSeq uint64) []message.EventEnvelope {
	if errEvents, ok := e.checkSeq(cmdSeq); !ok {
		return errEvents
	}

	if e.State != StateReady {
		return e.commitEvents(cmdSeq, buildOrderRejected(e, cmd, cmdSeq, "MARKET_NOT_READY"))
	}

	orderType := normalizeOrderType(cmd.Type)
	tif := normalizeTIF(cmd.TimeInForce)
	if orderType == orderbook.TypeMarket {
		if strings.TrimSpace(cmd.TimeInForce) != "" && tif != orderbook.TifIOC {
			return e.commitEvents(cmdSeq, buildOrderRejected(e, cmd, cmdSeq, "UNSUPPORTED_TIME_IN_FORCE"))
		}
		tif = orderbook.TifIOC
	}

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
		if cmd.CallbackRate.Cmp(fixed.Zero()) <= 0 || cmd.CallbackRate.Cmp(maxTrailingCallbackRate) > 0 {
			return e.commitEvents(cmdSeq, buildOrderRejected(e, cmd, cmdSeq, "INVALID_CALLBACK_RATE"))
		}
		incoming.CallbackRate = cmd.CallbackRate
		incoming.ActivationPrice = cmd.ActivationPrice
		incoming.TriggerMarketOrder = cmd.Price.Cmp(fixed.Zero()) <= 0
		if cmd.ActivationPrice.Cmp(fixed.Zero()) <= 0 && e.LastTradePrice.Cmp(fixed.Zero()) > 0 {
			incoming.SetTrailingStopFromExtreme(e.LastTradePrice)
		}
		e.StopOrders = append(e.StopOrders, incoming)
		return e.commitEvents(cmdSeq, buildOrderTriggerPending(e, incoming, cmdSeq))
	}

	if orderType == orderbook.TypeStopLimit {
		if cmd.StopPrice.Cmp(fixed.Zero()) <= 0 {
			return e.commitEvents(cmdSeq, buildOrderRejected(e, cmd, cmdSeq, "INVALID_STOP_PRICE"))
		}
		incoming.TriggerDirection = e.resolveTriggerDirection(incoming.Side, incoming.StopPrice)
		e.StopOrders = append(e.StopOrders, incoming)
		return e.commitEvents(cmdSeq, buildOrderTriggerPending(e, incoming, cmdSeq))
	}

	events, _ := e.matchAndCascade(incoming, cmdSeq, true, false, nil)
	return e.commitEvents(cmdSeq, events...)
}

func (e *PairEngine) HandlePlaceOco(cmd message.PlaceOcoCommand, cmdSeq uint64) []message.EventEnvelope {
	if errEvents, ok := e.checkSeq(cmdSeq); !ok {
		return errEvents
	}

	if e.State != StateReady {
		return e.commitEvents(
			cmdSeq,
			buildOrderRejectedByID(e, cmd.LimitOrderID, cmdSeq, "MARKET_NOT_READY"),
			buildOrderRejectedByID(e, cmd.StopOrderID, cmdSeq, "MARKET_NOT_READY"),
		)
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
		return e.commitEvents(
			cmdSeq,
			buildOrderRejectedByID(e, cmd.LimitOrderID, cmdSeq, "POST_ONLY_WOULD_TAKE"),
			buildOrderRejectedByID(e, cmd.StopOrderID, cmdSeq, "POST_ONLY_WOULD_TAKE"),
		)
	}

	result := matching.Match(e.Book, limitIncoming)
	if result.RejectCode != "" {
		return e.commitEvents(
			cmdSeq,
			buildOrderRejectedByID(e, cmd.LimitOrderID, cmdSeq, result.RejectCode),
			buildOrderRejectedByID(e, cmd.StopOrderID, cmdSeq, result.RejectCode),
		)
	}

	events := make([]message.EventEnvelope, 0, 10)
	// If limit leg partially filled immediately and rests, register paired stop leg first so
	// TradeSettlement sees stopOrder in TRIGGER_PENDING when settling the initial partial fill.
	restedOco := limitIncoming.RemainingQuantity.Cmp(fixed.Zero()) > 0 && result.IncomingRested
	if restedOco {
		stopIncoming.RemainingQuantity = limitIncoming.RemainingQuantity
		refPrice := e.LastTradePrice
		if n := len(result.Trades); n > 0 {
			refPrice = result.Trades[n-1].ExecutionPrice
		}
		stopIncoming.TriggerDirection = resolveTriggerDirectionAt(cmd.Side, cmd.StopPrice, refPrice)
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

	return e.commitEvents(cmdSeq, events...)
}

func (e *PairEngine) HandleAmendOrder(cmd message.AmendOrderCommand, cmdSeq uint64) []message.EventEnvelope {
	if errEvents, ok := e.checkSeq(cmdSeq); !ok {
		return errEvents
	}

	if e.State != StateReady {
		return e.commitEvents(cmdSeq, buildAmendOrderRejected(e, cmd, cmdSeq, "MARKET_NOT_READY"))
	}

	existing, ok := e.Book.ActiveOrders[cmd.OrderID]
	if !ok {
		return e.commitEvents(cmdSeq, buildAmendOrderRejected(e, cmd, cmdSeq, "ORDER_NOT_FOUND"))
	}
	if cmd.UserID != "" && existing.UserID != cmd.UserID {
		return e.commitEvents(cmdSeq, buildAmendOrderRejected(e, cmd, cmdSeq, "UNAUTHORIZED"))
	}
	if existing.OcoGroupID != "" {
		return e.commitEvents(cmdSeq, buildAmendOrderRejected(e, cmd, cmdSeq, "OCO_AMEND_NOT_SUPPORTED"))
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
		return e.commitEvents(cmdSeq, buildAmendOrderRejected(e, cmd, cmdSeq, "AMEND_QTY_BELOW_FILLED"))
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
			return e.commitEvents(
				cmdSeq,
				buildOrderAmended(e, existing, oldPrice, oldQty, cmd.PreLockedDelta, cmdSeq),
				buildOrderBookChanged(e, cmdSeq),
			)
		}
		return e.commitEvents(
			cmdSeq,
			buildOrderAmended(e, existing, oldPrice, oldQty, cmd.PreLockedDelta, cmdSeq),
		)
	}

	// Guard POST_ONLY against crossing BEFORE removing the resting order.
	if !priceUnchanged && existing.EffectiveTIF() == orderbook.TifPostOnly {
		probe := &orderbook.Order{Side: existing.Side, Price: newPrice}
		if matching.WouldCrossOpposite(e.Book, probe) {
			return e.commitEvents(cmdSeq, buildAmendOrderRejected(e, cmd, cmdSeq, "POST_ONLY_WOULD_TAKE"))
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
	return e.commitEvents(cmdSeq, events...)
}

func (e *PairEngine) HandleCancelOrder(cmd message.CancelOrderCommand, cmdSeq uint64) []message.EventEnvelope {
	if errEvents, ok := e.checkSeq(cmdSeq); !ok {
		return errEvents
	}

	if e.State != StateReady && e.State != StateSuspended {
		return e.commitEvents(cmdSeq, buildCancelOrderRejected(e, cmd, cmdSeq, "MARKET_NOT_READY"))
	}

	if e.Book != nil {
		if order, ok := e.Book.ActiveOrders[cmd.OrderID]; ok {
			cancelledQty := order.RemainingQuantity
			e.Book.RemoveOrder(cmd.OrderID)
			e.LastBookSequence++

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
			return e.commitEvents(cmdSeq, events...)
		}
	}

	if stopOrd := e.removeStopOrder(cmd.OrderID); stopOrd != nil {
		events := make([]message.EventEnvelope, 0, 3)
		bookChanged := false

		// Cancel paired limit leg first so shared pool lock unlocks in DB before closing stop leg.
		if stopOrd.LinkedOrderID != "" && e.Book != nil {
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
		return e.commitEvents(cmdSeq, events...)
	}

	return e.commitEvents(cmdSeq, buildCancelOrderRejected(e, cmd, cmdSeq, "ORDER_NOT_FOUND"))
}

func (e *PairEngine) HandleSuspendMarket(cmd message.SuspendMarketCommand, cmdSeq uint64) []message.EventEnvelope {
	if errEvents, ok := e.checkSeq(cmdSeq); !ok {
		return errEvents
	}
	if e.State == StateFailed {
		return e.commitEvents(cmdSeq, buildEngineFailed(
			e,
			cmdSeq,
			"ENGINE_IN_FAILED_STATE",
			"Cannot suspend market while engine is in FAILED state",
		))
	}

	e.State = StateSuspended
	return e.commitEvents(cmdSeq, buildMarketSuspended(e, cmdSeq, cmd.Reason))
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

func (e *PairEngine) syncOrCancelLinkedStop(
	events *[]message.EventEnvelope,
	orderID string,
	remaining fixed.Decimal,
	cmdSeq uint64,
) {
	linkedStop := e.findStopOrderByLinkedID(orderID)
	if linkedStop == nil {
		return
	}
	if remaining.Cmp(fixed.Zero()) <= 0 {
		e.removeStopOrder(linkedStop.OrderID)
		*events = append(*events, buildOrderCancelledByID(
			e,
			linkedStop.OrderID,
			cmdSeq,
			linkedStop.RemainingQuantity,
			"OCO_PAIRED_FILLED",
		))
		return
	}
	linkedStop.RemainingQuantity = remaining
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
		e.syncOrCancelLinkedStop(events, trade.RestingOrderId, trade.RestingRemainingQuantity, cmdSeq)
	}

	e.syncOrCancelLinkedStop(events, incoming.OrderID, incoming.RemainingQuantity, cmdSeq)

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
	prevQueue := e.triggeringQueue
	e.triggeringQueue = nil
	defer func() {
		e.triggeringQueue = prevQueue
	}()

	evaluatedFirst := false
	lastEvaluatedPrice := fixed.Zero()

	for {
		if !evaluatedFirst || e.LastTradePrice.Cmp(lastEvaluatedPrice) != 0 {
			evaluatedFirst = true
			lastEvaluatedPrice = e.LastTradePrice
			e.triggeringQueue = append(e.triggeringQueue, e.collectTriggeredStopOrders(e.LastTradePrice)...)
		}
		if len(e.triggeringQueue) == 0 {
			return
		}
		stopOrd := e.triggeringQueue[0]
		e.triggeringQueue = e.triggeringQueue[1:]

		// If OCO stop leg triggers, cancel paired resting limit leg first and sync unfilled quantity.
		if stopOrd.LinkedOrderID != "" && e.Book != nil {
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
	return resolveTriggerDirectionAt(side, stopPrice, e.LastTradePrice)
}

func resolveTriggerDirectionAt(side orderbook.Side, stopPrice, referencePrice fixed.Decimal) orderbook.TriggerDirection {
	if referencePrice.Cmp(fixed.Zero()) > 0 {
		cmp := stopPrice.Cmp(referencePrice)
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
	for _, ord := range e.triggeringQueue {
		if ord.LinkedOrderID == linkedID {
			return ord
		}
	}
	return nil
}

func (e *PairEngine) removeStopOrder(orderID string) *orderbook.Order {
	for i, ord := range e.StopOrders {
		if ord.OrderID == orderID {
			e.StopOrders = slices.Delete(e.StopOrders, i, i+1)
			return ord
		}
	}
	for i, ord := range e.triggeringQueue {
		if ord.OrderID == orderID {
			e.triggeringQueue = slices.Delete(e.triggeringQueue, i, i+1)
			return ord
		}
	}
	return nil
}

func normalizeOrderType(raw string) orderbook.OrderType {
	if ot, ok := orderTypeAliases[strings.ToUpper(strings.TrimSpace(raw))]; ok {
		return ot
	}
	return orderbook.TypeLimit
}

func normalizeTIF(raw string) orderbook.TimeInForce {
	if tif, ok := tifAliases[strings.ToUpper(strings.TrimSpace(raw))]; ok {
		return tif
	}
	return orderbook.TifGTC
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

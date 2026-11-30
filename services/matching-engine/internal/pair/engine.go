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
		return []message.EventEnvelope{buildOrderRejected(e, cmd, cmdSeq, "MARKET_NOT_READY")}
	}

	orderType := orderbook.OrderType(strings.ToUpper(strings.TrimSpace(cmd.Type)))
	if orderType != orderbook.TypeMarket {
		orderType = orderbook.TypeLimit
	}

	tif := orderbook.TimeInForce(strings.ToUpper(strings.TrimSpace(cmd.TimeInForce)))
	switch tif {
	case orderbook.TifIOC, orderbook.TifFOK, orderbook.TifPostOnly:
	default:
		tif = orderbook.TifGTC
	}

	incoming := &orderbook.Order{
		OrderID:           cmd.OrderID,
		UserID:            cmd.UserID,
		TradingPairID:     cmd.TradingPairID,
		Side:              cmd.Side,
		Type:              orderType,
		TimeInForce:       tif,
		Price:             cmd.Price,
		OriginalQuantity:  cmd.Quantity,
		RemainingQuantity: cmd.Quantity,
		MaxQuoteBudget:    cmd.MaxQuoteBudget,
		QuoteBudgetMode:   cmd.QuoteBudgetMode,
		StepSize:          e.StepSize,
		OrderSeq:          cmd.OrderSequence,
	}

	result := matching.Match(e.Book, incoming)
	if result.RejectCode != "" {
		events := []message.EventEnvelope{buildOrderRejected(e, cmd, cmdSeq, result.RejectCode)}
		e.LastProcessedCmdSeq = cmdSeq
		e.storeInFlight(cmdSeq, events)
		return events
	}

	var events []message.EventEnvelope

	for _, cancelled := range result.CancelledOrders {
		events = append(events, buildOrderCancelledByID(
			e,
			cancelled.OrderID,
			cmdSeq,
			cancelled.CancelledQuantity,
			cancelled.ReasonCode,
		))
	}

	for _, trade := range result.Trades {
		e.LastTradeSequence++
		engineMatchID := fmt.Sprintf("%s:%d:%d", e.PairID, cmdSeq, trade.MatchIndex)
		events = append(events, buildTradeCreated(e, cmd, trade, engineMatchID, cmdSeq))
	}

	// Only emit OrderOpened when LIMIT order rests remaining quantity on book
	if result.IncomingRested {
		events = append(events, buildOrderOpened(e, cmd, cmdSeq, incoming.RemainingQuantity))
	} else if !result.IncomingFull && result.IncomingCancelCode != "" {
		events = append(events, buildOrderCancelledByID(
			e,
			cmd.OrderID,
			cmdSeq,
			incoming.RemainingQuantity,
			result.IncomingCancelCode,
		))
	}

	e.LastBookSequence++
	events = append(events, buildOrderBookChanged(e, cmdSeq))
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
		return []message.EventEnvelope{buildCancelOrderRejected(e, cmd, cmdSeq, "MARKET_NOT_READY")}
	}

	order, ok := e.Book.ActiveOrders[cmd.OrderID]
	if !ok {
		return []message.EventEnvelope{buildCancelOrderRejected(e, cmd, cmdSeq, "ORDER_NOT_FOUND")}
	}

	cancelledQty := order.RemainingQuantity
	e.Book.RemoveOrder(cmd.OrderID)
	e.LastBookSequence++
	e.LastProcessedCmdSeq = cmdSeq

	events := []message.EventEnvelope{
		buildOrderCancelled(e, cmd, cmdSeq, cancelledQty),
		buildOrderBookChanged(e, cmdSeq),
	}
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

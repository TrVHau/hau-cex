package pair

import (
	"testing"

	"github.com/TrVHau/hau-cex/services/matching-engine/internal/fixed"
	"github.com/TrVHau/hau-cex/services/matching-engine/internal/message"
	"github.com/TrVHau/hau-cex/services/matching-engine/internal/orderbook"
)

func TestValidateSeqReturnsErrSequenceGap(t *testing.T) {
	eng := &PairEngine{
		PairID: "pair-1",
		Market: "BTC_USDT",
		State:  StateRecovering,
	}

	openEvents := eng.HandleOpenMarket(message.OpenMarketCommand{
		TradingPairID: "pair-1",
		Market:        "BTC_USDT",
	}, 1)
	if len(openEvents) != 1 || openEvents[0].MessageType != "MarketOpened" {
		t.Fatalf("expected MarketOpened event, got %+v", openEvents)
	}

	// Skipping sequence 2 -> cmdSeq 3 must trigger ErrSequenceGap and StateFailed
	events := eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-1",
		Market:        "BTC_USDT",
		OrderID:       "ord-1",
		UserID:        "usr-1",
		Side:          orderbook.Buy,
		Type:          "LIMIT",
		Price:         fixed.MustParse("60000"),
		Quantity:      fixed.MustParse("0.1"),
		OrderSequence: 1,
	}, 3)

	if eng.State != StateFailed {
		t.Fatalf("expected StateFailed on sequence gap, got %s", eng.State)
	}
	if len(events) != 1 || events[0].MessageType != "EngineFailed" {
		t.Fatalf("expected single EngineFailed event, got %+v", events)
	}
}

func TestSuspendMarketPreservesSuspendedStateAndRejectsOrders(t *testing.T) {
	eng := &PairEngine{
		PairID: "pair-1",
		Market: "BTC_USDT",
		State:  StateRecovering,
	}

	eng.HandleOpenMarket(message.OpenMarketCommand{
		TradingPairID: "pair-1",
		Market:        "BTC_USDT",
	}, 1)
	suspendEvents := eng.HandleSuspendMarket(message.SuspendMarketCommand{
		TradingPairID: "pair-1",
		Market:        "BTC_USDT",
		Reason:        "maintenance",
	}, 2)

	if len(suspendEvents) != 1 || suspendEvents[0].MessageType != "MarketSuspended" {
		t.Fatalf("expected MarketSuspended event, got %+v", suspendEvents)
	}
	if eng.State != StateSuspended {
		t.Fatalf("expected StateSuspended, got %s", eng.State)
	}

	rejectEvents := eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-1",
		Market:        "BTC_USDT",
		OrderID:       "ord-2",
		UserID:        "usr-1",
		Side:          orderbook.Buy,
		Type:          "LIMIT",
		Price:         fixed.MustParse("60000"),
		Quantity:      fixed.MustParse("0.1"),
		OrderSequence: 2,
	}, 3)

	if len(rejectEvents) != 1 || rejectEvents[0].MessageType != "OrderRejected" {
		t.Fatalf("expected OrderRejected while suspended, got %+v", rejectEvents)
	}
}

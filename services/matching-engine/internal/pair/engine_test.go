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

func TestMarketOrderMatchesAcrossLevelsAndCancelsRemainder(t *testing.T) {
	eng := &PairEngine{
		PairID: "pair-1",
		Market: "BTC_USDT",
		State:  StateRecovering,
	}

	eng.HandleOpenMarket(message.OpenMarketCommand{
		TradingPairID: "pair-1",
		Market:        "BTC_USDT",
		StepSize:      fixed.MustParse("0.01"),
	}, 1)

	// Seller posts 0.50 @ 60000
	eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-1",
		Market:        "BTC_USDT",
		OrderID:       "sell-1",
		UserID:        "seller-1",
		Side:          orderbook.Sell,
		Type:          "LIMIT",
		Price:         fixed.MustParse("60000"),
		Quantity:      fixed.MustParse("0.5"),
		OrderSequence: 1,
	}, 2)

	// Buyer places MARKET BUY 1.0 (only 0.50 liquidity on book)
	events := eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-1",
		Market:        "BTC_USDT",
		OrderID:       "mkt-buy-1",
		UserID:        "buyer-1",
		Side:          orderbook.Buy,
		Type:          "MARKET",
		Price:         fixed.Zero(),
		Quantity:      fixed.MustParse("1.0"),
		OrderSequence: 2,
	}, 3)

	// Expect TradeCreated + OrderCancelled(MARKET_PARTIAL_CANCELLED) + OrderBookChanged, NO OrderOpened
	var hasTrade, hasCancel, hasOpened bool
	for _, ev := range events {
		switch ev.MessageType {
		case "TradeCreated":
			hasTrade = true
		case "OrderCancelled":
			hasCancel = true
		case "OrderOpened":
			hasOpened = true
		}
	}
	if !hasTrade || !hasCancel || hasOpened {
		t.Fatalf("unexpected events for partial market buy: hasTrade=%v hasCancel=%v hasOpened=%v", hasTrade, hasCancel, hasOpened)
	}
	if len(eng.Book.ActiveOrders) != 0 {
		t.Fatalf("expected market remainder NOT to rest on book, active=%d", len(eng.Book.ActiveOrders))
	}
}

func TestMarketBuyEnforcesMaxQuoteBudgetAndStepSize(t *testing.T) {
	eng := &PairEngine{
		PairID: "pair-1",
		Market: "BTC_USDT",
		State:  StateRecovering,
	}

	eng.HandleOpenMarket(message.OpenMarketCommand{
		TradingPairID: "pair-1",
		Market:        "BTC_USDT",
		StepSize:      fixed.MustParse("0.01"),
	}, 1)

	eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-1",
		Market:        "BTC_USDT",
		OrderID:       "sell-1",
		UserID:        "seller-1",
		Side:          orderbook.Sell,
		Type:          "LIMIT",
		Price:         fixed.MustParse("100"),
		Quantity:      fixed.MustParse("5"),
		OrderSequence: 1,
	}, 2)

	// Budget 50.5 USDT @ 100 with step 0.01 => buys 0.50 (50.00 USDT), stops before 0.51
	events := eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID:   "pair-1",
		Market:          "BTC_USDT",
		OrderID:         "mkt-budget-1",
		UserID:          "buyer-1",
		Side:            orderbook.Buy,
		Type:            "MARKET",
		Price:           fixed.Zero(),
		Quantity:        fixed.MustParse("10"),
		MaxQuoteBudget:  fixed.MustParse("50.5"),
		QuoteBudgetMode: true,
		OrderSequence:   2,
	}, 3)

	var tradedQty string
	var cancelReason string
	for _, ev := range events {
		if ev.MessageType == "TradeCreated" {
			p := ev.Payload.(TradeCreatedPayload)
			tradedQty = p.ExecutedQuantity
		}
		if ev.MessageType == "OrderCancelled" {
			p := ev.Payload.(OrderCancelledPayload)
			cancelReason = p.ReasonCode
		}
	}
	if tradedQty != fixed.MustParse("0.5").String() {
		t.Fatalf("expected traded quantity 0.50, got %s", tradedQty)
	}
	if cancelReason != "MARKET_BUDGET_SPENT" {
		t.Fatalf("expected MARKET_BUDGET_SPENT reason, got %s", cancelReason)
	}
}

func TestSelfTradePreventionCancelsRestingOrder(t *testing.T) {
	eng := &PairEngine{
		PairID: "pair-1",
		Market: "BTC_USDT",
		State:  StateRecovering,
	}

	eng.HandleOpenMarket(message.OpenMarketCommand{
		TradingPairID: "pair-1",
		Market:        "BTC_USDT",
	}, 1)

	// user-1 places resting SELL 1.0 @ 60000
	eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-1",
		Market:        "BTC_USDT",
		OrderID:       "sell-u1",
		UserID:        "user-1",
		Side:          orderbook.Sell,
		Type:          "LIMIT",
		Price:         fixed.MustParse("60000"),
		Quantity:      fixed.MustParse("1.0"),
		OrderSequence: 1,
	}, 2)

	// user-2 places resting SELL 0.5 @ 60000
	eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-1",
		Market:        "BTC_USDT",
		OrderID:       "sell-u2",
		UserID:        "user-2",
		Side:          orderbook.Sell,
		Type:          "LIMIT",
		Price:         fixed.MustParse("60000"),
		Quantity:      fixed.MustParse("0.5"),
		OrderSequence: 2,
	}, 3)

	// user-1 places incoming BUY 0.5 @ 60000 -> must cancel sell-u1 via STP and match sell-u2
	events := eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-1",
		Market:        "BTC_USDT",
		OrderID:       "buy-u1",
		UserID:        "user-1",
		Side:          orderbook.Buy,
		Type:          "LIMIT",
		Price:         fixed.MustParse("60000"),
		Quantity:      fixed.MustParse("0.5"),
		OrderSequence: 3,
	}, 4)

	var stpCancelledID string
	var matchedMakerID string
	for _, ev := range events {
		if ev.MessageType == "OrderCancelled" {
			p := ev.Payload.(OrderCancelledPayload)
			if p.ReasonCode == "SELF_TRADE_PREVENTION" {
				stpCancelledID = p.OrderID
			}
		}
		if ev.MessageType == "TradeCreated" {
			p := ev.Payload.(TradeCreatedPayload)
			matchedMakerID = p.MakerOrderID
		}
	}
	if stpCancelledID != "sell-u1" {
		t.Fatalf("expected sell-u1 to be cancelled by STP, got %q", stpCancelledID)
	}
	if matchedMakerID != "sell-u2" {
		t.Fatalf("expected match against sell-u2, got %q", matchedMakerID)
	}
}

func TestPostOnlyRejectsCrossingLimitOrder(t *testing.T) {
	eng := &PairEngine{
		PairID: "pair-1",
		Market: "BTC_USDT",
		State:  StateReady,
		Book:   orderbook.NewOrderBook(),
	}
	eng.LastProcessedCmdSeq = 1

	eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-1",
		Market:        "BTC_USDT",
		OrderID:       "ask-1",
		UserID:        "seller-1",
		Side:          orderbook.Sell,
		Type:          "LIMIT",
		Price:         fixed.MustParse("60000"),
		Quantity:      fixed.MustParse("1"),
		OrderSequence: 1,
	}, 2)

	// POST_ONLY BUY @ 60000 crosses ask @ 60000 -> must reject without matching
	events := eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-1",
		Market:        "BTC_USDT",
		OrderID:       "bid-postonly",
		UserID:        "buyer-1",
		Side:          orderbook.Buy,
		Type:          "LIMIT",
		TimeInForce:   "POST_ONLY",
		Price:         fixed.MustParse("60000"),
		Quantity:      fixed.MustParse("0.5"),
		OrderSequence: 2,
	}, 3)

	if len(events) != 1 || events[0].MessageType != "OrderRejected" {
		t.Fatalf("expected OrderRejected for crossing POST_ONLY, got %+v", events)
	}
	payload := events[0].Payload.(OrderRejectedPayload)
	if payload.ReasonCode != "POST_ONLY_WOULD_TAKE" {
		t.Fatalf("expected POST_ONLY_WOULD_TAKE, got %s", payload.ReasonCode)
	}
	if _, stillResting := eng.Book.ActiveOrders["ask-1"]; !stillResting {
		t.Fatalf("expected resting ask-1 untouched")
	}
}

func TestIOCMatchesAvailableAndCancelsRemainder(t *testing.T) {
	eng := &PairEngine{
		PairID: "pair-1",
		Market: "BTC_USDT",
		State:  StateReady,
		Book:   orderbook.NewOrderBook(),
	}
	eng.LastProcessedCmdSeq = 1

	eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-1",
		Market:        "BTC_USDT",
		OrderID:       "ask-1",
		UserID:        "seller-1",
		Side:          orderbook.Sell,
		Type:          "LIMIT",
		Price:         fixed.MustParse("60000"),
		Quantity:      fixed.MustParse("0.4"),
		OrderSequence: 1,
	}, 2)

	events := eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-1",
		Market:        "BTC_USDT",
		OrderID:       "bid-ioc",
		UserID:        "buyer-1",
		Side:          orderbook.Buy,
		Type:          "LIMIT",
		TimeInForce:   "IOC",
		Price:         fixed.MustParse("60000"),
		Quantity:      fixed.MustParse("1.0"),
		OrderSequence: 2,
	}, 3)

	var cancelReason string
	var tradedQty string
	for _, ev := range events {
		if ev.MessageType == "TradeCreated" {
			tradedQty = ev.Payload.(TradeCreatedPayload).ExecutedQuantity
		}
		if ev.MessageType == "OrderCancelled" {
			cancelReason = ev.Payload.(OrderCancelledPayload).ReasonCode
		}
		if ev.MessageType == "OrderOpened" {
			t.Fatalf("IOC order must not emit OrderOpened")
		}
	}
	if tradedQty != fixed.MustParse("0.4").String() || cancelReason != "IOC_REMAINDER" {
		t.Fatalf("unexpected IOC result traded=%s reason=%s", tradedQty, cancelReason)
	}
}

func TestFOKRejectsInsufficientLiquidityWithoutMutatingBook(t *testing.T) {
	eng := &PairEngine{
		PairID: "pair-1",
		Market: "BTC_USDT",
		State:  StateReady,
		Book:   orderbook.NewOrderBook(),
	}
	eng.LastProcessedCmdSeq = 1

	eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-1",
		Market:        "BTC_USDT",
		OrderID:       "ask-1",
		UserID:        "seller-1",
		Side:          orderbook.Sell,
		Type:          "LIMIT",
		Price:         fixed.MustParse("60000"),
		Quantity:      fixed.MustParse("0.5"),
		OrderSequence: 1,
	}, 2)

	// FOK BUY 1.0 cannot be 100% filled -> reject and preserve ask-1
	events := eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-1",
		Market:        "BTC_USDT",
		OrderID:       "bid-fok",
		UserID:        "buyer-1",
		Side:          orderbook.Buy,
		Type:          "LIMIT",
		TimeInForce:   "FOK",
		Price:         fixed.MustParse("60000"),
		Quantity:      fixed.MustParse("1.0"),
		OrderSequence: 2,
	}, 3)

	if len(events) != 1 || events[0].MessageType != "OrderRejected" {
		t.Fatalf("expected OrderRejected for FOK, got %+v", events)
	}
	if events[0].Payload.(OrderRejectedPayload).ReasonCode != "FOK_INSUFFICIENT_LIQUIDITY" {
		t.Fatalf("unexpected FOK reason: %+v", events[0].Payload)
	}
	if _, ok := eng.Book.ActiveOrders["ask-1"]; !ok {
		t.Fatalf("FOK reject must leave book unchanged")
	}
}

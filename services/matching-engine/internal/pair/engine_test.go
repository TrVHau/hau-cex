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

func TestStopLimitQueuesPendingAndTriggersOnTrade(t *testing.T) {
	eng := &PairEngine{
		PairID: "pair-1",
		Market: "BTC_USDT",
		State:  StateReady,
		Book:   orderbook.NewOrderBook(),
	}
	eng.LastProcessedCmdSeq = 1

	// Establish initial lastTradePrice = 60000
	eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-1", Market: "BTC_USDT", OrderID: "init-ask", UserID: "u1",
		Side: orderbook.Sell, Type: "LIMIT", Price: fixed.MustParse("60000"), Quantity: fixed.MustParse("1"), OrderSequence: 1,
	}, 2)
	eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-1", Market: "BTC_USDT", OrderID: "init-bid", UserID: "u2",
		Side: orderbook.Buy, Type: "LIMIT", Price: fixed.MustParse("60000"), Quantity: fixed.MustParse("1"), OrderSequence: 2,
	}, 3)

	// Place Stop-Loss SELL stopPrice=58000 (< 60000 -> LTE), price=57900
	stopEvents := eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-1", Market: "BTC_USDT", OrderID: "stop-sell", UserID: "u3",
		Side: orderbook.Sell, Type: "STOP_LIMIT", StopPrice: fixed.MustParse("58000"), Price: fixed.MustParse("57900"),
		Quantity: fixed.MustParse("0.5"), OrderSequence: 3,
	}, 4)
	if len(stopEvents) != 1 || stopEvents[0].MessageType != "OrderTriggerPending" {
		t.Fatalf("expected OrderTriggerPending, got %+v", stopEvents)
	}
	if len(eng.StopOrders) != 1 || eng.StopOrders[0].TriggerDirection != orderbook.TriggerLTE {
		t.Fatalf("expected LTE stop order in queue, got %+v", eng.StopOrders)
	}

	// Execute trade at 58000 (u4 rests buy 1.0 @ 58000, u5 hits it with 0.2) -> triggers stop-sell which fills remaining 0.5 of u4's buy @ 58000!
	eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-1", Market: "BTC_USDT", OrderID: "bid-support", UserID: "u4",
		Side: orderbook.Buy, Type: "LIMIT", Price: fixed.MustParse("58000"), Quantity: fixed.MustParse("1.0"), OrderSequence: 4,
	}, 5)
	trigEvents := eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-1", Market: "BTC_USDT", OrderID: "sell-push", UserID: "u5",
		Side: orderbook.Sell, Type: "LIMIT", Price: fixed.MustParse("58000"), Quantity: fixed.MustParse("0.2"), OrderSequence: 5,
	}, 6)

	var triggered, stopMatched bool
	for _, ev := range trigEvents {
		if ev.MessageType == "OrderTriggered" && ev.Payload.(OrderTriggeredPayload).OrderID == "stop-sell" {
			triggered = true
		}
		if ev.MessageType == "TradeCreated" && ev.Payload.(TradeCreatedPayload).SellOrderID == "stop-sell" {
			stopMatched = true
		}
	}
	if !triggered || !stopMatched {
		t.Fatalf("expected stop-sell to trigger and match, events=%+v", trigEvents)
	}
	if len(eng.StopOrders) != 0 {
		t.Fatalf("expected StopOrders empty after trigger, got %d", len(eng.StopOrders))
	}
}

func TestCancelPendingStopOrder(t *testing.T) {
	eng := &PairEngine{
		PairID: "pair-1", Market: "BTC_USDT", State: StateReady, Book: orderbook.NewOrderBook(),
		LastProcessedCmdSeq: 1, LastTradePrice: fixed.MustParse("60000"),
	}
	eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-1", Market: "BTC_USDT", OrderID: "stop-buy", UserID: "u1",
		Side: orderbook.Buy, Type: "STOP_LIMIT", StopPrice: fixed.MustParse("62000"), Price: fixed.MustParse("62500"),
		Quantity: fixed.MustParse("0.4"), OrderSequence: 1,
	}, 2)

	events := eng.HandleCancelOrder(message.CancelOrderCommand{
		TradingPairID: "pair-1", Market: "BTC_USDT", OrderID: "stop-buy", UserID: "u1",
	}, 3)
	if len(events) != 1 || events[0].MessageType != "OrderCancelled" {
		t.Fatalf("expected OrderCancelled for stop order, got %+v", events)
	}
	if len(eng.StopOrders) != 0 {
		t.Fatalf("expected stop queue empty after cancel")
	}
}

func TestAmendOrderReducesQuantityPreservingFIFO(t *testing.T) {
	eng := &PairEngine{
		PairID: "pair-1", Market: "BTC_USDT", State: StateReady, Book: orderbook.NewOrderBook(),
		LastProcessedCmdSeq: 1,
	}
	eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-1", Market: "BTC_USDT", OrderID: "bid-1", UserID: "u1",
		Side: orderbook.Buy, Type: "LIMIT", Price: fixed.MustParse("60000"), Quantity: fixed.MustParse("2.0"), OrderSequence: 1,
	}, 2)
	eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-1", Market: "BTC_USDT", OrderID: "bid-2", UserID: "u2",
		Side: orderbook.Buy, Type: "LIMIT", Price: fixed.MustParse("60000"), Quantity: fixed.MustParse("1.0"), OrderSequence: 2,
	}, 3)

	events := eng.HandleAmendOrder(message.AmendOrderCommand{
		TradingPairID: "pair-1", Market: "BTC_USDT", OrderID: "bid-1", UserID: "u1",
		Quantity: fixed.MustParse("0.8"), OrderSequence: 3,
	}, 4)
	if len(events) != 2 || events[0].MessageType != "OrderAmended" {
		t.Fatalf("expected OrderAmended + OrderBookChanged, got %+v", events)
	}
	lvl := eng.Book.Bids.Levels()[fixed.MustParse("60000").String()]
	if lvl.Front().OrderID != "bid-1" {
		t.Fatalf("expected bid-1 to keep FIFO front, got %s", lvl.Front().OrderID)
	}
	if lvl.TotalQuantity.Cmp(fixed.MustParse("1.8")) != 0 {
		t.Fatalf("expected level total qty 1.8, got %s", lvl.TotalQuantity.String())
	}
}

func TestAmendOrderRepricesAndCrossesBook(t *testing.T) {
	eng := &PairEngine{
		PairID: "pair-1", Market: "BTC_USDT", State: StateReady, Book: orderbook.NewOrderBook(),
		LastProcessedCmdSeq: 1,
	}
	eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-1", Market: "BTC_USDT", OrderID: "ask-1", UserID: "seller",
		Side: orderbook.Sell, Type: "LIMIT", Price: fixed.MustParse("60000"), Quantity: fixed.MustParse("0.5"), OrderSequence: 1,
	}, 2)
	eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-1", Market: "BTC_USDT", OrderID: "bid-1", UserID: "buyer",
		Side: orderbook.Buy, Type: "LIMIT", Price: fixed.MustParse("59000"), Quantity: fixed.MustParse("1.0"), OrderSequence: 2,
	}, 3)

	events := eng.HandleAmendOrder(message.AmendOrderCommand{
		TradingPairID: "pair-1", Market: "BTC_USDT", OrderID: "bid-1", UserID: "buyer",
		Price: fixed.MustParse("60000"), PreLockedDelta: "1000", OrderSequence: 3,
	}, 4)

	var amended, traded bool
	for _, ev := range events {
		if ev.MessageType == "OrderAmended" {
			amended = true
		}
		if ev.MessageType == "TradeCreated" && ev.Payload.(TradeCreatedPayload).ExecutedQuantity == fixed.MustParse("0.5").String() {
			traded = true
		}
	}
	if !amended || !traded {
		t.Fatalf("expected amend cross trade, got %+v", events)
	}
	if eng.Book.ActiveOrders["bid-1"].RemainingQuantity.Cmp(fixed.MustParse("0.5")) != 0 {
		t.Fatalf("expected 0.5 remaining after amend cross, got %s", eng.Book.ActiveOrders["bid-1"].RemainingQuantity.String())
	}
}

func TestAmendOrderPostOnlyRejectsWithoutRemoving(t *testing.T) {
	eng := &PairEngine{
		PairID: "pair-1", Market: "BTC_USDT", State: StateReady, Book: orderbook.NewOrderBook(),
		LastProcessedCmdSeq: 1,
	}
	eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-1", Market: "BTC_USDT", OrderID: "ask-1", UserID: "seller",
		Side: orderbook.Sell, Type: "LIMIT", Price: fixed.MustParse("60000"), Quantity: fixed.MustParse("0.5"), OrderSequence: 1,
	}, 2)
	eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-1", Market: "BTC_USDT", OrderID: "bid-po", UserID: "buyer",
		Side: orderbook.Buy, Type: "LIMIT", TimeInForce: "POST_ONLY", Price: fixed.MustParse("59000"), Quantity: fixed.MustParse("1.0"), OrderSequence: 2,
	}, 3)

	events := eng.HandleAmendOrder(message.AmendOrderCommand{
		TradingPairID: "pair-1", Market: "BTC_USDT", OrderID: "bid-po", UserID: "buyer",
		Price: fixed.MustParse("60000"), PreLockedDelta: "1000", OrderSequence: 3,
	}, 4)
	if len(events) != 1 || events[0].MessageType != "AmendOrderRejected" {
		t.Fatalf("expected AmendOrderRejected, got %+v", events)
	}
	if events[0].Payload.(AmendOrderRejectedPayload).ReasonCode != "POST_ONLY_WOULD_TAKE" {
		t.Fatalf("unexpected reject reason: %+v", events[0].Payload)
	}
	if eng.Book.ActiveOrders["bid-po"].Price.Cmp(fixed.MustParse("59000")) != 0 {
		t.Fatalf("expected original bid-po still resting at 59000")
	}
}

func TestMarketRejectsUnsupportedTimeInForce(t *testing.T) {
	eng := &PairEngine{
		PairID:              "pair-1",
		Market:              "BTC_USDT",
		State:               StateReady,
		Book:                orderbook.NewOrderBook(),
		StepSize:            fixed.MustParse("0.01"),
		LastProcessedCmdSeq: 1,
	}
	eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-1",
		Market:        "BTC_USDT",
		OrderID:       "ask-1",
		UserID:        "seller-1",
		Side:          orderbook.Sell,
		Type:          "LIMIT",
		Price:         fixed.MustParse("100"),
		Quantity:      fixed.MustParse("1.0"),
		OrderSequence: 1,
	}, 2)

	events := eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID:  "pair-1",
		Market:         "BTC_USDT",
		OrderID:        "mkt-fok",
		UserID:         "buyer-1",
		Side:           orderbook.Buy,
		Type:           "MARKET",
		TimeInForce:    "FOK",
		Quantity:       fixed.MustParse("1.0"),
		MaxQuoteBudget: fixed.MustParse("50"),
		OrderSequence:  2,
	}, 3)

	if len(events) != 1 || events[0].MessageType != "OrderRejected" {
		t.Fatalf("expected OrderRejected for MARKET with FOK, got %+v", events)
	}
	if events[0].Payload.(OrderRejectedPayload).ReasonCode != "UNSUPPORTED_TIME_IN_FORCE" {
		t.Fatalf("unexpected reject reason: %+v", events[0].Payload)
	}
	if eng.Book.ActiveOrders["ask-1"].RemainingQuantity.Cmp(fixed.MustParse("1.0")) != 0 {
		t.Fatalf("rejected MARKET order must leave book untouched")
	}
}

func TestOpenMarketValidatesInitialSequenceZeroAndGap(t *testing.T) {
	engZero := &PairEngine{
		PairID: "pair-seq-0",
		Market: "BTC_USDT",
		State:  StateRecovering,
	}
	zeroEvents := engZero.HandleOpenMarket(message.OpenMarketCommand{
		TradingPairID: "pair-seq-0",
		Market:        "BTC_USDT",
	}, 0)
	if zeroEvents != nil || engZero.State != StateRecovering {
		t.Fatalf("expected cmdSeq=0 ignored and StateRecovering preserved, got events=%+v state=%s", zeroEvents, engZero.State)
	}

	engGap := &PairEngine{
		PairID: "pair-seq-gap",
		Market: "BTC_USDT",
		State:  StateRecovering,
	}
	gapEvents := engGap.HandleOpenMarket(message.OpenMarketCommand{
		TradingPairID: "pair-seq-gap",
		Market:        "BTC_USDT",
	}, 2)
	if len(gapEvents) != 1 || gapEvents[0].MessageType != "EngineFailed" {
		t.Fatalf("expected EngineFailed on initial OpenMarket gap, got %+v", gapEvents)
	}
	if gapEvents[0].Payload.(EngineFailedPayload).FailureCode != "COMMAND_SEQUENCE_GAP" {
		t.Fatalf("expected COMMAND_SEQUENCE_GAP, got %+v", gapEvents[0].Payload)
	}
	if engGap.State != StateFailed {
		t.Fatalf("expected StateFailed after initial gap, got %s", engGap.State)
	}
}

func TestOpenAndSuspendMarketRejectWhenStateFailed(t *testing.T) {
	eng := &PairEngine{
		PairID:              "pair-failed",
		Market:              "BTC_USDT",
		State:               StateFailed,
		LastProcessedCmdSeq: 1,
	}

	openFailed := eng.HandleOpenMarket(message.OpenMarketCommand{
		TradingPairID: "pair-failed",
		Market:        "BTC_USDT",
	}, 2)
	if len(openFailed) != 1 || openFailed[0].MessageType != "EngineFailed" {
		t.Fatalf("expected EngineFailed on OpenMarket while StateFailed, got %+v", openFailed)
	}
	if openFailed[0].Payload.(EngineFailedPayload).FailureCode != "ENGINE_IN_FAILED_STATE" || eng.State != StateFailed {
		t.Fatalf("expected ENGINE_IN_FAILED_STATE and StateFailed preserved, got %+v state=%s", openFailed[0].Payload, eng.State)
	}

	suspendFailed := eng.HandleSuspendMarket(message.SuspendMarketCommand{
		TradingPairID: "pair-failed",
		Market:        "BTC_USDT",
		Reason:        "ops pause",
	}, 3)
	if len(suspendFailed) != 1 || suspendFailed[0].MessageType != "EngineFailed" {
		t.Fatalf("expected EngineFailed on SuspendMarket while StateFailed, got %+v", suspendFailed)
	}
	if suspendFailed[0].Payload.(EngineFailedPayload).FailureCode != "ENGINE_IN_FAILED_STATE" || eng.State != StateFailed {
		t.Fatalf("expected ENGINE_IN_FAILED_STATE and StateFailed preserved on suspend, got %+v state=%s", suspendFailed[0].Payload, eng.State)
	}
}

func TestCancelOrderDoesNotPanicWhenSuspendedBeforeOpen(t *testing.T) {
	eng := &PairEngine{
		PairID: "pair-nil-book",
		Market: "BTC_USDT",
		State:  StateRecovering,
	}

	suspendEvents := eng.HandleSuspendMarket(message.SuspendMarketCommand{
		TradingPairID: "pair-nil-book",
		Market:        "BTC_USDT",
		Reason:        "maintenance before open",
	}, 1)
	if len(suspendEvents) != 1 || suspendEvents[0].MessageType != "MarketSuspended" {
		t.Fatalf("expected MarketSuspended event, got %+v", suspendEvents)
	}
	if eng.Book != nil {
		t.Fatalf("precondition failed: expected Book to be nil before OpenMarket")
	}

	cancelEvents := eng.HandleCancelOrder(message.CancelOrderCommand{
		TradingPairID: "pair-nil-book",
		Market:        "BTC_USDT",
		OrderID:       "missing-ord",
		UserID:        "u1",
	}, 2)
	if len(cancelEvents) != 1 || cancelEvents[0].MessageType != "CancelOrderRejected" {
		t.Fatalf("expected CancelOrderRejected without panic, got %+v", cancelEvents)
	}
	if cancelEvents[0].Payload.(CancelOrderRejectedPayload).ReasonCode != "ORDER_NOT_FOUND" {
		t.Fatalf("expected ORDER_NOT_FOUND reason, got %+v", cancelEvents[0].Payload)
	}
}


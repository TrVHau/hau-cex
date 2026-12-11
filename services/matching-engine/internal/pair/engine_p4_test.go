package pair

import (
	"testing"

	"github.com/TrVHau/hau-cex/services/matching-engine/internal/fixed"
	"github.com/TrVHau/hau-cex/services/matching-engine/internal/message"
	"github.com/TrVHau/hau-cex/services/matching-engine/internal/orderbook"
)

func openReadyTestPair() *PairEngine {
	eng := &PairEngine{
		PairID: "pair-p4",
		Market: "BTC_USDT",
		State:  StateRecovering,
	}
	eng.HandleOpenMarket(message.OpenMarketCommand{
		TradingPairID: "pair-p4",
		Market:        "BTC_USDT",
		StepSize:      fixed.MustParse("0.00001"),
	}, 1)
	return eng
}

func TestOcoLimitFillCancelsPairedStopOrder(t *testing.T) {
	eng := openReadyTestPair()

	events := eng.HandlePlaceOco(message.PlaceOcoCommand{
		TradingPairID:      "pair-p4",
		Market:             "BTC_USDT",
		OcoGroupID:         "oco-1",
		UserID:             "seller-1",
		Side:               orderbook.Sell,
		Quantity:           fixed.MustParse("1.0"),
		LimitOrderID:       "oco-limit-1",
		LimitPrice:         fixed.MustParse("70000"),
		LimitTimeInForce:   "GTC",
		LimitOrderSequence: 1,
		StopOrderID:        "oco-stop-1",
		StopPrice:          fixed.MustParse("58000"),
		StopLimitPrice:     fixed.MustParse("57500"),
		StopOrderSequence:  2,
	}, 2)

	var hasOpened, hasTriggerPending bool
	for _, ev := range events {
		if ev.MessageType == "OrderOpened" {
			hasOpened = true
		}
		if ev.MessageType == "OrderTriggerPending" {
			hasTriggerPending = true
		}
	}
	if !hasOpened || !hasTriggerPending {
		t.Fatalf("expected OrderOpened + OrderTriggerPending, got %+v", events)
	}

	// Buyer fills oco-limit-1 completely @ 70000
	fillEvents := eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-p4",
		Market:        "BTC_USDT",
		OrderID:       "buyer-1",
		UserID:        "buyer-u",
		Side:          orderbook.Buy,
		Type:          "LIMIT",
		Price:         fixed.MustParse("70000"),
		Quantity:      fixed.MustParse("1.0"),
		OrderSequence: 3,
	}, 3)

	var stopCancelled bool
	for _, ev := range fillEvents {
		if ev.MessageType == "OrderCancelled" {
			p := ev.Payload.(OrderCancelledPayload)
			if p.OrderID == "oco-stop-1" && p.ReasonCode == "OCO_PAIRED_FILLED" {
				stopCancelled = true
			}
		}
	}
	if !stopCancelled || len(eng.StopOrders) != 0 {
		t.Fatalf("expected paired stop order cancelled with OCO_PAIRED_FILLED; stopCancelled=%v remainingStopOrders=%d", stopCancelled, len(eng.StopOrders))
	}
}

func TestOcoPartialFillSyncsAndTriggersStopLeg(t *testing.T) {
	eng := openReadyTestPair()

	eng.HandlePlaceOco(message.PlaceOcoCommand{
		TradingPairID:      "pair-p4",
		Market:             "BTC_USDT",
		OcoGroupID:         "oco-2",
		UserID:             "seller-1",
		Side:               orderbook.Sell,
		Quantity:           fixed.MustParse("1.0"),
		LimitOrderID:       "oco-limit-2",
		LimitPrice:         fixed.MustParse("70000"),
		LimitTimeInForce:   "GTC",
		LimitOrderSequence: 1,
		StopOrderID:        "oco-stop-2",
		StopPrice:          fixed.MustParse("58000"),
		StopLimitPrice:     fixed.MustParse("57500"),
		StopOrderSequence:  2,
	}, 2)

	// Buyer partially fills 0.4 BTC of oco-limit-2 @ 70000
	eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-p4",
		Market:        "BTC_USDT",
		OrderID:       "partial-buy",
		UserID:        "buyer-u",
		Side:          orderbook.Buy,
		Type:          "LIMIT",
		Price:         fixed.MustParse("70000"),
		Quantity:      fixed.MustParse("0.4"),
		OrderSequence: 3,
	}, 3)

	if len(eng.StopOrders) != 1 || eng.StopOrders[0].RemainingQuantity.Cmp(fixed.MustParse("0.6")) != 0 {
		t.Fatalf("expected synced stop order remaining qty 0.6, got %+v", eng.StopOrders)
	}

	// Maker puts resting bid @ 58000 and another user hits it, triggering oco-stop-2
	eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-p4",
		Market:        "BTC_USDT",
		OrderID:       "bid-trigger-liq",
		UserID:        "buyer-2",
		Side:          orderbook.Buy,
		Type:          "LIMIT",
		Price:         fixed.MustParse("58000"),
		Quantity:      fixed.MustParse("1.0"),
		OrderSequence: 4,
	}, 4)

	trigEvents := eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-p4",
		Market:        "BTC_USDT",
		OrderID:       "market-push-down",
		UserID:        "seller-2",
		Side:          orderbook.Sell,
		Type:          "LIMIT",
		Price:         fixed.MustParse("58000"),
		Quantity:      fixed.MustParse("0.2"),
		OrderSequence: 5,
	}, 5)

	var limitCancelledIdx, stopTriggeredIdx int = -1, -1
	var syncedTriggeredQty string
	seenMatchIDs := make(map[string]struct{})
	tradeCount := 0
	for idx, ev := range trigEvents {
		if ev.MessageType == "TradeCreated" {
			p := ev.Payload.(TradeCreatedPayload)
			if _, dup := seenMatchIDs[p.EngineMatchID]; dup {
				t.Fatalf("duplicate EngineMatchID %s across cascaded trigger", p.EngineMatchID)
			}
			seenMatchIDs[p.EngineMatchID] = struct{}{}
			tradeCount++
		}
		if ev.MessageType == "OrderCancelled" {
			p := ev.Payload.(OrderCancelledPayload)
			if p.OrderID == "oco-limit-2" && p.ReasonCode == "OCO_STOP_TRIGGERED" {
				limitCancelledIdx = idx
			}
		}
		if ev.MessageType == "OrderTriggered" {
			p := ev.Payload.(OrderTriggeredPayload)
			if p.OrderID == "oco-stop-2" {
				stopTriggeredIdx = idx
				syncedTriggeredQty = p.SynchronizedQuantity
			}
		}
	}
	if tradeCount != 2 {
		t.Fatalf("expected 2 unique TradeCreated events (triggering trade + triggered stop fill), got %d", tradeCount)
	}

	if limitCancelledIdx < 0 || stopTriggeredIdx < 0 || limitCancelledIdx > stopTriggeredIdx {
		t.Fatalf("expected limit cancelled before stop triggered, got limitIdx=%d stopIdx=%d", limitCancelledIdx, stopTriggeredIdx)
	}
	if syncedTriggeredQty != fixed.MustParse("0.6").String() {
		t.Fatalf("expected synchronized qty 0.6, got %s", syncedTriggeredQty)
	}
	if _, stillOnBook := eng.Book.ActiveOrders["oco-limit-2"]; stillOnBook {
		t.Fatalf("expected oco-limit-2 removed from book after stop triggered")
	}
}

func TestOcoCancelViaStopLegCancelsLimitFirst(t *testing.T) {
	eng := openReadyTestPair()

	eng.HandlePlaceOco(message.PlaceOcoCommand{
		TradingPairID:      "pair-p4",
		Market:             "BTC_USDT",
		OcoGroupID:         "oco-3",
		UserID:             "seller-1",
		Side:               orderbook.Sell,
		Quantity:           fixed.MustParse("0.5"),
		LimitOrderID:       "oco-limit-3",
		LimitPrice:         fixed.MustParse("70000"),
		LimitTimeInForce:   "GTC",
		LimitOrderSequence: 1,
		StopOrderID:        "oco-stop-3",
		StopPrice:          fixed.MustParse("58000"),
		StopLimitPrice:     fixed.MustParse("57500"),
		StopOrderSequence:  2,
	}, 2)

	cancelEvents := eng.HandleCancelOrder(message.CancelOrderCommand{
		TradingPairID: "pair-p4",
		Market:        "BTC_USDT",
		OrderID:       "oco-stop-3",
		UserID:        "seller-1",
		RequestedBy:   "USER",
	}, 3)

	if len(cancelEvents) < 2 {
		t.Fatalf("expected at least 2 cancellation events, got %+v", cancelEvents)
	}
	first := cancelEvents[0].Payload.(OrderCancelledPayload)
	second := cancelEvents[1].Payload.(OrderCancelledPayload)
	if first.OrderID != "oco-limit-3" || first.ReasonCode != "OCO_CANCELLED" {
		t.Fatalf("expected oco-limit-3 cancelled first with OCO_CANCELLED, got %+v", first)
	}
	if second.OrderID != "oco-stop-3" {
		t.Fatalf("expected oco-stop-3 cancelled second, got %+v", second)
	}
}

func TestTrailingStopSellRatchetsPeakAndTriggersOnPullback(t *testing.T) {
	eng := openReadyTestPair()

	// Seed resting buy liquidity across price levels to trigger trades & absorb triggered market sell
	eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-p4",
		Market:        "BTC_USDT",
		OrderID:       "bid-deep",
		UserID:        "buyer-liq",
		Side:          orderbook.Buy,
		Type:          "LIMIT",
		Price:         fixed.MustParse("62000"),
		Quantity:      fixed.MustParse("2.0"),
		OrderSequence: 1,
	}, 2)

	// Place SELL trailing stop: activationPrice=64000, callbackRate=5% (triggers at 5% below peak)
	pending := eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID:   "pair-p4",
		Market:          "BTC_USDT",
		OrderID:         "trail-sell-1",
		UserID:          "seller-trail",
		Side:            orderbook.Sell,
		Type:            "TRAILING_STOP",
		Quantity:        fixed.MustParse("0.5"),
		CallbackRate:    fixed.MustParse("5"),
		ActivationPrice: fixed.MustParse("64000"),
		OrderSequence:   2,
	}, 3)
	if len(pending) != 1 || pending[0].MessageType != "OrderTriggerPending" {
		t.Fatalf("expected OrderTriggerPending, got %+v", pending)
	}

	// Execute trade @ 66000 (activates trailing stop & sets peak = 66000, stop = 62700)
	eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-p4",
		Market:        "BTC_USDT",
		OrderID:       "ask-66000",
		UserID:        "maker-s",
		Side:          orderbook.Sell,
		Type:          "LIMIT",
		Price:         fixed.MustParse("66000"),
		Quantity:      fixed.MustParse("0.1"),
		OrderSequence: 3,
	}, 4)
	eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-p4",
		Market:        "BTC_USDT",
		OrderID:       "buy-66000",
		UserID:        "taker-b",
		Side:          orderbook.Buy,
		Type:          "LIMIT",
		Price:         fixed.MustParse("66000"),
		Quantity:      fixed.MustParse("0.1"),
		OrderSequence: 4,
	}, 5)

	if len(eng.StopOrders) != 1 || eng.StopOrders[0].TrailingExtremePrice.Cmp(fixed.MustParse("66000")) != 0 {
		t.Fatalf("expected trailing peak 66000, got %+v", eng.StopOrders)
	}

	// Trade @ 63500 (3.78% pullback < 5%) -> should NOT trigger yet
	eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-p4",
		Market:        "BTC_USDT",
		OrderID:       "ask-63500",
		UserID:        "maker-s",
		Side:          orderbook.Sell,
		Type:          "LIMIT",
		Price:         fixed.MustParse("63500"),
		Quantity:      fixed.MustParse("0.1"),
		OrderSequence: 5,
	}, 6)
	noTrig := eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-p4",
		Market:        "BTC_USDT",
		OrderID:       "buy-63500",
		UserID:        "taker-b",
		Side:          orderbook.Buy,
		Type:          "LIMIT",
		Price:         fixed.MustParse("63500"),
		Quantity:      fixed.MustParse("0.1"),
		OrderSequence: 6,
	}, 7)
	for _, ev := range noTrig {
		if ev.MessageType == "OrderTriggered" {
			t.Fatalf("did not expect trigger at 63500 above 62700 threshold")
		}
	}

	// Trade @ 62500 (< 62700) -> MUST trigger trail-sell-1 and match against bid-deep @ 62000
	eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-p4",
		Market:        "BTC_USDT",
		OrderID:       "ask-62500",
		UserID:        "maker-s",
		Side:          orderbook.Sell,
		Type:          "LIMIT",
		Price:         fixed.MustParse("62500"),
		Quantity:      fixed.MustParse("0.1"),
		OrderSequence: 7,
	}, 8)
	trigEvents := eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-p4",
		Market:        "BTC_USDT",
		OrderID:       "buy-62500",
		UserID:        "taker-b",
		Side:          orderbook.Buy,
		Type:          "LIMIT",
		Price:         fixed.MustParse("62500"),
		Quantity:      fixed.MustParse("0.1"),
		OrderSequence: 8,
	}, 9)

	var triggered, trailMatched bool
	for _, ev := range trigEvents {
		if ev.MessageType == "OrderTriggered" {
			p := ev.Payload.(OrderTriggeredPayload)
			if p.OrderID == "trail-sell-1" && p.TrailingExtremePrice == fixed.MustParse("66000").String() {
				triggered = true
			}
		}
		if ev.MessageType == "TradeCreated" {
			p := ev.Payload.(TradeCreatedPayload)
			if p.SellOrderID == "trail-sell-1" {
				trailMatched = true
			}
		}
	}
	if !triggered || !trailMatched || len(eng.StopOrders) != 0 {
		t.Fatalf("expected trailing stop trigger + fill; triggered=%v matched=%v remaining=%d", triggered, trailMatched, len(eng.StopOrders))
	}
}

func TestTrailingStopBuyReboundTriggersAndMatches(t *testing.T) {
	eng := openReadyTestPair()

	// Seed initial trade @ 62000 so market reference exists, and rest ask @ 60000 for later fill
	eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-p4",
		Market:        "BTC_USDT",
		OrderID:       "ask-62000",
		UserID:        "maker-s",
		Side:          orderbook.Sell,
		Type:          "LIMIT",
		Price:         fixed.MustParse("62000"),
		Quantity:      fixed.MustParse("0.1"),
		OrderSequence: 1,
	}, 2)
	eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-p4",
		Market:        "BTC_USDT",
		OrderID:       "buy-62000",
		UserID:        "taker-b",
		Side:          orderbook.Buy,
		Type:          "LIMIT",
		Price:         fixed.MustParse("62000"),
		Quantity:      fixed.MustParse("0.1"),
		OrderSequence: 2,
	}, 3)

	// Place BUY TRAILING_STOP with 5% rebound (no ActivationPrice -> activates on next trade)
	placeEvents := eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID:      "pair-p4",
		Market:             "BTC_USDT",
		OrderID:            "trail-buy-1",
		UserID:             "trail-u",
		Side:               orderbook.Buy,
		Type:               "TRAILING_STOP",
		Price:              fixed.MustParse("60000"),
		Quantity:        fixed.MustParse("0.2"),
		CallbackRate:    fixed.MustParse("5"),
		OrderSequence:   3,
	}, 4)
	if len(placeEvents) != 1 || placeEvents[0].MessageType != "OrderTriggerPending" {
		t.Fatalf("expected OrderTriggerPending, got %+v", placeEvents)
	}

	// Price falls to 50000 -> lowest=50000, stopPrice = 50000 * 1.05 = 52500
	eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-p4",
		Market:        "BTC_USDT",
		OrderID:       "ask-50000",
		UserID:        "maker-s",
		Side:          orderbook.Sell,
		Type:          "LIMIT",
		Price:         fixed.MustParse("50000"),
		Quantity:      fixed.MustParse("0.1"),
		OrderSequence: 4,
	}, 5)
	eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-p4",
		Market:        "BTC_USDT",
		OrderID:       "buy-50000",
		UserID:        "taker-b",
		Side:          orderbook.Buy,
		Type:          "LIMIT",
		Price:         fixed.MustParse("50000"),
		Quantity:      fixed.MustParse("0.1"),
		OrderSequence: 5,
	}, 6)

	if len(eng.StopOrders) != 1 || eng.StopOrders[0].TrailingExtremePrice.Cmp(fixed.MustParse("50000")) != 0 {
		t.Fatalf("expected lowest=50000, got %+v", eng.StopOrders)
	}
	if eng.StopOrders[0].StopPrice.Cmp(fixed.MustParse("52500")) != 0 {
		t.Fatalf("expected stopPrice=52500, got %s", eng.StopOrders[0].StopPrice.String())
	}

	// Rest ask @ 53000 (1.0 BTC) -> rebound trade @ 53000 >= 52500 triggers trail-buy-1 and matches
	eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-p4",
		Market:        "BTC_USDT",
		OrderID:       "ask-53000",
		UserID:        "maker-s",
		Side:          orderbook.Sell,
		Type:          "LIMIT",
		Price:         fixed.MustParse("53000"),
		Quantity:      fixed.MustParse("1.0"),
		OrderSequence: 6,
	}, 7)
	reboundEvents := eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-p4",
		Market:        "BTC_USDT",
		OrderID:       "buy-53000",
		UserID:        "taker-b",
		Side:          orderbook.Buy,
		Type:          "LIMIT",
		Price:         fixed.MustParse("53000"),
		Quantity:      fixed.MustParse("0.1"),
		OrderSequence: 7,
	}, 8)

	var triggered, matched bool
	for _, ev := range reboundEvents {
		if ev.MessageType == "OrderTriggered" {
			p := ev.Payload.(OrderTriggeredPayload)
			if p.OrderID == "trail-buy-1" && p.TrailingExtremePrice == fixed.MustParse("50000").String() {
				triggered = true
			}
		}
		if ev.MessageType == "TradeCreated" {
			p := ev.Payload.(TradeCreatedPayload)
			if p.BuyOrderID == "trail-buy-1" {
				matched = true
			}
		}
	}
	if !triggered || !matched || len(eng.StopOrders) != 0 {
		t.Fatalf("expected BUY trailing stop trigger + fill; triggered=%v matched=%v remaining=%d", triggered, matched, len(eng.StopOrders))
	}
}

func TestRejectedCommandsAdvanceCmdSeqNoGap(t *testing.T) {
	eng := openReadyTestPair()

	cancelRej := eng.HandleCancelOrder(message.CancelOrderCommand{
		TradingPairID: "pair-p4",
		Market:        "BTC_USDT",
		OrderID:       "missing-order",
		UserID:        "u1",
	}, 2)
	if len(cancelRej) != 1 || cancelRej[0].MessageType != "CancelOrderRejected" {
		t.Fatalf("expected CancelOrderRejected, got %+v", cancelRej)
	}
	if eng.LastProcessedCmdSeq != 2 {
		t.Fatalf("expected LastProcessedCmdSeq=2, got %d", eng.LastProcessedCmdSeq)
	}

	eng.HandleSuspendMarket(message.SuspendMarketCommand{
		TradingPairID: "pair-p4",
		Market:        "BTC_USDT",
		Reason:        "maintenance",
	}, 3)

	placeRej := eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-p4",
		Market:        "BTC_USDT",
		OrderID:       "ord-susp",
		UserID:        "u1",
		Side:          orderbook.Buy,
		Type:          "LIMIT",
		Price:         fixed.MustParse("50000"),
		Quantity:      fixed.MustParse("0.1"),
		OrderSequence: 1,
	}, 4)
	if len(placeRej) != 1 || placeRej[0].MessageType != "OrderRejected" || eng.LastProcessedCmdSeq != 4 {
		t.Fatalf("expected OrderRejected advancing cmdSeq=4, got %+v seq=%d", placeRej, eng.LastProcessedCmdSeq)
	}

	ocoRej := eng.HandlePlaceOco(message.PlaceOcoCommand{
		TradingPairID:      "pair-p4",
		Market:             "BTC_USDT",
		OcoGroupID:         "oco-susp",
		UserID:             "u1",
		Side:               orderbook.Sell,
		Quantity:           fixed.MustParse("0.1"),
		LimitOrderID:       "oco-l-susp",
		LimitPrice:         fixed.MustParse("60000"),
		LimitOrderSequence: 2,
		StopOrderID:        "oco-s-susp",
		StopPrice:          fixed.MustParse("48000"),
		StopLimitPrice:     fixed.MustParse("47500"),
		StopOrderSequence:  3,
	}, 5)
	if len(ocoRej) != 2 || eng.LastProcessedCmdSeq != 5 {
		t.Fatalf("expected 2 OCO OrderRejected advancing cmdSeq=5, got %+v seq=%d", ocoRej, eng.LastProcessedCmdSeq)
	}

	reopen := eng.HandleOpenMarket(message.OpenMarketCommand{
		TradingPairID: "pair-p4",
		Market:        "BTC_USDT",
		StepSize:      fixed.MustParse("0.00001"),
	}, 6)
	if len(reopen) != 1 || reopen[0].MessageType != "MarketOpened" || eng.State != StateReady {
		t.Fatalf("expected clean MarketOpened at seq=6 without COMMAND_SEQUENCE_GAP, got %+v state=%s", reopen, eng.State)
	}
}

func TestOcoStpCancelsPairedStopOrder(t *testing.T) {
	eng := openReadyTestPair()

	eng.HandlePlaceOco(message.PlaceOcoCommand{
		TradingPairID:      "pair-p4",
		Market:             "BTC_USDT",
		OcoGroupID:         "oco-stp",
		UserID:             "u1",
		Side:               orderbook.Sell,
		Quantity:           fixed.MustParse("0.5"),
		LimitOrderID:       "oco-stp-limit",
		LimitPrice:         fixed.MustParse("65000"),
		LimitTimeInForce:   "GTC",
		LimitOrderSequence: 1,
		StopOrderID:        "oco-stp-stop",
		StopPrice:          fixed.MustParse("50000"),
		StopLimitPrice:     fixed.MustParse("49500"),
		StopOrderSequence:  2,
	}, 2)

	stpEvents := eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-p4",
		Market:        "BTC_USDT",
		OrderID:       "self-buy",
		UserID:        "u1",
		Side:          orderbook.Buy,
		Type:          "LIMIT",
		Price:         fixed.MustParse("65000"),
		Quantity:      fixed.MustParse("0.5"),
		OrderSequence: 3,
	}, 3)

	var limitStpCancelled, stopPairedCancelled bool
	for _, ev := range stpEvents {
		if ev.MessageType == "OrderCancelled" {
			p := ev.Payload.(OrderCancelledPayload)
			if p.OrderID == "oco-stp-limit" && p.ReasonCode == "SELF_TRADE_PREVENTION" {
				limitStpCancelled = true
			}
			if p.OrderID == "oco-stp-stop" && p.ReasonCode == "OCO_PAIRED_CANCELLED" {
				stopPairedCancelled = true
			}
		}
	}
	if !limitStpCancelled || !stopPairedCancelled || len(eng.StopOrders) != 0 {
		t.Fatalf("expected both OCO legs cancelled on STP; limit=%v stop=%v remaining=%d", limitStpCancelled, stopPairedCancelled, len(eng.StopOrders))
	}
}

func TestBookLevelsBidsDescendingAsksAscending(t *testing.T) {
	eng := openReadyTestPair()

	eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-p4",
		Market:        "BTC_USDT",
		OrderID:       "bid-low",
		UserID:        "b1",
		Side:          orderbook.Buy,
		Type:          "LIMIT",
		Price:         fixed.MustParse("1000"),
		Quantity:      fixed.MustParse("1.0"),
		OrderSequence: 1,
	}, 2)
	eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-p4",
		Market:        "BTC_USDT",
		OrderID:       "bid-high",
		UserID:        "b2",
		Side:          orderbook.Buy,
		Type:          "LIMIT",
		Price:         fixed.MustParse("60000"),
		Quantity:      fixed.MustParse("1.0"),
		OrderSequence: 2,
	}, 3)
	eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-p4",
		Market:        "BTC_USDT",
		OrderID:       "ask-high",
		UserID:        "s1",
		Side:          orderbook.Sell,
		Type:          "LIMIT",
		Price:         fixed.MustParse("70000"),
		Quantity:      fixed.MustParse("1.0"),
		OrderSequence: 3,
	}, 4)
	events := eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-p4",
		Market:        "BTC_USDT",
		OrderID:       "ask-low",
		UserID:        "s2",
		Side:          orderbook.Sell,
		Type:          "LIMIT",
		Price:         fixed.MustParse("65000"),
		Quantity:      fixed.MustParse("1.0"),
		OrderSequence: 4,
	}, 5)

	var book OrderBookChangedPayload
	for _, ev := range events {
		if ev.MessageType == "OrderBookChanged" {
			book = ev.Payload.(OrderBookChangedPayload)
		}
	}
	if len(book.Bids) != 2 || book.Bids[0][0] != fixed.MustParse("60000").String() {
		t.Fatalf("expected Bids sorted descending (60000 first), got %+v", book.Bids)
	}
	if len(book.Asks) != 2 || book.Asks[0][0] != fixed.MustParse("65000").String() {
		t.Fatalf("expected Asks sorted ascending (65000 first), got %+v", book.Asks)
	}
}

func TestPlaceOcoImmediatePartialFillEmitsTriggerPendingBeforeTrade(t *testing.T) {
	eng := openReadyTestPair()

	eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-p4",
		Market:        "BTC_USDT",
		OrderID:       "bid-part",
		UserID:        "buyer-1",
		Side:          orderbook.Buy,
		Type:          "LIMIT",
		Price:         fixed.MustParse("60000"),
		Quantity:      fixed.MustParse("0.4"),
		OrderSequence: 1,
	}, 2)

	events := eng.HandlePlaceOco(message.PlaceOcoCommand{
		TradingPairID:      "pair-p4",
		Market:             "BTC_USDT",
		OcoGroupID:         "oco-imm",
		UserID:             "seller-1",
		Side:               orderbook.Sell,
		Quantity:           fixed.MustParse("1.0"),
		LimitOrderID:       "oco-imm-limit",
		LimitPrice:         fixed.MustParse("60000"),
		LimitTimeInForce:   "GTC",
		LimitOrderSequence: 2,
		StopOrderID:        "oco-imm-stop",
		StopPrice:          fixed.MustParse("55000"),
		StopLimitPrice:     fixed.MustParse("54500"),
		StopOrderSequence:  3,
	}, 3)

	tpIdx, tradeIdx := -1, -1
	for idx, ev := range events {
		if ev.MessageType == "OrderTriggerPending" {
			tpIdx = idx
		}
		if ev.MessageType == "TradeCreated" {
			tradeIdx = idx
		}
	}
	if tpIdx < 0 || tradeIdx < 0 || tpIdx > tradeIdx {
		t.Fatalf("expected OrderTriggerPending before TradeCreated on immediate partial OCO fill, got tpIdx=%d tradeIdx=%d", tpIdx, tradeIdx)
	}
	if len(eng.StopOrders) != 1 || eng.StopOrders[0].RemainingQuantity.Cmp(fixed.MustParse("0.6")) != 0 {
		t.Fatalf("expected resting stop qty 0.6, got %+v", eng.StopOrders)
	}
}

func TestTrailingStopEvaluatedBeforeEarlierStopCascadeOverwritesPrice(t *testing.T) {
	eng := openReadyTestPair()

	// Resting bid @ 58500 for both stops to interact cleanly
	eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-p4",
		Market:        "BTC_USDT",
		OrderID:       "bid-58500",
		UserID:        "maker-b",
		Side:          orderbook.Buy,
		Type:          "LIMIT",
		Price:         fixed.MustParse("58500"),
		Quantity:      fixed.MustParse("2.0"),
		OrderSequence: 1,
	}, 2)

	// First stop order: STOP_LIMIT SELL stopPrice=62000 limit=58500
	eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-p4",
		Market:        "BTC_USDT",
		OrderID:       "stop-first",
		UserID:        "s1",
		Side:          orderbook.Sell,
		Type:          "STOP_LIMIT",
		StopPrice:     fixed.MustParse("62000"),
		Price:         fixed.MustParse("58500"),
		Quantity:      fixed.MustParse("0.5"),
		OrderSequence: 2,
	}, 3)

	// Second stop order: TRAILING_STOP SELL activationPrice=62000 callbackRate=5%
	eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID:   "pair-p4",
		Market:          "BTC_USDT",
		OrderID:         "trail-second",
		UserID:          "s2",
		Side:            orderbook.Sell,
		Type:            "TRAILING_STOP",
		Quantity:        fixed.MustParse("0.2"),
		CallbackRate:    fixed.MustParse("5"),
		ActivationPrice: fixed.MustParse("62000"),
		OrderSequence:   3,
	}, 4)

	// Trade executes @ 62000: triggers stop-first -> fills @ 58500 -> updates LastTradePrice=58500 -> trail-second MUST also activate @ 62000 and trigger @ 58500 <= 58900
	eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-p4",
		Market:        "BTC_USDT",
		OrderID:       "ask-62000",
		UserID:        "s3",
		Side:          orderbook.Sell,
		Type:          "LIMIT",
		Price:         fixed.MustParse("62000"),
		Quantity:      fixed.MustParse("0.1"),
		OrderSequence: 4,
	}, 5)
	trigEvents := eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-p4",
		Market:        "BTC_USDT",
		OrderID:       "buy-62000",
		UserID:        "b3",
		Side:          orderbook.Buy,
		Type:          "LIMIT",
		Price:         fixed.MustParse("62000"),
		Quantity:      fixed.MustParse("0.1"),
		OrderSequence: 5,
	}, 6)

	var trailTriggered bool
	for _, ev := range trigEvents {
		if ev.MessageType == "OrderTriggered" {
			p := ev.Payload.(OrderTriggeredPayload)
			if p.OrderID == "trail-second" && p.TrailingExtremePrice == fixed.MustParse("62000").String() {
				trailTriggered = true
			}
		}
	}
	if !trailTriggered || len(eng.StopOrders) != 0 {
		t.Fatalf("expected trail-second to activate at 62000 and trigger at 58500; triggered=%v remaining=%d", trailTriggered, len(eng.StopOrders))
	}
}

func TestOcoStopInReadyQueueCancelledWhenEarlierStopFillsPairedLimit(t *testing.T) {
	eng := openReadyTestPair()

	// Establish LastTradePrice = 50000
	eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-p4",
		Market:        "BTC_USDT",
		OrderID:       "init-buy",
		UserID:        "u-init-b",
		Side:          orderbook.Buy,
		Type:          "LIMIT",
		Price:         fixed.MustParse("50000"),
		Quantity:      fixed.MustParse("0.1"),
		OrderSequence: 1,
	}, 2)
	eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-p4",
		Market:        "BTC_USDT",
		OrderID:       "init-sell",
		UserID:        "u-init-s",
		Side:          orderbook.Sell,
		Type:          "LIMIT",
		Price:         fixed.MustParse("50000"),
		Quantity:      fixed.MustParse("0.1"),
		OrderSequence: 2,
	}, 3)

	// Counterparty bid @ 51500 that would only fill if oco-stp mistakenly triggered
	eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-p4",
		Market:        "BTC_USDT",
		OrderID:       "bid-51500",
		UserID:        "u3",
		Side:          orderbook.Buy,
		Type:          "LIMIT",
		Price:         fixed.MustParse("51500"),
		Quantity:      fixed.MustParse("1.0"),
		OrderSequence: 3,
	}, 4)

	// Earlier BUY stop @ 52000 (>= 52000) will sweep oco-lim @ 54000 when triggered
	eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-p4",
		Market:        "BTC_USDT",
		OrderID:       "stop-1",
		UserID:        "u1",
		Side:          orderbook.Buy,
		Type:          "STOP_LIMIT",
		Price:         fixed.MustParse("55000"),
		StopPrice:     fixed.MustParse("52000"),
		Quantity:      fixed.MustParse("1.0"),
		OrderSequence: 4,
	}, 5)

	// SELL OCO whose stop leg also sits at 52000 (TriggerGTE vs LastTradePrice 50000)
	eng.HandlePlaceOco(message.PlaceOcoCommand{
		TradingPairID:      "pair-p4",
		Market:             "BTC_USDT",
		OcoGroupID:         "oco-queue",
		UserID:             "u2",
		Side:               orderbook.Sell,
		Quantity:           fixed.MustParse("1.0"),
		LimitOrderID:       "oco-lim",
		LimitPrice:         fixed.MustParse("54000"),
		LimitTimeInForce:   "GTC",
		LimitOrderSequence: 5,
		StopOrderID:        "oco-stp",
		StopPrice:          fixed.MustParse("52000"),
		StopLimitPrice:     fixed.MustParse("51500"),
		StopOrderSequence:  6,
	}, 6)

	// Print @ 52000 triggers both stop-1 and oco-stp into triggeringQueue simultaneously
	eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-p4",
		Market:        "BTC_USDT",
		OrderID:       "trig-ask",
		UserID:        "u6",
		Side:          orderbook.Sell,
		Type:          "LIMIT",
		Price:         fixed.MustParse("52000"),
		Quantity:      fixed.MustParse("0.1"),
		OrderSequence: 7,
	}, 7)
	cascadeEvents := eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-p4",
		Market:        "BTC_USDT",
		OrderID:       "trig-bid",
		UserID:        "u7",
		Side:          orderbook.Buy,
		Type:          "LIMIT",
		Price:         fixed.MustParse("52000"),
		Quantity:      fixed.MustParse("0.1"),
		OrderSequence: 8,
	}, 8)

	var ocoStopTriggered, ocoStopCancelled bool
	for _, ev := range cascadeEvents {
		if ev.MessageType == "OrderTriggered" {
			if p, ok := ev.Payload.(OrderTriggeredPayload); ok && p.OrderID == "oco-stp" {
				ocoStopTriggered = true
			}
		}
		if ev.MessageType == "OrderCancelled" {
			if p, ok := ev.Payload.(OrderCancelledPayload); ok && p.OrderID == "oco-stp" && p.ReasonCode == "OCO_PAIRED_FILLED" {
				ocoStopCancelled = true
			}
		}
	}
	if ocoStopTriggered {
		t.Fatalf("expected oco-stp not to trigger after stop-1 filled oco-lim")
	}
	if !ocoStopCancelled {
		t.Fatalf("expected oco-stp in triggering queue to emit OCO_PAIRED_FILLED cancellation")
	}
	bidResting := eng.Book.ActiveOrders["bid-51500"]
	if bidResting == nil || bidResting.RemainingQuantity.Cmp(fixed.MustParse("1.0")) != 0 {
		t.Fatalf("expected bid-51500 to remain untouched at 1.0, got %+v", bidResting)
	}
	if len(eng.StopOrders) != 0 {
		t.Fatalf("expected no remaining stop orders, got %d", len(eng.StopOrders))
	}
}

func TestPlaceOcoImmediatePartialFillResolvesStopDirectionAgainstTradePrice(t *testing.T) {
	eng := openReadyTestPair()

	// Stale LastTradePrice = 49000
	eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-p4",
		Market:        "BTC_USDT",
		OrderID:       "stale-buy",
		UserID:        "u1",
		Side:          orderbook.Buy,
		Type:          "LIMIT",
		Price:         fixed.MustParse("49000"),
		Quantity:      fixed.MustParse("0.1"),
		OrderSequence: 1,
	}, 2)
	eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-p4",
		Market:        "BTC_USDT",
		OrderID:       "stale-sell",
		UserID:        "u2",
		Side:          orderbook.Sell,
		Type:          "LIMIT",
		Price:         fixed.MustParse("49000"),
		Quantity:      fixed.MustParse("0.1"),
		OrderSequence: 2,
	}, 3)

	// Resting high bid @ 52000 causes immediate partial fill above stopPrice (50000)
	eng.HandlePlaceOrder(message.PlaceOrderCommand{
		TradingPairID: "pair-p4",
		Market:        "BTC_USDT",
		OrderID:       "high-bid",
		UserID:        "u3",
		Side:          orderbook.Buy,
		Type:          "LIMIT",
		Price:         fixed.MustParse("52000"),
		Quantity:      fixed.MustParse("0.4"),
		OrderSequence: 3,
	}, 4)

	events := eng.HandlePlaceOco(message.PlaceOcoCommand{
		TradingPairID:      "pair-p4",
		Market:             "BTC_USDT",
		OcoGroupID:         "oco-stale",
		UserID:             "seller-1",
		Side:               orderbook.Sell,
		Quantity:           fixed.MustParse("1.0"),
		LimitOrderID:       "oco-stale-lim",
		LimitPrice:         fixed.MustParse("51500"),
		LimitTimeInForce:   "GTC",
		LimitOrderSequence: 4,
		StopOrderID:        "oco-stale-stp",
		StopPrice:          fixed.MustParse("50000"),
		StopLimitPrice:     fixed.MustParse("49500"),
		StopOrderSequence:  5,
	}, 5)

	for _, ev := range events {
		if ev.MessageType == "OrderTriggered" || ev.MessageType == "OrderCancelled" {
			t.Fatalf("did not expect self-trigger/cancel event on immediate partial fill, got %+v", ev)
		}
	}
	if len(eng.StopOrders) != 1 || eng.StopOrders[0].TriggerDirection != orderbook.TriggerLTE {
		t.Fatalf("expected TriggerLTE stop leg resting (len=%d), got %+v", len(eng.StopOrders), eng.StopOrders)
	}
	rested := eng.Book.ActiveOrders["oco-stale-lim"]
	if rested == nil || rested.RemainingQuantity.Cmp(fixed.MustParse("0.6")) != 0 {
		t.Fatalf("expected rested oco-stale-lim with 0.6 remaining, got %+v", rested)
	}
}

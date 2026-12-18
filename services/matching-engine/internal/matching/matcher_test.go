package matching

import (
	"testing"

	"github.com/TrVHau/hau-cex/services/matching-engine/internal/fixed"
	"github.com/TrVHau/hau-cex/services/matching-engine/internal/orderbook"
)

func seedAskOrder(book *orderbook.OrderBook, id, userID, price, qty string) {
	book.AddOrder(&orderbook.Order{
		OrderID:           id,
		UserID:            userID,
		TradingPairID:     "pair-1",
		Side:              orderbook.Sell,
		Type:              orderbook.TypeLimit,
		TimeInForce:       orderbook.TifGTC,
		Price:             fixed.MustParse(price),
		OriginalQuantity:  fixed.MustParse(qty),
		RemainingQuantity: fixed.MustParse(qty),
	})
}

func TestFokMarketBuyRejectsWhenMaxQuoteBudgetInsufficientDespiteAskQty(t *testing.T) {
	book := orderbook.NewOrderBook()
	seedAskOrder(book, "ask-1", "seller-1", "100", "2.0")

	res := Match(book, &orderbook.Order{
		OrderID:           "mkt-fok-budget-short",
		UserID:            "buyer-1",
		TradingPairID:     "pair-1",
		Side:              orderbook.Buy,
		Type:              orderbook.TypeMarket,
		TimeInForce:       orderbook.TifFOK,
		OriginalQuantity:  fixed.MustParse("1.0"),
		RemainingQuantity: fixed.MustParse("1.0"),
		MaxQuoteBudget:    fixed.MustParse("50"),
		StepSize:          fixed.MustParse("0.01"),
	})

	if res.RejectCode != "FOK_INSUFFICIENT_LIQUIDITY" || len(res.Trades) != 0 {
		t.Fatalf("expected FOK_INSUFFICIENT_LIQUIDITY without partial fill, got %+v", res)
	}
	if book.ActiveOrders["ask-1"].RemainingQuantity.Cmp(fixed.MustParse("2.0")) != 0 {
		t.Fatalf("expected resting ask untouched after FOK reject")
	}
}

func TestFokMarketBuyQuoteBudgetModeUsesBudgetInsteadOfUpperQty(t *testing.T) {
	book := orderbook.NewOrderBook()
	seedAskOrder(book, "ask-1", "seller-1", "100", "1.0")

	// upperQty = 2.0 (> ask qty 1.0), yet budget 100 USDT can be 100% spent at 100
	res := Match(book, &orderbook.Order{
		OrderID:           "mkt-fok-qbm-ok",
		UserID:            "buyer-1",
		TradingPairID:     "pair-1",
		Side:              orderbook.Buy,
		Type:              orderbook.TypeMarket,
		TimeInForce:       orderbook.TifFOK,
		OriginalQuantity:  fixed.MustParse("2.0"),
		RemainingQuantity: fixed.MustParse("2.0"),
		MaxQuoteBudget:    fixed.MustParse("100"),
		QuoteBudgetMode:   true,
		StepSize:          fixed.MustParse("0.01"),
	})

	if res.RejectCode != "" || len(res.Trades) != 1 {
		t.Fatalf("expected full budget spend trade, got %+v", res)
	}
	if res.Trades[0].ExecutedQuantity.Cmp(fixed.MustParse("1.0")) != 0 {
		t.Fatalf("expected 1.0 executed, got %s", res.Trades[0].ExecutedQuantity.String())
	}
}

func TestFokMarketBuyQuoteBudgetModeRejectsWhenAskDepthBelowBudget(t *testing.T) {
	book := orderbook.NewOrderBook()
	seedAskOrder(book, "ask-1", "seller-1", "100", "0.5")

	res := Match(book, &orderbook.Order{
		OrderID:           "mkt-fok-qbm-short",
		UserID:            "buyer-1",
		TradingPairID:     "pair-1",
		Side:              orderbook.Buy,
		Type:              orderbook.TypeMarket,
		TimeInForce:       orderbook.TifFOK,
		OriginalQuantity:  fixed.MustParse("2.0"),
		RemainingQuantity: fixed.MustParse("2.0"),
		MaxQuoteBudget:    fixed.MustParse("100"),
		QuoteBudgetMode:   true,
		StepSize:          fixed.MustParse("0.01"),
	})

	if res.RejectCode != "FOK_INSUFFICIENT_LIQUIDITY" || len(res.Trades) != 0 {
		t.Fatalf("expected FOK_INSUFFICIENT_LIQUIDITY when ask depth cannot spend budget, got %+v", res)
	}
	if book.ActiveOrders["ask-1"].RemainingQuantity.Cmp(fixed.MustParse("0.5")) != 0 {
		t.Fatalf("expected resting ask untouched after FOK reject")
	}
}

func TestMarketBuyStopsBeforeStpWhenBudgetExhausted(t *testing.T) {
	book := orderbook.NewOrderBook()
	seedAskOrder(book, "ask-seller", "seller-1", "100", "0.50")
	seedAskOrder(book, "ask-self", "buyer-1", "200", "1.00")

	// 50.50 USDT buys 0.50 @ 100 leaving 0.50 dust (< 1 step 0.01 @ 200 = 2.00 USDT)
	res := Match(book, &orderbook.Order{
		OrderID:           "mkt-buy-dust",
		UserID:            "buyer-1",
		TradingPairID:     "pair-1",
		Side:              orderbook.Buy,
		Type:              orderbook.TypeMarket,
		TimeInForce:       orderbook.TifIOC,
		OriginalQuantity:  fixed.MustParse("10"),
		RemainingQuantity: fixed.MustParse("10"),
		MaxQuoteBudget:    fixed.MustParse("50.50"),
		QuoteBudgetMode:   true,
		StepSize:          fixed.MustParse("0.01"),
	})

	if len(res.Trades) != 1 || res.Trades[0].ExecutedQuantity.Cmp(fixed.MustParse("0.50")) != 0 {
		t.Fatalf("expected 1 fill of 0.50, got %+v", res.Trades)
	}
	if len(res.CancelledOrders) != 0 {
		t.Fatalf("expected no STP cancellation when budget cannot afford 1 step, got %+v", res.CancelledOrders)
	}
	selfAsk, ok := book.ActiveOrders["ask-self"]
	if !ok || selfAsk.RemainingQuantity.Cmp(fixed.MustParse("1.00")) != 0 {
		t.Fatalf("expected self resting order ask-self to remain untouched on book, got %+v", selfAsk)
	}
}

func TestMarketBuyStillTriggersStpWhileBudgetCanAffordStep(t *testing.T) {
	book := orderbook.NewOrderBook()
	seedAskOrder(book, "ask-self-first", "buyer-1", "100", "0.50")
	seedAskOrder(book, "ask-seller", "seller-1", "100", "0.50")

	res := Match(book, &orderbook.Order{
		OrderID:           "mkt-buy-stp",
		UserID:            "buyer-1",
		TradingPairID:     "pair-1",
		Side:              orderbook.Buy,
		Type:              orderbook.TypeMarket,
		TimeInForce:       orderbook.TifIOC,
		OriginalQuantity:  fixed.MustParse("1.0"),
		RemainingQuantity: fixed.MustParse("1.0"),
		MaxQuoteBudget:    fixed.MustParse("50.00"),
		QuoteBudgetMode:   true,
		StepSize:          fixed.MustParse("0.01"),
	})

	if len(res.CancelledOrders) != 1 || res.CancelledOrders[0].OrderID != "ask-self-first" {
		t.Fatalf("expected STP cancel for ask-self-first when budget can afford trade, got %+v", res.CancelledOrders)
	}
	if len(res.Trades) != 1 || res.Trades[0].ExecutedQuantity.Cmp(fixed.MustParse("0.50")) != 0 {
		t.Fatalf("expected trade against ask-seller after STP, got %+v", res.Trades)
	}
}

func TestMarketBuyQuoteBudgetModeReturnsPartialCancelledWhenLiquidityExhausted(t *testing.T) {
	book := orderbook.NewOrderBook()
	seedAskOrder(book, "ask-1", "seller-1", "100", "0.50")

	res := Match(book, &orderbook.Order{
		OrderID:           "mkt-buy-partial-liq",
		UserID:            "buyer-1",
		TradingPairID:     "pair-1",
		Side:              orderbook.Buy,
		Type:              orderbook.TypeMarket,
		TimeInForce:       orderbook.TifIOC,
		OriginalQuantity:  fixed.MustParse("2.0"),
		RemainingQuantity: fixed.MustParse("2.0"),
		MaxQuoteBudget:    fixed.MustParse("100.00"),
		QuoteBudgetMode:   true,
		StepSize:          fixed.MustParse("0.01"),
	})

	if len(res.Trades) != 1 || res.Trades[0].ExecutedQuantity.Cmp(fixed.MustParse("0.50")) != 0 {
		t.Fatalf("expected 0.50 fill, got %+v", res.Trades)
	}
	if res.IncomingCancelCode != "MARKET_PARTIAL_CANCELLED" {
		t.Fatalf("expected MARKET_PARTIAL_CANCELLED when book ran dry before budget spent, got %q", res.IncomingCancelCode)
	}
}

func TestMarketBuyQuoteBudgetModeReturnsBudgetSpentWhenExactBookExhausted(t *testing.T) {
	book := orderbook.NewOrderBook()
	seedAskOrder(book, "ask-1", "seller-1", "100", "1.00")

	res := Match(book, &orderbook.Order{
		OrderID:           "mkt-buy-exact-budget",
		UserID:            "buyer-1",
		TradingPairID:     "pair-1",
		Side:              orderbook.Buy,
		Type:              orderbook.TypeMarket,
		TimeInForce:       orderbook.TifIOC,
		OriginalQuantity:  fixed.MustParse("2.0"),
		RemainingQuantity: fixed.MustParse("2.0"),
		MaxQuoteBudget:    fixed.MustParse("100.00"),
		QuoteBudgetMode:   true,
		StepSize:          fixed.MustParse("0.01"),
	})

	if len(res.Trades) != 1 || res.Trades[0].ExecutedQuantity.Cmp(fixed.MustParse("1.00")) != 0 {
		t.Fatalf("expected 1.00 fill, got %+v", res.Trades)
	}
	if res.IncomingCancelCode != "MARKET_BUDGET_SPENT" {
		t.Fatalf("expected MARKET_BUDGET_SPENT when budget 100%% spent, got %q", res.IncomingCancelCode)
	}
}

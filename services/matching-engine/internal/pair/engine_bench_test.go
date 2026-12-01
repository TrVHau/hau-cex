package pair

import (
	"strconv"
	"testing"

	"github.com/TrVHau/hau-cex/services/matching-engine/internal/fixed"
	"github.com/TrVHau/hau-cex/services/matching-engine/internal/message"
	"github.com/TrVHau/hau-cex/services/matching-engine/internal/orderbook"
)

func newBenchEngine() *PairEngine {
	eng := &PairEngine{
		PairID: "pair-bench",
		Market: "BTC_USDT",
		State:  StateRecovering,
	}
	eng.HandleOpenMarket(message.OpenMarketCommand{
		TradingPairID: "pair-bench",
		Market:        "BTC_USDT",
		StepSize:      fixed.MustParse("0.00001"),
	}, 1)
	return eng
}

func seedNonCrossingBookDepth(eng *PairEngine, depth int, startSeq uint64) uint64 {
	seq := startSeq
	qty := fixed.MustParse("0.1")
	for level := 0; level < depth; level++ {
		askPrice := fixed.MustParse(strconv.Itoa(61000 + level))
		eng.HandlePlaceOrder(message.PlaceOrderCommand{
			TradingPairID: "pair-bench",
			Market:        "BTC_USDT",
			OrderID:       "seed-ask-" + strconv.Itoa(level),
			UserID:        "maker-ask",
			Side:          orderbook.Sell,
			Type:          "LIMIT",
			Price:         askPrice,
			Quantity:      qty,
			OrderSequence: seq,
		}, seq)
		seq++

		bidPrice := fixed.MustParse(strconv.Itoa(59000 - level))
		eng.HandlePlaceOrder(message.PlaceOrderCommand{
			TradingPairID: "pair-bench",
			Market:        "BTC_USDT",
			OrderID:       "seed-bid-" + strconv.Itoa(level),
			UserID:        "maker-bid",
			Side:          orderbook.Buy,
			Type:          "LIMIT",
			Price:         bidPrice,
			Quantity:      qty,
			OrderSequence: seq,
		}, seq)
		seq++
	}
	return seq
}

func BenchmarkPlaceOrder_AddLiquidity(b *testing.B) {
	for _, depth := range []int{100, 1000} {
		b.Run("Depth="+strconv.Itoa(depth), func(b *testing.B) {
			eng := newBenchEngine()
			seq := seedNonCrossingBookDepth(eng, depth, 2)

			bidPrices := make([]fixed.Decimal, depth)
			for i := 0; i < depth; i++ {
				bidPrices[i] = fixed.MustParse(strconv.Itoa(59000 - i))
			}
			orderIDs := make([]string, b.N)
			for i := 0; i < b.N; i++ {
				orderIDs[i] = "bench-add-" + strconv.Itoa(i)
			}
			qty := fixed.MustParse("0.01")

			b.ReportAllocs()
			b.ResetTimer()
			for i := 0; i < b.N; i++ {
				eng.HandlePlaceOrder(message.PlaceOrderCommand{
					TradingPairID: "pair-bench",
					Market:        "BTC_USDT",
					OrderID:       orderIDs[i],
					UserID:        "bench-bidder",
					Side:          orderbook.Buy,
					Type:          "LIMIT",
					Price:         bidPrices[i%depth],
					Quantity:      qty,
					OrderSequence: seq,
				}, seq)
				seq++
			}
		})
	}
}

func BenchmarkPlaceOrder_CrossMatch(b *testing.B) {
	b.Run("Limit_SingleFill", func(b *testing.B) {
		eng := newBenchEngine()
		seq := uint64(2)
		price := fixed.MustParse("60000")
		qty := fixed.MustParse("0.01")

		for i := 0; i < b.N; i++ {
			eng.HandlePlaceOrder(message.PlaceOrderCommand{
				TradingPairID: "pair-bench",
				Market:        "BTC_USDT",
				OrderID:       "sell-" + strconv.Itoa(i),
				UserID:        "seller-1",
				Side:          orderbook.Sell,
				Type:          "LIMIT",
				Price:         price,
				Quantity:      qty,
				OrderSequence: seq,
			}, seq)
			seq++
		}

		buyIDs := make([]string, b.N)
		for i := 0; i < b.N; i++ {
			buyIDs[i] = "buy-" + strconv.Itoa(i)
		}

		b.ReportAllocs()
		b.ResetTimer()
		for i := 0; i < b.N; i++ {
			eng.HandlePlaceOrder(message.PlaceOrderCommand{
				TradingPairID: "pair-bench",
				Market:        "BTC_USDT",
				OrderID:       buyIDs[i],
				UserID:        "buyer-1",
				Side:          orderbook.Buy,
				Type:          "LIMIT",
				Price:         price,
				Quantity:      qty,
				OrderSequence: seq,
			}, seq)
			seq++
		}
	})

	b.Run("Market_5Levels", func(b *testing.B) {
		eng := newBenchEngine()
		seq := uint64(2)
		const refillBatch = 500
		levelPrices := []fixed.Decimal{
			fixed.MustParse("60001"),
			fixed.MustParse("60002"),
			fixed.MustParse("60003"),
			fixed.MustParse("60004"),
			fixed.MustParse("60005"),
		}
		makerQty := fixed.MustParse("0.01")
		takerQty := fixed.MustParse("0.05")
		seedCounter := 0

		refillAsks := func() {
			for n := 0; n < refillBatch; n++ {
				for l := 0; l < len(levelPrices); l++ {
					eng.HandlePlaceOrder(message.PlaceOrderCommand{
						TradingPairID: "pair-bench",
						Market:        "BTC_USDT",
						OrderID:       "mkt-ask-" + strconv.Itoa(seedCounter),
						UserID:        "seller-1",
						Side:          orderbook.Sell,
						Type:          "LIMIT",
						Price:         levelPrices[l],
						Quantity:      makerQty,
						OrderSequence: seq,
					}, seq)
					seq++
					seedCounter++
				}
			}
		}

		buyIDs := make([]string, b.N)
		for i := 0; i < b.N; i++ {
			buyIDs[i] = "mkt-buy-" + strconv.Itoa(i)
		}
		refillAsks()

		b.ReportAllocs()
		b.ResetTimer()
		for i := 0; i < b.N; i++ {
			if i > 0 && i%refillBatch == 0 {
				b.StopTimer()
				refillAsks()
				b.StartTimer()
			}
			eng.HandlePlaceOrder(message.PlaceOrderCommand{
				TradingPairID: "pair-bench",
				Market:        "BTC_USDT",
				OrderID:       buyIDs[i],
				UserID:        "buyer-1",
				Side:          orderbook.Buy,
				Type:          "MARKET",
				Price:         fixed.Zero(),
				Quantity:      takerQty,
				OrderSequence: seq,
			}, seq)
			seq++
		}
	})
}

func BenchmarkCancelOrder(b *testing.B) {
	eng := newBenchEngine()
	seq := uint64(2)
	price := fixed.MustParse("59000")
	qty := fixed.MustParse("0.01")

	orderIDs := make([]string, b.N)
	for i := 0; i < b.N; i++ {
		id := "cancel-target-" + strconv.Itoa(i)
		orderIDs[i] = id
		eng.HandlePlaceOrder(message.PlaceOrderCommand{
			TradingPairID: "pair-bench",
			Market:        "BTC_USDT",
			OrderID:       id,
			UserID:        "maker-1",
			Side:          orderbook.Buy,
			Type:          "LIMIT",
			Price:         price,
			Quantity:      qty,
			OrderSequence: seq,
		}, seq)
		seq++
	}

	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		eng.HandleCancelOrder(message.CancelOrderCommand{
			TradingPairID: "pair-bench",
			Market:        "BTC_USDT",
			OrderID:       orderIDs[i],
			UserID:        "maker-1",
			RequestedBy:   "USER",
		}, seq)
		seq++
	}
}

func BenchmarkAmendOrder(b *testing.B) {
	eng := newBenchEngine()
	seq := seedNonCrossingBookDepth(eng, 200, 2)

	const poolSize = 256
	priceA := fixed.MustParse("58000")
	priceB := fixed.MustParse("58001")
	qty := fixed.MustParse("1.0")
	orderIDs := make([]string, poolSize)

	for i := 0; i < poolSize; i++ {
		id := "amend-target-" + strconv.Itoa(i)
		orderIDs[i] = id
		eng.HandlePlaceOrder(message.PlaceOrderCommand{
			TradingPairID: "pair-bench",
			Market:        "BTC_USDT",
			OrderID:       id,
			UserID:        "maker-amend",
			Side:          orderbook.Buy,
			Type:          "LIMIT",
			Price:         priceA,
			Quantity:      qty,
			OrderSequence: seq,
		}, seq)
		seq++
	}

	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		targetPrice := priceB
		if (i/poolSize)%2 == 1 {
			targetPrice = priceA
		}
		eng.HandleAmendOrder(message.AmendOrderCommand{
			TradingPairID: "pair-bench",
			Market:        "BTC_USDT",
			OrderID:       orderIDs[i%poolSize],
			UserID:        "maker-amend",
			Price:         targetPrice,
			Quantity:      qty,
			OrderSequence: seq,
		}, seq)
		seq++
	}
}

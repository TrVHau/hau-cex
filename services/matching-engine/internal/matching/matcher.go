package matching

import (
	"sort"

	"github.com/TrVHau/hau-cex/services/matching-engine/internal/fixed"
	"github.com/TrVHau/hau-cex/services/matching-engine/internal/orderbook"
)

type TradeResult struct {
	MatchIndex                int
	RestingOrderId            string
	IncomingOrderId           string
	ExecutionPrice            fixed.Decimal // = resting price (maker price)
	ExecutedQuantity          fixed.Decimal
	RestingFull               bool // resting đã fill hết
	RestingRemainingQuantity  fixed.Decimal
	IncomingRemainingQuantity fixed.Decimal // remaining after this trade
}

type CancelledOrderResult struct {
	OrderID           string
	CancelledQuantity fixed.Decimal
	ReasonCode        string
}

type MatchResult struct {
	Trades             []TradeResult
	CancelledOrders    []CancelledOrderResult
	IncomingFull       bool // incoming đã fill hết
	IncomingRested     bool // incoming được thêm vào book
	IncomingCancelCode string
	RejectCode         string // non-empty khi FOK / POST_ONLY bị reject trước khi mutate book
}

func WouldCrossOpposite(book *orderbook.OrderBook, incoming *orderbook.Order) bool {
	isBuy := incoming.Side == orderbook.Buy
	if isBuy {
		bestAsk, hasAsk := book.Asks.BestPrice()
		if !hasAsk {
			return false
		}
		return incoming.Price.Cmp(bestAsk) >= 0
	}
	bestBid, hasBid := book.Bids.BestPrice()
	if !hasBid {
		return false
	}
	return incoming.Price.Cmp(bestBid) <= 0
}

func canFillCompletely(book *orderbook.OrderBook, incoming *orderbook.Order) bool {
	isBuy := incoming.Side == orderbook.Buy
	levelsMap := book.Asks.Levels()
	if !isBuy {
		levelsMap = book.Bids.Levels()
	}

	prices := make([]fixed.Decimal, 0, len(levelsMap))
	for _, lvl := range levelsMap {
		prices = append(prices, lvl.Price)
	}
	sort.Slice(prices, func(i, j int) bool {
		if isBuy {
			return prices[i].Cmp(prices[j]) < 0
		}
		return prices[i].Cmp(prices[j]) > 0
	})

	accumulated := fixed.Zero()
	for _, price := range prices {
		if !incoming.IsMarket() {
			if isBuy && incoming.Price.Cmp(price) < 0 {
				break
			}
			if !isBuy && incoming.Price.Cmp(price) > 0 {
				break
			}
		}
		lvl := levelsMap[price.String()]
		if lvl == nil {
			continue
		}
		for _, ord := range lvl.SnapshotOrders() {
			if incoming.UserID != "" && ord.UserID == incoming.UserID {
				continue
			}
			accumulated = accumulated.Add(ord.RemainingQuantity)
			if accumulated.Cmp(incoming.RemainingQuantity) >= 0 {
				return true
			}
		}
	}
	return false
}

func Match(book *orderbook.OrderBook, incoming *orderbook.Order) MatchResult {
	tif := incoming.EffectiveTIF()
	isMarket := incoming.IsMarket()

	if !isMarket && tif == orderbook.TifPostOnly && WouldCrossOpposite(book, incoming) {
		return MatchResult{
			RejectCode: "POST_ONLY_WOULD_TAKE",
		}
	}

	if tif == orderbook.TifFOK && !canFillCompletely(book, incoming) {
		return MatchResult{
			RejectCode: "FOK_INSUFFICIENT_LIQUIDITY",
		}
	}

	var trades []TradeResult
	var cancelledOrders []CancelledOrderResult
	matchIndex := 0
	isIncomingBuy := incoming.Side == orderbook.Buy

	hasBudgetCap := isMarket && isIncomingBuy && !incoming.MaxQuoteBudget.IsZero()
	remainingQuoteBudget := incoming.MaxQuoteBudget
	budgetExhausted := false

	for !incoming.RemainingQuantity.IsZero() {
		var bestPrice fixed.Decimal
		var hasBest bool
		var level *orderbook.PriceLevel

		if isIncomingBuy {
			bestPrice, hasBest = book.Asks.BestPrice()
			if hasBest {
				level = book.Asks.Levels()[bestPrice.String()]
			}
		} else {
			bestPrice, hasBest = book.Bids.BestPrice()
			if hasBest {
				level = book.Bids.Levels()[bestPrice.String()]
			}
		}

		if !hasBest || level == nil {
			break
		}

		if !isMarket {
			if isIncomingBuy && incoming.Price.Cmp(bestPrice) < 0 {
				break
			}
			if !isIncomingBuy && incoming.Price.Cmp(bestPrice) > 0 {
				break
			}
		}

		resting := level.Front()
		if resting == nil {
			break
		}

		// Self-Trade Prevention (STP): hủy lệnh resting của chính user (CANCEL_MAKER)
		if incoming.UserID != "" && resting.UserID == incoming.UserID {
			stpCancelledQty := resting.RemainingQuantity
			book.RemoveOrder(resting.OrderID)
			cancelledOrders = append(cancelledOrders, CancelledOrderResult{
				OrderID:           resting.OrderID,
				CancelledQuantity: stpCancelledQty,
				ReasonCode:        "SELF_TRADE_PREVENTION",
			})
			continue
		}

		candidateQty := fixed.Min(incoming.RemainingQuantity, resting.RemainingQuantity)
		if hasBudgetCap {
			affordableQty := remainingQuoteBudget.DivFloor(resting.Price)
			if !incoming.StepSize.IsZero() {
				affordableQty = affordableQty.QuantizeFloor(incoming.StepSize)
			}
			if affordableQty.IsZero() {
				budgetExhausted = true
				break
			}
			candidateQty = fixed.Min(candidateQty, affordableQty)
		}

		if candidateQty.IsZero() {
			break
		}

		executionPrice := resting.Price
		executedQuantity := candidateQty

		if hasBudgetCap {
			quoteCost := executedQuantity.Mul(executionPrice)
			if quoteCost.Cmp(remainingQuoteBudget) > 0 {
				budgetExhausted = true
				break
			}
			remainingQuoteBudget = remainingQuoteBudget.Sub(quoteCost)
		}

		incoming.RemainingQuantity = incoming.RemainingQuantity.Sub(executedQuantity)
		resting.RemainingQuantity = resting.RemainingQuantity.Sub(executedQuantity)
		level.PartialFill(executedQuantity)

		restingFull := resting.RemainingQuantity.IsZero()
		if restingFull {
			level.Dequeue()
			delete(book.ActiveOrders, resting.OrderID)
			if level.IsEmpty() {
				if isIncomingBuy {
					book.Asks.RemoveLevelIfEmpty(bestPrice)
				} else {
					book.Bids.RemoveLevelIfEmpty(bestPrice)
				}
			}
		}

		trades = append(trades, TradeResult{
			MatchIndex:                matchIndex,
			RestingOrderId:            resting.OrderID,
			IncomingOrderId:           incoming.OrderID,
			ExecutionPrice:            executionPrice,
			ExecutedQuantity:          executedQuantity,
			RestingFull:               restingFull,
			RestingRemainingQuantity:  resting.RemainingQuantity,
			IncomingRemainingQuantity: incoming.RemainingQuantity,
		})
		matchIndex++
	}

	incomingFull := incoming.RemainingQuantity.IsZero()
	incomingRested := false
	incomingCancelCode := ""

	if !incomingFull {
		if isMarket {
			if len(trades) == 0 {
				incomingCancelCode = "MARKET_NO_LIQUIDITY"
			} else if incoming.QuoteBudgetMode && budgetExhausted {
				incomingCancelCode = "MARKET_BUDGET_SPENT"
			} else if incoming.QuoteBudgetMode {
				incomingCancelCode = "MARKET_BUDGET_SPENT"
			} else {
				incomingCancelCode = "MARKET_PARTIAL_CANCELLED"
			}
		} else if tif == orderbook.TifIOC {
			incomingCancelCode = "IOC_REMAINDER"
		} else {
			book.AddOrder(incoming)
			incomingRested = true
		}
	}

	return MatchResult{
		Trades:             trades,
		CancelledOrders:    cancelledOrders,
		IncomingFull:       incomingFull,
		IncomingRested:     incomingRested,
		IncomingCancelCode: incomingCancelCode,
	}
}

package matching

import (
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

func oppositeBook(book *orderbook.OrderBook, side orderbook.Side) *orderbook.SideBook {
	if side == orderbook.Buy {
		return &book.Asks
	}
	return &book.Bids
}

func crossesLimitPrice(incoming *orderbook.Order, marketPrice fixed.Decimal) bool {
	if incoming.Side == orderbook.Buy {
		return incoming.Price.Cmp(marketPrice) >= 0
	}
	return incoming.Price.Cmp(marketPrice) <= 0
}

func WouldCrossOpposite(book *orderbook.OrderBook, incoming *orderbook.Order) bool {
	bestPrice, hasBest := oppositeBook(book, incoming.Side).BestPrice()
	if !hasBest {
		return false
	}
	return crossesLimitPrice(incoming, bestPrice)
}

func canFillCompletely(book *orderbook.OrderBook, incoming *orderbook.Order) bool {
	descendingBids := incoming.Side == orderbook.Sell
	levels := oppositeBook(book, incoming.Side).SortedLevels(descendingBids)

	accumulated := fixed.Zero()
	for _, lvl := range levels {
		if !incoming.IsMarket() && !crossesLimitPrice(incoming, lvl.Price) {
			break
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
	oppBook := oppositeBook(book, incoming.Side)

	for !incoming.RemainingQuantity.IsZero() {
		bestPrice, hasBest := oppBook.BestPrice()
		if !hasBest {
			break
		}
		level := oppBook.Levels()[bestPrice.String()]
		if level == nil {
			break
		}

		if !isMarket && !crossesLimitPrice(incoming, bestPrice) {
			break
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
				oppBook.RemoveLevelIfEmpty(bestPrice)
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

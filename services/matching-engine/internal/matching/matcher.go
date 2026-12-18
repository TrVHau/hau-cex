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

func capQtyByBudget(candidate, remainingBudget, price, stepSize fixed.Decimal) fixed.Decimal {
	affordable := remainingBudget.DivFloor(price)
	if !stepSize.IsZero() {
		affordable = affordable.QuantizeFloor(stepSize)
	}
	if affordable.IsZero() {
		return fixed.Zero()
	}
	return fixed.Min(candidate, affordable)
}

func canFillCompletely(book *orderbook.OrderBook, incoming *orderbook.Order) bool {
	if incoming.RemainingQuantity.IsZero() {
		return false
	}
	isMarket := incoming.IsMarket()
	hasBudgetCap := isMarket && incoming.Side == orderbook.Buy && !incoming.MaxQuoteBudget.IsZero()
	if incoming.QuoteBudgetMode && !hasBudgetCap {
		return false
	}

	descendingBids := incoming.Side == orderbook.Sell
	levels := oppositeBook(book, incoming.Side).SortedLevels(descendingBids)

	remainingNeed := incoming.RemainingQuantity
	remainingBudget := incoming.MaxQuoteBudget
	matchedAny := false

	for _, lvl := range levels {
		if !isMarket && !crossesLimitPrice(incoming, lvl.Price) {
			break
		}
		for _, ord := range lvl.SnapshotOrders() {
			if hasBudgetCap {
				maxAffordable := capQtyByBudget(remainingNeed, remainingBudget, ord.Price, incoming.StepSize)
				if maxAffordable.IsZero() {
					if incoming.QuoteBudgetMode {
						return matchedAny
					}
					return false
				}
			}
			if incoming.UserID != "" && ord.UserID == incoming.UserID {
				continue
			}

			if incoming.QuoteBudgetMode && hasBudgetCap {
				affordable := capQtyByBudget(remainingNeed, remainingBudget, ord.Price, incoming.StepSize)
				if affordable.IsZero() {
					return matchedAny
				}
				if affordable.Cmp(ord.RemainingQuantity) < 0 {
					return affordable.Mul(ord.Price).Cmp(remainingBudget) <= 0
				}
				quoteCost := ord.RemainingQuantity.Mul(ord.Price)
				if quoteCost.Cmp(remainingBudget) > 0 {
					return matchedAny
				}
				remainingBudget = remainingBudget.Sub(quoteCost)
				remainingNeed = remainingNeed.Sub(ord.RemainingQuantity)
				matchedAny = true
				if remainingNeed.IsZero() || remainingBudget.IsZero() {
					return true
				}
				continue
			}

			fillQty := fixed.Min(remainingNeed, ord.RemainingQuantity)
			if hasBudgetCap {
				fillQty = capQtyByBudget(fillQty, remainingBudget, ord.Price, incoming.StepSize)
				if fillQty.IsZero() {
					return false
				}
				quoteCost := fillQty.Mul(ord.Price)
				if quoteCost.Cmp(remainingBudget) > 0 {
					return false
				}
				remainingBudget = remainingBudget.Sub(quoteCost)
			}

			remainingNeed = remainingNeed.Sub(fillQty)
			if remainingNeed.IsZero() {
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

		var candidateQty fixed.Decimal
		if hasBudgetCap {
			candidateQty = capQtyByBudget(incoming.RemainingQuantity, remainingQuoteBudget, resting.Price, incoming.StepSize)
			if candidateQty.IsZero() {
				budgetExhausted = true
				break
			}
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

		if hasBudgetCap {
			candidateQty = fixed.Min(candidateQty, resting.RemainingQuantity)
		} else {
			candidateQty = fixed.Min(incoming.RemainingQuantity, resting.RemainingQuantity)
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
		if hasBudgetCap && remainingQuoteBudget.IsZero() {
			budgetExhausted = true
			break
		}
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

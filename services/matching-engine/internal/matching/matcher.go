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
	IncomingRested     bool // incoming được thêm vào book (chỉ LIMIT còn dư)
	IncomingCancelCode string
}

func Match(book *orderbook.OrderBook, incoming *orderbook.Order) MatchResult {
	var trades []TradeResult
	var cancelledOrders []CancelledOrderResult
	matchIndex := 0
	isIncomingBuy := incoming.Side == orderbook.Buy
	isMarket := incoming.IsMarket()

	hasBudgetCap := isMarket && isIncomingBuy && !incoming.MaxQuoteBudget.IsZero()
	remainingQuoteBudget := incoming.MaxQuoteBudget
	budgetExhausted := false

	for !incoming.RemainingQuantity.IsZero() {
		// Lấy best opposite level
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

		// Kiểm tra điều kiện giá cho lệnh LIMIT (lệnh MARKET bỏ qua)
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

		// Cập nhật số lượng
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
			} else if incoming.QuoteBudgetMode || budgetExhausted {
				if incoming.QuoteBudgetMode {
					incomingCancelCode = "MARKET_BUDGET_SPENT"
				} else {
					incomingCancelCode = "MARKET_PARTIAL_CANCELLED"
				}
			} else {
				incomingCancelCode = "MARKET_PARTIAL_CANCELLED"
			}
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

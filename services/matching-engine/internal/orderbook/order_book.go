package orderbook

import (
	"sort"

	"github.com/TrVHau/hau-cex/services/matching-engine/internal/fixed"
)

type OrderBook struct {
	Bids         SideBook
	Asks         SideBook
	ActiveOrders map[string]*Order // map from OrderID to *Order
}

func NewOrderBook() *OrderBook {
	return &OrderBook{
		Bids: SideBook{
			heap:   PriceHeap{max: true},
			levels: make(map[string]*PriceLevel),
		},
		Asks: SideBook{
			heap:   PriceHeap{max: false},
			levels: make(map[string]*PriceLevel),
		},
		ActiveOrders: make(map[string]*Order),
	}
}

func (ob *OrderBook) AddOrder(order *Order) {
	if order.Side == Buy {
		ob.Bids.AddOrder(order)
	} else {
		ob.Asks.AddOrder(order)
	}
	ob.ActiveOrders[order.OrderID] = order
}

func (ob *OrderBook) RemoveOrder(orderID string) bool {
	order, ok := ob.ActiveOrders[orderID]
	if !ok {
		return false
	}
	var removed bool
	if order.Side == Buy {
		removed = ob.Bids.RemoveOrder(orderID, order.Price)
	} else {
		removed = ob.Asks.RemoveOrder(orderID, order.Price)
	}
	if removed {
		delete(ob.ActiveOrders, orderID)
	}
	return removed
}

// ReduceOrderQuantity shrinks an active resting order in place while keeping its FIFO position.
func (ob *OrderBook) ReduceOrderQuantity(orderID string, newOriginalQty, newRemainingQty fixed.Decimal) bool {
	order, ok := ob.ActiveOrders[orderID]
	if !ok {
		return false
	}
	delta := order.RemainingQuantity.Sub(newRemainingQty)
	if delta.Cmp(fixed.Zero()) <= 0 {
		return false
	}
	sb := ob.Bids
	if order.Side == Sell {
		sb = ob.Asks
	}
	lvl := sb.Levels()[order.Price.String()]
	if lvl == nil {
		return false
	}
	lvl.PartialFill(delta)
	order.OriginalQuantity = newOriginalQty
	order.RemainingQuantity = newRemainingQty
	return true
}

func (ob *OrderBook) SnapshotSideOrders(side Side) []*Order {
	sb := ob.Bids
	if side == Sell {
		sb = ob.Asks
	}
	var out []*Order
	levels := sb.Levels()
	prices := make([]fixed.Decimal, 0, len(levels))
	for _, lvl := range levels {
		prices = append(prices, lvl.Price)
	}
	sort.Slice(prices, func(i, j int) bool {
		return prices[i].Cmp(prices[j]) < 0
	})
	for _, p := range prices {
		if lvl, ok := levels[p.String()]; ok {
			out = append(out, lvl.SnapshotOrders()...)
		}
	}
	return out
}

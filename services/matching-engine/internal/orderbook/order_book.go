package orderbook

import (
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

func (ob *OrderBook) SideBookFor(side Side) *SideBook {
	if side == Buy {
		return &ob.Bids
	}
	return &ob.Asks
}

func (ob *OrderBook) AddOrder(order *Order) {
	ob.SideBookFor(order.Side).AddOrder(order)
	ob.ActiveOrders[order.OrderID] = order
}

func (ob *OrderBook) RemoveOrder(orderID string) bool {
	order, ok := ob.ActiveOrders[orderID]
	if !ok {
		return false
	}
	if ob.SideBookFor(order.Side).RemoveOrder(orderID, order.Price) {
		delete(ob.ActiveOrders, orderID)
		return true
	}
	return false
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
	lvl := ob.SideBookFor(order.Side).Levels()[order.Price.String()]
	if lvl == nil {
		return false
	}
	lvl.PartialFill(delta)
	order.OriginalQuantity = newOriginalQty
	order.RemainingQuantity = newRemainingQty
	return true
}

func (ob *OrderBook) SnapshotSideOrders(side Side) []*Order {
	var out []*Order
	for _, lvl := range ob.SideBookFor(side).SortedLevels(false) {
		out = append(out, lvl.SnapshotOrders()...)
	}
	return out
}

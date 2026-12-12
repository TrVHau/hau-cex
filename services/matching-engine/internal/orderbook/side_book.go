package orderbook

import (
	"container/heap"
	"slices"

	"github.com/TrVHau/hau-cex/services/matching-engine/internal/fixed"
)

// Bid: max-heap (giá cao ưu tiên)
// Ask: min-heap (giá thấp ưu tiên)

type SideBook struct {
	heap   PriceHeap
	levels map[string]*PriceLevel // price.String() -> PriceLevel
}


func (sb *SideBook) BestPrice() (fixed.Decimal, bool) {
	level := sb.heap.Top()
	if level == nil {
		return fixed.Zero(), false
	}
	return level.Price, true
}

func (sb *SideBook) GetOrCreateLevel(price fixed.Decimal) *PriceLevel {
	level, ok := sb.levels[price.String()]
	if !ok {
		level = &PriceLevel{Price: price}
		sb.levels[price.String()] = level
		heap.Push(&sb.heap, level)
	}
	return level
}

func (sb *SideBook) RemoveLevelIfEmpty(price fixed.Decimal) {
	level, ok := sb.levels[price.String()]
	if !ok {
		return
	}
	if level.IsEmpty() {
		delete(sb.levels, price.String())
		if index := sb.heap.Find(price); index >= 0 {
			heap.Remove(&sb.heap, index)
		}
	}
}

func (sb *SideBook) AddOrder(order *Order) {
	level := sb.GetOrCreateLevel(order.Price)
	level.Enqueue(order)
}

func (sb *SideBook) RemoveOrder(orderID string, price fixed.Decimal) bool {
	level, ok := sb.levels[price.String()]
	if !ok {
		return false
	}
	order := level.Remove(orderID)
	if order == nil {
		return false
	}
	sb.RemoveLevelIfEmpty(price)
	return true
}

func (sb *SideBook) Levels() map[string]*PriceLevel {
	return sb.levels
}

// SortedLevels returns price levels ordered descending (best bid first) or ascending (best ask first).
func (sb *SideBook) SortedLevels(descending bool) []*PriceLevel {
	levels := make([]*PriceLevel, 0, len(sb.levels))
	for _, level := range sb.levels {
		levels = append(levels, level)
	}
	slices.SortFunc(levels, func(a, b *PriceLevel) int {
		if descending {
			return b.Price.Cmp(a.Price)
		}
		return a.Price.Cmp(b.Price)
	})
	return levels
}

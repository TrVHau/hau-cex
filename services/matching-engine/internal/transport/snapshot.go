package transport

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"slices"
	"time"

	"github.com/TrVHau/hau-cex/services/matching-engine/internal/fixed"
	"github.com/TrVHau/hau-cex/services/matching-engine/internal/metrics"
	"github.com/TrVHau/hau-cex/services/matching-engine/internal/orderbook"
	"github.com/TrVHau/hau-cex/services/matching-engine/internal/pair"
	"github.com/redis/go-redis/v9"
)

const (
	EngineSnapshotKey       = "engine:snapshot:v1"
	SnapshotCommandInterval = 500
)

type EngineSnapshot struct {
	PairID              string             `json:"pairId"`
	Market              string             `json:"market"`
	State               pair.EngineState   `json:"state"`
	StepSize            fixed.Decimal      `json:"stepSize"`
	LastTradePrice      fixed.Decimal      `json:"lastTradePrice,omitempty"`
	LastProcessedCmdSeq uint64             `json:"lastProcessedCmdSeq"`
	LastTradeSequence   uint64             `json:"lastTradeSequence"`
	LastBookSequence    uint64             `json:"lastBookSequence"`
	Bids                []*orderbook.Order   `json:"bids"`
	Asks                []*orderbook.Order   `json:"asks"`
	StopOrders          []*orderbook.Order   `json:"stopOrders,omitempty"`
	InFlight            *pair.InFlightBatch  `json:"inFlight,omitempty"`
}

func cloneInFlightBatch(batch *pair.InFlightBatch) *pair.InFlightBatch {
	if batch == nil {
		return nil
	}
	return &pair.InFlightBatch{
		CommandSequence: batch.CommandSequence,
		Events:          slices.Clone(batch.Events),
	}
}

type SnapshotDocument struct {
	Version          int              `json:"version"`
	SnapshotStreamID string           `json:"snapshotStreamId"`
	CapturedAt       time.Time        `json:"capturedAt"`
	Engines          []EngineSnapshot `json:"engines"`
}

func (c *Customer) buildSnapshot(streamID string) SnapshotDocument {
	engines := make([]EngineSnapshot, 0, len(c.engines))
	for _, eng := range c.engines {
		var bids, asks []*orderbook.Order
		if eng.Book != nil {
			bids = eng.Book.SnapshotSideOrders(orderbook.Buy)
			asks = eng.Book.SnapshotSideOrders(orderbook.Sell)
		}
		engines = append(engines, EngineSnapshot{
			PairID:              eng.PairID,
			Market:              eng.Market,
			State:               eng.State,
			StepSize:            eng.StepSize,
			LastTradePrice:      eng.LastTradePrice,
			LastProcessedCmdSeq: eng.LastProcessedCmdSeq,
			LastTradeSequence:   eng.LastTradeSequence,
			LastBookSequence:    eng.LastBookSequence,
			Bids:                bids,
			Asks:                asks,
			StopOrders:          slices.Clone(eng.StopOrders),
			InFlight:            cloneInFlightBatch(eng.InFlight),
		})
	}
	return SnapshotDocument{
		Version:          1,
		SnapshotStreamID: streamID,
		CapturedAt:       time.Now().UTC(),
		Engines:          engines,
	}
}

func (c *Customer) restoreSnapshot(doc SnapshotDocument) {
	c.engines = make(map[string]*pair.PairEngine, len(doc.Engines))
	for _, snap := range doc.Engines {
		book := orderbook.NewOrderBook()
		for _, ord := range snap.Bids {
			if ord != nil {
				book.AddOrder(ord)
			}
		}
		for _, ord := range snap.Asks {
			if ord != nil {
				book.AddOrder(ord)
			}
		}
		stopOrders := make([]*orderbook.Order, 0, len(snap.StopOrders))
		for _, ord := range snap.StopOrders {
			if ord != nil {
				stopOrders = append(stopOrders, ord)
			}
		}
		c.engines[snap.PairID] = &pair.PairEngine{
			PairID:              snap.PairID,
			Market:              snap.Market,
			State:               snap.State,
			Book:                book,
			StepSize:            snap.StepSize,
			LastTradePrice:      snap.LastTradePrice,
			StopOrders:          stopOrders,
			LastProcessedCmdSeq: snap.LastProcessedCmdSeq,
			LastTradeSequence:   snap.LastTradeSequence,
			LastBookSequence:    snap.LastBookSequence,
			InFlight:            cloneInFlightBatch(snap.InFlight),
		}
	}
	c.lastSnapshotStreamID = doc.SnapshotStreamID
	c.updateGauges()
}

func (c *Customer) saveSnapshot(ctx context.Context) {
	if c.redis == nil || c.lastAckedStreamID == "" {
		return
	}
	doc := c.buildSnapshot(c.lastAckedStreamID)
	raw, err := json.Marshal(doc)
	if err != nil {
		log.Printf("warning: marshal snapshot failed: %v", err)
		return
	}
	ioCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 3*time.Second)
	defer cancel()
	if err := c.redis.Set(ioCtx, EngineSnapshotKey, string(raw), 0).Err(); err != nil {
		log.Printf("warning: save snapshot to redis failed: %v", err)
		return
	}
	c.lastSnapshotStreamID = c.lastAckedStreamID
	metrics.Global.SnapshotsSaved.Add(1)
}

func (c *Customer) loadSnapshot(ctx context.Context) (string, bool, error) {
	if c.redis == nil {
		return "", false, nil
	}
	raw, err := c.redis.Get(ctx, EngineSnapshotKey).Result()
	if err != nil {
		if errors.Is(err, redis.Nil) {
			return "", false, nil
		}
		return "", false, fmt.Errorf("load snapshot: %w", err)
	}
	var doc SnapshotDocument
	if err := json.Unmarshal([]byte(raw), &doc); err != nil {
		log.Printf("warning: corrupt snapshot JSON ignored, falling back to full replay: %v", err)
		return "", false, nil
	}
	if doc.Version != 1 || doc.SnapshotStreamID == "" {
		return "", false, nil
	}
	c.restoreSnapshot(doc)
	return doc.SnapshotStreamID, true, nil
}

func (c *Customer) updateGauges() {
	metrics.Global.ActivePairs.Store(int64(len(c.engines)))
	var totalResting int64
	for _, eng := range c.engines {
		if eng.Book != nil {
			totalResting += int64(len(eng.Book.ActiveOrders))
		}
	}
	metrics.Global.RestingOrdersTotal.Store(totalResting)
}

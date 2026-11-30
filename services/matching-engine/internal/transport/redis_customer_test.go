package transport

import (
	"testing"

	"github.com/TrVHau/hau-cex/services/matching-engine/internal/fixed"
	"github.com/TrVHau/hau-cex/services/matching-engine/internal/orderbook"
	"github.com/TrVHau/hau-cex/services/matching-engine/internal/pair"
	"github.com/redis/go-redis/v9"
)

func TestFilterReplayMessagesSkipsPendingPEL(t *testing.T) {
	msgs := []redis.XMessage{
		{ID: "1000-0"},
		{ID: "1001-0"},
		{ID: "1002-0"},
		{ID: "1003-0"},
	}
	pending := map[string]struct{}{
		"1001-0": {},
		"1003-0": {},
	}

	filtered := filterReplayMessages(msgs, pending)
	if len(filtered) != 2 {
		t.Fatalf("expected 2 non-pending messages, got %d", len(filtered))
	}
	if filtered[0].ID != "1000-0" || filtered[1].ID != "1002-0" {
		t.Fatalf("unexpected filtered IDs: %s, %s", filtered[0].ID, filtered[1].ID)
	}
}

func TestExecuteCommandPreservesSuspendedStateWithoutForcedReady(t *testing.T) {
	c := New(nil, nil)

	openMsg := redis.XMessage{
		ID: "1000-0",
		Values: map[string]any{
			"messageType":  "OpenMarket",
			"partitionKey": "pair-1",
			"commandSeq":   "1",
			"payload":      `{"tradingPairId":"pair-1","market":"BTC_USDT"}`,
		},
	}
	if _, err := c.executeCommand(openMsg); err != nil {
		t.Fatalf("unexpected error on OpenMarket: %v", err)
	}

	suspendMsg := redis.XMessage{
		ID: "1001-0",
		Values: map[string]any{
			"messageType":  "SuspendMarket",
			"partitionKey": "pair-1",
			"commandSeq":   "2",
			"payload":      `{"tradingPairId":"pair-1","market":"BTC_USDT","reason":"ops pause"}`,
		},
	}
	if _, err := c.executeCommand(suspendMsg); err != nil {
		t.Fatalf("unexpected error on SuspendMarket: %v", err)
	}

	eng := c.engines["pair-1"]
	if eng == nil {
		t.Fatalf("expected engine for pair-1")
	}
	if eng.State != pair.StateSuspended {
		t.Fatalf("expected recovered engine to stay StateSuspended, got %s", eng.State)
	}
	if eng.LastProcessedCmdSeq != 2 {
		t.Fatalf("expected LastProcessedCmdSeq=2, got %d", eng.LastProcessedCmdSeq)
	}
}

func TestSnapshotBuildAndRestorePreservesOrderBookAndSequences(t *testing.T) {
	c := New(nil, nil)
	if _, err := c.executeCommand(redis.XMessage{
		ID: "2000-0",
		Values: map[string]any{
			"messageType":  "OpenMarket",
			"partitionKey": "pair-1",
			"commandSeq":   "1",
			"payload":      `{"tradingPairId":"pair-1","market":"BTC_USDT","stepSize":"0.001"}`,
		},
	}); err != nil {
		t.Fatalf("OpenMarket failed: %v", err)
	}

	if _, err := c.executeCommand(redis.XMessage{
		ID: "2001-0",
		Values: map[string]any{
			"messageType":  "PlaceOrder",
			"partitionKey": "pair-1",
			"commandSeq":   "2",
			"payload":      `{"tradingPairId":"pair-1","market":"BTC_USDT","orderId":"bid-1","userId":"u1","side":"BUY","type":"LIMIT","timeInForce":"GTC","price":"59000","quantity":"1.5","orderSequence":"1"}`,
		},
	}); err != nil {
		t.Fatalf("PlaceOrder failed: %v", err)
	}

	if _, err := c.executeCommand(redis.XMessage{
		ID: "2002-0",
		Values: map[string]any{
			"messageType":  "PlaceOrder",
			"partitionKey": "pair-1",
			"commandSeq":   "3",
			"payload":      `{"tradingPairId":"pair-1","market":"BTC_USDT","orderId":"stop-1","userId":"u1","side":"BUY","type":"STOP_LIMIT","stopPrice":"62000","price":"62500","quantity":"0.5","orderSequence":"2"}`,
		},
	}); err != nil {
		t.Fatalf("PlaceOrder STOP_LIMIT failed: %v", err)
	}

	snap := c.buildSnapshot("2002-0")

	restored := New(nil, nil)
	restored.restoreSnapshot(snap)

	eng := restored.engines["pair-1"]
	if eng == nil {
		t.Fatalf("expected pair-1 after restoreSnapshot")
	}
	if eng.LastProcessedCmdSeq != 3 || eng.LastBookSequence != 1 {
		t.Fatalf("expected sequences 3/1, got %d/%d", eng.LastProcessedCmdSeq, eng.LastBookSequence)
	}
	if eng.StepSize.Cmp(fixed.MustParse("0.001")) != 0 {
		t.Fatalf("expected restored StepSize=0.001, got %s", eng.StepSize.String())
	}
	bid, ok := eng.Book.ActiveOrders["bid-1"]
	if !ok || bid.Side != orderbook.Buy || bid.RemainingQuantity.Cmp(fixed.MustParse("1.5")) != 0 {
		t.Fatalf("expected restored bid-1 with remaining 1.5, got %+v", bid)
	}
	if len(eng.StopOrders) != 1 || eng.StopOrders[0].OrderID != "stop-1" || eng.StopOrders[0].TriggerDirection != orderbook.TriggerGTE {
		t.Fatalf("expected restored stop-1 GTE order, got %+v", eng.StopOrders)
	}
	if restored.lastSnapshotStreamID != "2002-0" {
		t.Fatalf("expected lastSnapshotStreamID=2002-0, got %s", restored.lastSnapshotStreamID)
	}
}

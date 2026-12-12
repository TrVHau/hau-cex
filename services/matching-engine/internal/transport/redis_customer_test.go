package transport

import (
	"encoding/json"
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

func TestSnapshotBuildAndRestorePreservesOcoAndTrailingStop(t *testing.T) {
	c := New(nil, nil)
	if _, err := c.executeCommand(redis.XMessage{
		ID: "3000-0",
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
		ID: "3001-0",
		Values: map[string]any{
			"messageType":  "PlaceOco",
			"partitionKey": "pair-1",
			"commandSeq":   "2",
			"payload":      `{"tradingPairId":"pair-1","market":"BTC_USDT","ocoGroupId":"oco-g1","userId":"u1","side":"SELL","quantity":"0.5","limitOrderId":"oco-l1","limitPrice":"70000","limitTimeInForce":"GTC","limitOrderSequence":"1","stopOrderId":"oco-s1","stopPrice":"58000","stopLimitPrice":"57500","stopOrderSequence":"2"}`,
		},
	}); err != nil {
		t.Fatalf("PlaceOco failed: %v", err)
	}

	if _, err := c.executeCommand(redis.XMessage{
		ID: "3002-0",
		Values: map[string]any{
			"messageType":  "PlaceOrder",
			"partitionKey": "pair-1",
			"commandSeq":   "3",
			"payload":      `{"tradingPairId":"pair-1","market":"BTC_USDT","orderId":"trail-1","userId":"u2","side":"SELL","type":"TRAILING_STOP","timeInForce":"GTC","price":"0","quantity":"0.25","callbackRate":"5","activationPrice":"65000","orderSequence":"3"}`,
		},
	}); err != nil {
		t.Fatalf("PlaceOrder TRAILING_STOP failed: %v", err)
	}

	snap := c.buildSnapshot("3002-0")
	encoded, err := json.Marshal(snap)
	if err != nil {
		t.Fatalf("json.Marshal snapshot failed: %v", err)
	}
	var decoded SnapshotDocument
	if err := json.Unmarshal(encoded, &decoded); err != nil {
		t.Fatalf("json.Unmarshal snapshot failed: %v", err)
	}

	restored := New(nil, nil)
	restored.restoreSnapshot(decoded)
	eng := restored.engines["pair-1"]
	if eng == nil {
		t.Fatalf("expected pair-1 restored")
	}

	limitOrd, ok := eng.Book.ActiveOrders["oco-l1"]
	if !ok || limitOrd.OcoGroupID != "oco-g1" || limitOrd.LinkedOrderID != "oco-s1" {
		t.Fatalf("expected OCO limit leg links preserved, got %+v", limitOrd)
	}

	var restoredOcoStop, restoredTrail *orderbook.Order
	for _, s := range eng.StopOrders {
		if s.OrderID == "oco-s1" {
			restoredOcoStop = s
		}
		if s.OrderID == "trail-1" {
			restoredTrail = s
		}
	}
	if restoredOcoStop == nil || restoredOcoStop.OcoGroupID != "oco-g1" || restoredOcoStop.LinkedOrderID != "oco-l1" {
		t.Fatalf("expected OCO stop leg links preserved, got %+v", restoredOcoStop)
	}
	if restoredTrail == nil ||
		restoredTrail.Type != orderbook.TypeTrailingStop ||
		restoredTrail.CallbackRate.Cmp(fixed.MustParse("5")) != 0 ||
		restoredTrail.ActivationPrice.Cmp(fixed.MustParse("65000")) != 0 ||
		!restoredTrail.TriggerMarketOrder {
		t.Fatalf("expected TRAILING_STOP metadata preserved, got %+v", restoredTrail)
	}
}

func TestFindInFlightEventsReturnsStoredBatchOnDuplicate(t *testing.T) {
	c := New(nil, nil)
	if _, err := c.executeCommand(redis.XMessage{
		ID: "4000-0",
		Values: map[string]any{
			"messageType":  "OpenMarket",
			"partitionKey": "pair-1",
			"commandSeq":   "1",
			"payload":      `{"tradingPairId":"pair-1","market":"BTC_USDT","stepSize":"0.001"}`,
		},
	}); err != nil {
		t.Fatalf("OpenMarket failed: %v", err)
	}

	placeMsg := redis.XMessage{
		ID: "4001-0",
		Values: map[string]any{
			"messageType":  "PlaceOrder",
			"partitionKey": "pair-1",
			"commandSeq":   "2",
			"payload":      `{"tradingPairId":"pair-1","market":"BTC_USDT","orderId":"bid-inf","userId":"u1","side":"BUY","type":"LIMIT","timeInForce":"GTC","price":"50000","quantity":"1","orderSequence":"1"}`,
		},
	}
	firstEvents, err := c.executeCommand(placeMsg)
	if err != nil || len(firstEvents) == 0 {
		t.Fatalf("expected events on first execution, got len=%d err=%v", len(firstEvents), err)
	}

	// Simulate retry after in-memory execution before PublishBatch completed
	dupEvents, err := c.executeCommand(placeMsg)
	if err != nil || dupEvents != nil {
		t.Fatalf("expected nil on duplicate executeCommand, got len=%d err=%v", len(dupEvents), err)
	}
	cached := c.findInFlightEvents(placeMsg)
	if len(cached) != len(firstEvents) || cached[0].MessageID != firstEvents[0].MessageID {
		t.Fatalf("expected identical InFlight events on retry, got %+v vs %+v", cached, firstEvents)
	}

	// Verify clearInFlightIfMatching only clears matching sequence
	nonMatchMsg := redis.XMessage{
		ID: "4001-1",
		Values: map[string]any{
			"partitionKey": "pair-1",
			"commandSeq":   "1",
		},
	}
	c.clearInFlightIfMatching(nonMatchMsg)
	if len(c.findInFlightEvents(placeMsg)) == 0 {
		t.Fatalf("expected non-matching clearInFlightIfMatching not to clear InFlight")
	}
	c.clearInFlightIfMatching(placeMsg)
	if len(c.findInFlightEvents(placeMsg)) != 0 {
		t.Fatalf("expected matching clearInFlightIfMatching to clear InFlight")
	}
}

func TestSnapshotRoundTripPreservesInFlightBatch(t *testing.T) {
	c := New(nil, nil)
	if _, err := c.executeCommand(redis.XMessage{
		ID: "5000-0",
		Values: map[string]any{
			"messageType":  "OpenMarket",
			"partitionKey": "pair-1",
			"commandSeq":   "1",
			"payload":      `{"tradingPairId":"pair-1","market":"BTC_USDT","stepSize":"0.00001"}`,
		},
	}); err != nil {
		t.Fatalf("open market: %v", err)
	}
	placeMsg := redis.XMessage{
		ID: "5001-0",
		Values: map[string]any{
			"messageType":  "PlaceOrder",
			"partitionKey": "pair-1",
			"commandSeq":   "2",
			"payload":      `{"tradingPairId":"pair-1","market":"BTC_USDT","orderId":"bid-snap-inf","userId":"u1","side":"BUY","type":"LIMIT","timeInForce":"GTC","price":"50000","quantity":"1","orderSequence":"1"}`,
		},
	}
	firstEvents, err := c.executeCommand(placeMsg)
	if err != nil || len(firstEvents) == 0 {
		t.Fatalf("expected events on first execution, got len=%d err=%v", len(firstEvents), err)
	}

	raw, err := json.Marshal(c.buildSnapshot("5000-0"))
	if err != nil {
		t.Fatalf("marshal snapshot: %v", err)
	}
	var doc SnapshotDocument
	if err := json.Unmarshal(raw, &doc); err != nil {
		t.Fatalf("unmarshal snapshot: %v", err)
	}

	restored := New(nil, nil)
	restored.restoreSnapshot(doc)

	dupEvents, err := restored.executeCommand(placeMsg)
	if err != nil || dupEvents != nil {
		t.Fatalf("expected duplicate executeCommand after restore, got len=%d err=%v", len(dupEvents), err)
	}
	cached := restored.findInFlightEvents(placeMsg)
	if len(cached) != len(firstEvents) || cached[0].MessageID != firstEvents[0].MessageID {
		t.Fatalf("expected InFlight events restored across snapshot, got %+v vs %+v", cached, firstEvents)
	}
}

func TestUnackedMsgsIsolatedAcrossPairs(t *testing.T) {
	c := New(nil, nil)
	c.markUnacked("10-0", "pair-a")
	c.markUnacked("20-0", "pair-b")

	c.clearUnacked("20-0")
	if !c.hasAnyUnackedState() {
		t.Fatalf("clearing pair-b ack must not clear pair-a unacked state")
	}
	if got := c.unackedMsgs["10-0"]; got != "pair-a" {
		t.Fatalf("expected 10-0 still unacked for pair-a, got %q", got)
	}

	c.clearUnacked("10-0")
	if c.hasAnyUnackedState() {
		t.Fatalf("expected all unacked state cleared after pair-a ack")
	}
}

func TestPrepareEventsForDispatchCompensatesSequenceGapOrders(t *testing.T) {
	c := New(nil, nil)
	if _, err := c.executeCommand(redis.XMessage{
		ID: "6000-0",
		Values: map[string]any{
			"messageType":  "OpenMarket",
			"partitionKey": "pair-gap",
			"commandSeq":   "1",
			"payload":      `{"tradingPairId":"pair-gap","market":"BTC_USDT","stepSize":"0.001"}`,
		},
	}); err != nil {
		t.Fatalf("open market: %v", err)
	}

	placeGapMsg := redis.XMessage{
		ID: "6001-0",
		Values: map[string]any{
			"messageType":  "PlaceOrder",
			"partitionKey": "pair-gap",
			"commandSeq":   "3",
			"payload":      `{"tradingPairId":"pair-gap","market":"BTC_USDT","orderId":"ord-gap-1","userId":"u1","side":"BUY","type":"LIMIT","timeInForce":"GTC","price":"50000","quantity":"1","orderSequence":"1"}`,
		},
	}
	rawEvents, err := c.executeCommand(placeGapMsg)
	if err != nil {
		t.Fatalf("executeCommand gap place: %v", err)
	}
	events, isGap, code, _ := c.prepareEventsForDispatch(placeGapMsg, rawEvents)
	if !isGap || code != "COMMAND_SEQUENCE_GAP" {
		t.Fatalf("expected COMMAND_SEQUENCE_GAP flag, got isGap=%v code=%q", isGap, code)
	}
	if len(events) != 2 || events[0].MessageType != "EngineFailed" || events[1].MessageType != "OrderRejected" {
		t.Fatalf("expected [EngineFailed OrderRejected], got %+v", events)
	}
	rejPayload := events[1].Payload.(pair.OrderRejectedPayload)
	if rejPayload.OrderID != "ord-gap-1" || rejPayload.ReasonCode != "COMMAND_SEQUENCE_GAP" {
		t.Fatalf("unexpected compensation OrderRejected payload: %+v", rejPayload)
	}

	// Retry must reuse cached batch MessageIDs for downstream idempotency
	retryRaw, err := c.executeCommand(placeGapMsg)
	if err != nil {
		t.Fatalf("retry executeCommand: %v", err)
	}
	retryEvents, retryGap, _, _ := c.prepareEventsForDispatch(placeGapMsg, retryRaw)
	if !retryGap || len(retryEvents) != 2 || retryEvents[1].MessageID != events[1].MessageID {
		t.Fatalf("expected deterministic cached gap events on retry, got %+v vs %+v", retryEvents, events)
	}

	// Verify AmendOrder and PlaceOco compensations as well
	amendGapMsg := redis.XMessage{
		ID: "6002-0",
		Values: map[string]any{
			"messageType":  "AmendOrder",
			"partitionKey": "pair-gap",
			"commandSeq":   "4",
			"payload":      `{"tradingPairId":"pair-gap","market":"BTC_USDT","orderId":"ord-amend-gap","userId":"u1","price":"51000","preLockedDelta":"100"}`,
		},
	}
	amendRaw, err := c.executeCommand(amendGapMsg)
	if err != nil {
		t.Fatalf("executeCommand gap amend: %v", err)
	}
	amendEvents, amendGap, _, _ := c.prepareEventsForDispatch(amendGapMsg, amendRaw)
	if !amendGap || len(amendEvents) != 2 || amendEvents[1].MessageType != "AmendOrderRejected" {
		t.Fatalf("expected [EngineFailed AmendOrderRejected], got %+v", amendEvents)
	}
	amendRej := amendEvents[1].Payload.(pair.AmendOrderRejectedPayload)
	if amendRej.OrderID != "ord-amend-gap" || amendRej.PreLockedDelta != "100" {
		t.Fatalf("unexpected AmendOrderRejected compensation: %+v", amendRej)
	}
}

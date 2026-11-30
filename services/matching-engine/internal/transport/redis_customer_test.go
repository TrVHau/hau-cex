package transport

import (
	"testing"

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

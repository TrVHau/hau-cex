package transport

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"strconv"
	"time"

	"github.com/TrVHau/hau-cex/services/matching-engine/internal/metrics"
	"github.com/TrVHau/hau-cex/services/matching-engine/internal/message"
	"github.com/TrVHau/hau-cex/services/matching-engine/internal/pair"
	"github.com/TrVHau/hau-cex/services/matching-engine/internal/publisher"
	"github.com/redis/go-redis/v9"
)

const (
	EngineCommandsStream = "stream:engine:commands"
	CommandGroup         = "matching-engine-v1"
	CustomerName         = "engine-1"
)

type Customer struct {
	redis                 *redis.Client
	publisher             *publisher.Publisher
	engines               map[string]*pair.PairEngine // pairId -> engine
	lastSnapshotStreamID  string
	lastAckedStreamID     string
	commandsSinceSnapshot int
	hasUnackedState       bool
}

func New(redisClient *redis.Client, pub *publisher.Publisher) *Customer {
	return &Customer{
		redis:     redisClient,
		publisher: pub,
		engines:   make(map[string]*pair.PairEngine),
	}
}

// Run consumes engine commands from Redis Streams, dispatches to PairEngine,
// publishes events, then ACKs. Blocks until ctx is cancelled.
func (c *Customer) Run(ctx context.Context) error {
	err := c.redis.XGroupCreateMkStream(ctx, EngineCommandsStream, CommandGroup, "0").Err()
	if err != nil && err.Error() != "BUSYGROUP Consumer Group name already exists" {
		return fmt.Errorf("create consumer group: %w", err)
	}

	// Phase 0: Replay all existing stream commands to recover in-memory books and sequence state
	if err := c.recoverHistory(ctx); err != nil {
		return err
	}

	// Phase 1: recover pending (PEL) messages from previous run before reading new ones
	if err := c.drainPending(ctx); err != nil {
		return err
	}

	// Phase 2: consume new messages
	for {
		result, err := c.redis.XReadGroup(
			ctx,
			&redis.XReadGroupArgs{
				Group:    CommandGroup,
				Consumer: CustomerName,
				Streams:  []string{EngineCommandsStream, ">"},
				Count:    10,
				Block:    200 * time.Millisecond,
			},
		).Result()

		if err != nil {
			// Context cancelled — persist snapshot before exit only when no unpublished command mutation exists
			if errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
				if !c.hasUnackedState {
					c.saveSnapshot(ctx)
				}
				return nil
			}
			// No new messages — continue polling
			if errors.Is(err, redis.Nil) {
				continue
			}
			return fmt.Errorf("read command stream: %w", err)
		}

		for _, stream := range result {
			batchFailed := false
			for _, msg := range stream.Messages {
				if err := c.dispatch(ctx, msg); err != nil {
					// Keep failed command in PEL and stop advancing the stream batch; retry drainPending first.
					log.Printf("failed to process msg %s: %v", msg.ID, err)
					batchFailed = true
					break
				}
			}
			if batchFailed {
				select {
				case <-ctx.Done():
					return nil
				case <-time.After(200 * time.Millisecond):
				}
				if err := c.drainPending(ctx); err != nil {
					log.Printf("drainPending retry failed: %v", err)
				}
			}
		}
	}
}

// drainPending reprocesses any messages that are in the PEL (pending entry list)
// from a previous consumer run. Reads with ID "0" until no more pending msgs.
func (c *Customer) drainPending(ctx context.Context) error {
	for {
		result, err := c.redis.XReadGroup(
			ctx,
			&redis.XReadGroupArgs{
				Group:    CommandGroup,
				Consumer: CustomerName,
				Streams:  []string{EngineCommandsStream, "0"},
				Count:    10,
				Block:    0, // non-blocking
			},
		).Result()

		if err != nil {
			if errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
				return nil
			}
			if errors.Is(err, redis.Nil) {
				return nil // no pending messages
			}
			return fmt.Errorf("drain pending: %w", err)
		}

		if len(result) == 0 || len(result[0].Messages) == 0 {
			return nil // drained
		}

		for _, stream := range result {
			for _, msg := range stream.Messages {
				if err := c.dispatch(ctx, msg); err != nil {
					return err
				}
			}
		}
	}
}

// recoverHistory replays previously delivered (and already ACKed) commands from
// stream:engine:commands up to the consumer group's lastDeliveredID to reconstruct
// in-memory order books and sequence counters without re-publishing events or
// swallowing un-ACKed PEL messages.
func (c *Customer) recoverHistory(ctx context.Context) error {
	lastDeliveredID, err := c.groupLastDeliveredID(ctx)
	if err != nil {
		return err
	}
	if lastDeliveredID == "" || lastDeliveredID == "0-0" {
		return nil
	}

	pendingIDs, err := c.pendingMessageIDs(ctx)
	if err != nil {
		return err
	}

	snapshotStreamID, hasSnapshot, err := c.loadSnapshot(ctx)
	if err != nil {
		return err
	}

	rangeStart := "-"
	if hasSnapshot {
		if snapshotStreamID == lastDeliveredID {
			c.lastAckedStreamID = lastDeliveredID
			log.Printf("Restored engine snapshot at %s (0 delta commands to replay). Active pairs: %d", snapshotStreamID, len(c.engines))
			return nil
		}
		rangeStart = "(" + snapshotStreamID
	}

	msgs, err := c.redis.XRange(ctx, EngineCommandsStream, rangeStart, lastDeliveredID).Result()
	if err != nil {
		if errors.Is(err, redis.Nil) {
			return nil
		}
		return fmt.Errorf("recover history: %w", err)
	}

	replayMsgs := filterReplayMessages(msgs, pendingIDs)
	if len(replayMsgs) == 0 && !hasSnapshot {
		return nil
	}

	log.Printf(
		"Recovering engine (snapshot=%v from %q): replaying %d delta commands up to %s (skipping %d PEL entries)...",
		hasSnapshot,
		snapshotStreamID,
		len(replayMsgs),
		lastDeliveredID,
		len(msgs)-len(replayMsgs),
	)
	for _, msg := range replayMsgs {
		if _, err := c.executeCommand(msg); err != nil {
			log.Printf("warning: error during history replay for msg %s: %v", msg.ID, err)
		} else {
			c.lastAckedStreamID = msg.ID
			metrics.Global.SnapshotReplayed.Add(1)
		}
	}
	if len(replayMsgs) == 0 && hasSnapshot {
		c.lastAckedStreamID = lastDeliveredID
	}
	c.updateGauges()

	// Preserve recovered pair.State (e.g. StateSuspended / StateFailed) and sync snapshot when book exists
	for _, engine := range c.engines {
		if engine.Book == nil {
			continue
		}
		event := pair.BuildOrderBookChanged(engine, engine.LastProcessedCmdSeq)
		if err := c.publisher.PublishBatch(ctx, []message.EventEnvelope{event}); err != nil {
			log.Printf("warning: publish recovered orderbook snapshot failed: %v", err)
		}
	}

	log.Printf("Engine recovery complete. Active pairs: %d. Group cursor preserved at %s", len(c.engines), lastDeliveredID)
	return nil
}

func (c *Customer) groupLastDeliveredID(ctx context.Context) (string, error) {
	groups, err := c.redis.XInfoGroups(ctx, EngineCommandsStream).Result()
	if err != nil {
		if errors.Is(err, redis.Nil) {
			return "", nil
		}
		return "", fmt.Errorf("xinfo groups: %w", err)
	}
	for _, g := range groups {
		if g.Name == CommandGroup {
			return g.LastDeliveredID, nil
		}
	}
	return "", nil
}

func (c *Customer) pendingMessageIDs(ctx context.Context) (map[string]struct{}, error) {
	summary, err := c.redis.XPending(ctx, EngineCommandsStream, CommandGroup).Result()
	if err != nil {
		if errors.Is(err, redis.Nil) {
			return nil, nil
		}
		return nil, fmt.Errorf("xpending summary: %w", err)
	}
	if summary.Count == 0 {
		return nil, nil
	}

	ext, err := c.redis.XPendingExt(ctx, &redis.XPendingExtArgs{
		Stream: EngineCommandsStream,
		Group:  CommandGroup,
		Start:  "-",
		End:    "+",
		Count:  summary.Count,
	}).Result()
	if err != nil && !errors.Is(err, redis.Nil) {
		return nil, fmt.Errorf("xpending ext: %w", err)
	}

	pending := make(map[string]struct{}, len(ext))
	for _, p := range ext {
		pending[p.ID] = struct{}{}
	}
	return pending, nil
}

func filterReplayMessages(msgs []redis.XMessage, pendingIDs map[string]struct{}) []redis.XMessage {
	if len(pendingIDs) == 0 {
		return msgs
	}
	out := make([]redis.XMessage, 0, len(msgs))
	for _, msg := range msgs {
		if _, isPending := pendingIDs[msg.ID]; !isPending {
			out = append(out, msg)
		}
	}
	return out
}

func (c *Customer) executeCommand(msg redis.XMessage) ([]message.EventEnvelope, error) {
	// 1. Extract fields from Redis message
	messageType, ok := msg.Values["messageType"].(string)
	if !ok {
		return nil, fmt.Errorf("invalid messageType")
	}

	partitionKey, ok := msg.Values["partitionKey"].(string)
	if !ok {
		return nil, fmt.Errorf("invalid partitionKey")
	}

	commandSeqStr, ok := msg.Values["commandSeq"].(string)
	if !ok {
		return nil, fmt.Errorf("invalid commandSeq")
	}

	payload, ok := msg.Values["payload"].(string)
	if !ok {
		return nil, fmt.Errorf("invalid payload")
	}

	// 2. Parse command sequence
	commandSeq, err := strconv.ParseUint(commandSeqStr, 10, 64)
	if err != nil {
		return nil, fmt.Errorf("invalid commandSeq %q: %w", commandSeqStr, err)
	}

	// 3. partitionKey is the tradingPairId
	pairID := partitionKey

	// 4. Get or create PairEngine for this pair
	engine, ok := c.engines[pairID]
	if !ok {
		engine = &pair.PairEngine{
			PairID: pairID,
			State:  pair.StateRecovering,
		}
		c.engines[pairID] = engine
	}

	// 5. Dispatch to the correct handler
	var events []message.EventEnvelope

	switch messageType {
	case "OpenMarket":
		var command message.OpenMarketCommand
		if err := json.Unmarshal([]byte(payload), &command); err != nil {
			return nil, fmt.Errorf("unmarshal OpenMarket: %w", err)
		}
		events = engine.HandleOpenMarket(command, commandSeq)

	case "PlaceOrder":
		var command message.PlaceOrderCommand
		if err := json.Unmarshal([]byte(payload), &command); err != nil {
			return nil, fmt.Errorf("unmarshal PlaceOrder: %w", err)
		}
		events = engine.HandlePlaceOrder(command, commandSeq)

	case "PlaceOco":
		var command message.PlaceOcoCommand
		if err := json.Unmarshal([]byte(payload), &command); err != nil {
			return nil, fmt.Errorf("unmarshal PlaceOco: %w", err)
		}
		events = engine.HandlePlaceOco(command, commandSeq)

	case "CancelOrder":
		var command message.CancelOrderCommand
		if err := json.Unmarshal([]byte(payload), &command); err != nil {
			return nil, fmt.Errorf("unmarshal CancelOrder: %w", err)
		}
		events = engine.HandleCancelOrder(command, commandSeq)

	case "AmendOrder":
		var command message.AmendOrderCommand
		if err := json.Unmarshal([]byte(payload), &command); err != nil {
			return nil, fmt.Errorf("unmarshal AmendOrder: %w", err)
		}
		events = engine.HandleAmendOrder(command, commandSeq)

	case "SuspendMarket":
		var command message.SuspendMarketCommand
		if err := json.Unmarshal([]byte(payload), &command); err != nil {
			return nil, fmt.Errorf("unmarshal SuspendMarket: %w", err)
		}
		events = engine.HandleSuspendMarket(command, commandSeq)

	default:
		return nil, fmt.Errorf("unknown message type: %s", messageType)
	}

	return events, nil
}

func (c *Customer) findInFlightEvents(msg redis.XMessage) []message.EventEnvelope {
	pairID, _ := msg.Values["partitionKey"].(string)
	cmdSeqStr, _ := msg.Values["commandSeq"].(string)
	cmdSeq, err := strconv.ParseUint(cmdSeqStr, 10, 64)
	if err != nil || pairID == "" {
		return nil
	}
	eng, ok := c.engines[pairID]
	if !ok || eng.InFlight == nil || eng.InFlight.CommandSequence != cmdSeq {
		return nil
	}
	return eng.InFlight.Events
}

func (c *Customer) dispatch(
	ctx context.Context,
	msg redis.XMessage,
) error {
	cmdStart := time.Now()
	events, err := c.executeCommand(msg)
	if err != nil {
		return err
	}
	if len(events) > 0 {
		c.hasUnackedState = true
	} else if c.hasUnackedState {
		// Retry of an in-memory committed command whose prior PublishBatch/ACK did not complete
		if cached := c.findInFlightEvents(msg); len(cached) > 0 {
			events = cached
		}
	}
	metrics.Global.ObserveCommandDuration(time.Since(cmdStart))

	// Complete publish + ACK with a bounded detached context so SIGTERM does not split state & stream ACK
	ioCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()

	// Nil return from handler with no pending InFlight batch means already-published duplicate — ACK and move on
	if len(events) == 0 {
		if err := c.ack(ioCtx, msg.ID); err != nil {
			return err
		}
		c.hasUnackedState = false
		return nil
	}

	// Publish events — ACK only after successful publish
	if err := c.publisher.PublishBatch(ioCtx, events); err != nil {
		return fmt.Errorf("publish events: %w", err)
	}

	if err := c.ack(ioCtx, msg.ID); err != nil {
		return err
	}
	c.hasUnackedState = false

	metrics.Global.CommandsTotal.Add(1)
	for _, ev := range events {
		switch ev.MessageType {
		case "TradeCreated":
			metrics.Global.TradesTotal.Add(1)
		case "OrderRejected":
			metrics.Global.RejectedTotal.Add(1)
		}
	}
	c.updateGauges()

	c.lastAckedStreamID = msg.ID
	c.commandsSinceSnapshot++
	if c.commandsSinceSnapshot >= SnapshotCommandInterval {
		c.saveSnapshot(ctx)
		c.commandsSinceSnapshot = 0
	}

	return nil
}

func (c *Customer) ack(ctx context.Context, msgID string) error {
	return c.redis.XAck(ctx, EngineCommandsStream, CommandGroup, msgID).Err()
}

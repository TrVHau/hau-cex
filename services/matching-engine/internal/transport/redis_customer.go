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
	EngineCommandsStream    = "stream:engine:commands"
	EngineCommandsDLQStream = "stream:engine:commands:dlq"
	CommandGroup            = "matching-engine-v1"
	CustomerName            = "engine-1"
)

type Customer struct {
	redis                 *redis.Client
	publisher             *publisher.Publisher
	engines               map[string]*pair.PairEngine // pairId -> engine
	lastSnapshotStreamID  string
	lastAckedStreamID     string
	commandsSinceSnapshot int
	unackedMsgs           map[string]string                // stream msg ID -> pair ID
	unackedGapEvents      map[string][]message.EventEnvelope // cached gap + rejection batch until DLQ+ACK
}

func New(redisClient *redis.Client, pub *publisher.Publisher) *Customer {
	return &Customer{
		redis:            redisClient,
		publisher:        pub,
		engines:          make(map[string]*pair.PairEngine),
		unackedMsgs:      make(map[string]string),
		unackedGapEvents: make(map[string][]message.EventEnvelope),
	}
}

// Run consumes engine commands from Redis Streams, dispatches to PairEngine,
// publishes events, then ACKs. Blocks until ctx is cancelled.
func (c *Customer) Run(ctx context.Context) error {
	err := c.redis.XGroupCreateMkStream(ctx, EngineCommandsStream, CommandGroup, "0").Err()
	if err != nil && !redis.HasErrorPrefix(err, "BUSYGROUP") {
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
				if !c.hasAnyUnackedState() {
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
					// Keep failed command in PEL and stop advancing the stream batch; retry drainPending until clear.
					log.Printf("failed to process msg %s: %v", msg.ID, err)
					batchFailed = true
					break
				}
			}
			if batchFailed {
				for backoff := 200 * time.Millisecond; ; backoff = min(backoff*2, 2*time.Second) {
					select {
					case <-ctx.Done():
						return nil
					case <-time.After(backoff):
					}
					if err := c.drainPending(ctx); err != nil {
						log.Printf("drainPending retry failed: %v", err)
						continue
					}
					if ctx.Err() != nil {
						return nil
					}
					break
				}
				break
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

func unmarshalAndHandle[T any](
	payload string,
	cmdName string,
	handler func(T, uint64) []message.EventEnvelope,
	cmdSeq uint64,
) ([]message.EventEnvelope, error) {
	var command T
	if err := json.Unmarshal([]byte(payload), &command); err != nil {
		return nil, fmt.Errorf("unmarshal %s: %w", cmdName, err)
	}
	return handler(command, cmdSeq), nil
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
	switch messageType {
	case "OpenMarket":
		return unmarshalAndHandle(payload, messageType, engine.HandleOpenMarket, commandSeq)
	case "PlaceOrder":
		return unmarshalAndHandle(payload, messageType, engine.HandlePlaceOrder, commandSeq)
	case "PlaceOco":
		return unmarshalAndHandle(payload, messageType, engine.HandlePlaceOco, commandSeq)
	case "CancelOrder":
		return unmarshalAndHandle(payload, messageType, engine.HandleCancelOrder, commandSeq)
	case "AmendOrder":
		return unmarshalAndHandle(payload, messageType, engine.HandleAmendOrder, commandSeq)
	case "SuspendMarket":
		return unmarshalAndHandle(payload, messageType, engine.HandleSuspendMarket, commandSeq)
	default:
		return nil, fmt.Errorf("unknown message type: %s", messageType)
	}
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

func (c *Customer) markUnacked(msgID, pairID string) {
	if msgID == "" {
		return
	}
	if c.unackedMsgs == nil {
		c.unackedMsgs = make(map[string]string)
	}
	c.unackedMsgs[msgID] = pairID
}

func (c *Customer) clearUnacked(msgID string) {
	delete(c.unackedMsgs, msgID)
}

func (c *Customer) hasAnyUnackedState() bool {
	return len(c.unackedMsgs) > 0
}

func (c *Customer) clearInFlightIfMatching(msg redis.XMessage) {
	pairID, _ := msg.Values["partitionKey"].(string)
	cmdSeqStr, _ := msg.Values["commandSeq"].(string)
	cmdSeq, err := strconv.ParseUint(cmdSeqStr, 10, 64)
	if err != nil || pairID == "" {
		return
	}
	eng, ok := c.engines[pairID]
	if ok && eng.InFlight != nil && eng.InFlight.CommandSequence == cmdSeq {
		eng.InFlight = nil
	}
}

func extractSequenceGapFailure(events []message.EventEnvelope) (string, string, bool) {
	for _, ev := range events {
		if ev.MessageType != "EngineFailed" {
			continue
		}
		if p, ok := ev.Payload.(pair.EngineFailedPayload); ok && p.FailureCode == "COMMAND_SEQUENCE_GAP" {
			return p.FailureCode, p.FailureMessage, true
		}
	}
	return "", "", false
}

func (c *Customer) prepareEventsForDispatch(
	msg redis.XMessage,
	events []message.EventEnvelope,
) ([]message.EventEnvelope, bool, string, string) {
	failureCode, failureMsg, isSeqGap := extractSequenceGapFailure(events)
	if !isSeqGap {
		return events, false, "", ""
	}
	if cached, ok := c.unackedGapEvents[msg.ID]; ok && len(cached) > 0 {
		return cached, true, failureCode, failureMsg
	}

	pairID, _ := msg.Values["partitionKey"].(string)
	msgType, _ := msg.Values["messageType"].(string)
	payloadStr, _ := msg.Values["payload"].(string)
	cmdSeqStr, _ := msg.Values["commandSeq"].(string)
	cmdSeq, _ := strconv.ParseUint(cmdSeqStr, 10, 64)

	eng := c.engines[pairID]
	compEvents, err := pair.BuildSequenceGapRejectionEvents(eng, msgType, []byte(payloadStr), cmdSeq)
	if err != nil {
		log.Printf("warning: failed to build sequence-gap compensation for msg %s (%s): %v", msg.ID, msgType, err)
	}
	combined := append(events, compEvents...)
	if c.unackedGapEvents == nil {
		c.unackedGapEvents = make(map[string][]message.EventEnvelope)
	}
	c.unackedGapEvents[msg.ID] = combined
	return combined, true, failureCode, failureMsg
}

func (c *Customer) quarantineGapCommand(
	ctx context.Context,
	msg redis.XMessage,
	failureCode string,
	failureMessage string,
) error {
	return c.redis.XAdd(ctx, &redis.XAddArgs{
		Stream: EngineCommandsDLQStream,
		Values: map[string]any{
			"streamMsgId":    msg.ID,
			"messageType":    msg.Values["messageType"],
			"partitionKey":   msg.Values["partitionKey"],
			"commandSeq":     msg.Values["commandSeq"],
			"payload":        msg.Values["payload"],
			"failureCode":    failureCode,
			"failureMessage": failureMessage,
			"quarantinedAt":  time.Now().UTC().Format(time.RFC3339Nano),
		},
	}).Err()
}

func (c *Customer) dispatch(
	ctx context.Context,
	msg redis.XMessage,
) error {
	pairID, _ := msg.Values["partitionKey"].(string)
	cmdStart := time.Now()
	events, err := c.executeCommand(msg)
	if err != nil {
		return err
	}
	var isSeqGap bool
	var gapCode, gapMsg string
	if len(events) > 0 {
		events, isSeqGap, gapCode, gapMsg = c.prepareEventsForDispatch(msg, events)
		c.markUnacked(msg.ID, pairID)
	} else if cached := c.findInFlightEvents(msg); len(cached) > 0 {
		// Retry of an in-memory committed command whose prior PublishBatch/ACK did not complete
		events = cached
		c.markUnacked(msg.ID, pairID)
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
		c.clearUnacked(msg.ID)
		return nil
	}

	// Publish events (including gap compensation rejections) before quarantining/ACKing
	if err := c.publisher.PublishBatch(ioCtx, events); err != nil {
		return fmt.Errorf("publish events: %w", err)
	}

	if isSeqGap {
		if err := c.quarantineGapCommand(ioCtx, msg, gapCode, gapMsg); err != nil {
			return fmt.Errorf("quarantine gap command: %w", err)
		}
		log.Printf(
			"quarantined msg %s (pair=%s) to %s after emitting %s and lock compensation",
			msg.ID,
			pairID,
			EngineCommandsDLQStream,
			gapCode,
		)
	}

	if err := c.ack(ioCtx, msg.ID); err != nil {
		return err
	}
	delete(c.unackedGapEvents, msg.ID)
	c.clearUnacked(msg.ID)
	c.clearInFlightIfMatching(msg)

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

	if !c.hasAnyUnackedState() {
		c.lastAckedStreamID = msg.ID
	}
	c.commandsSinceSnapshot++
	if c.commandsSinceSnapshot >= SnapshotCommandInterval && !c.hasAnyUnackedState() {
		c.saveSnapshot(ctx)
		c.commandsSinceSnapshot = 0
	}

	return nil
}

func (c *Customer) ack(ctx context.Context, msgID string) error {
	return c.redis.XAck(ctx, EngineCommandsStream, CommandGroup, msgID).Err()
}

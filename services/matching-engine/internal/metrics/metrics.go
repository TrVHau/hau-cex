package metrics

import (
	"fmt"
	"net/http"
	"strings"
	"sync/atomic"
	"time"
)

var commandDurationBoundsUs = [...]int64{50, 100, 250, 500, 1000, 5000}

type Collector struct {
	CommandsTotal      atomic.Uint64
	TradesTotal        atomic.Uint64
	RejectedTotal      atomic.Uint64
	SnapshotsSaved     atomic.Uint64
	SnapshotReplayed   atomic.Uint64
	ActivePairs        atomic.Int64
	RestingOrdersTotal atomic.Int64

	cmdDurationSlots [len(commandDurationBoundsUs) + 1]atomic.Uint64
	cmdDurationSumNs atomic.Uint64
}

var Global = &Collector{}

// ObserveCommandDuration records a single engine command execution time into microsecond histogram buckets.
func (c *Collector) ObserveCommandDuration(d time.Duration) {
	ns := d.Nanoseconds()
	if ns < 0 {
		ns = 0
	}
	c.cmdDurationSumNs.Add(uint64(ns))

	for i, boundUs := range commandDurationBoundsUs {
		if ns <= boundUs*1000 {
			c.cmdDurationSlots[i].Add(1)
			return
		}
	}
	c.cmdDurationSlots[len(commandDurationBoundsUs)].Add(1)
}

// RenderPrometheus renders all metrics in Prometheus 0.0.4 text exposition format.
func (c *Collector) RenderPrometheus() string {
	var b strings.Builder
	fmt.Fprintf(&b,
		"# HELP hau_cex_engine_commands_total Total engine commands processed\n"+
			"# TYPE hau_cex_engine_commands_total counter\n"+
			"hau_cex_engine_commands_total %d\n"+
			"# HELP hau_cex_engine_trades_total Total trades matched by engine\n"+
			"# TYPE hau_cex_engine_trades_total counter\n"+
			"hau_cex_engine_trades_total %d\n"+
			"# HELP hau_cex_engine_orders_rejected_total Total orders rejected by engine\n"+
			"# TYPE hau_cex_engine_orders_rejected_total counter\n"+
			"hau_cex_engine_orders_rejected_total %d\n"+
			"# HELP hau_cex_engine_snapshots_saved_total Total engine snapshots persisted\n"+
			"# TYPE hau_cex_engine_snapshots_saved_total counter\n"+
			"hau_cex_engine_snapshots_saved_total %d\n"+
			"# HELP hau_cex_engine_snapshot_replayed_commands Total delta commands replayed after snapshot\n"+
			"# TYPE hau_cex_engine_snapshot_replayed_commands counter\n"+
			"hau_cex_engine_snapshot_replayed_commands %d\n"+
			"# HELP hau_cex_engine_active_pairs Current number of initialized trading pairs\n"+
			"# TYPE hau_cex_engine_active_pairs gauge\n"+
			"hau_cex_engine_active_pairs %d\n"+
			"# HELP hau_cex_engine_resting_orders Current resting limit orders in orderbooks\n"+
			"# TYPE hau_cex_engine_resting_orders gauge\n"+
			"hau_cex_engine_resting_orders %d\n",
		c.CommandsTotal.Load(),
		c.TradesTotal.Load(),
		c.RejectedTotal.Load(),
		c.SnapshotsSaved.Load(),
		c.SnapshotReplayed.Load(),
		c.ActivePairs.Load(),
		c.RestingOrdersTotal.Load(),
	)

	b.WriteString("# HELP hau_cex_engine_command_duration_us Command execution latency histogram in microseconds\n")
	b.WriteString("# TYPE hau_cex_engine_command_duration_us histogram\n")
	var cumulative uint64
	for i, boundUs := range commandDurationBoundsUs {
		cumulative += c.cmdDurationSlots[i].Load()
		fmt.Fprintf(&b, "hau_cex_engine_command_duration_us_bucket{le=\"%d\"} %d\n", boundUs, cumulative)
	}
	cumulative += c.cmdDurationSlots[len(commandDurationBoundsUs)].Load()
	fmt.Fprintf(&b, "hau_cex_engine_command_duration_us_bucket{le=\"+Inf\"} %d\n", cumulative)
	fmt.Fprintf(&b, "hau_cex_engine_command_duration_us_sum %.3f\n", float64(c.cmdDurationSumNs.Load())/1000.0)
	fmt.Fprintf(&b, "hau_cex_engine_command_duration_us_count %d\n", cumulative)

	return b.String()
}

func ServeMetrics(addr string) *http.Server {
	mux := http.NewServeMux()
	mux.HandleFunc("/metrics", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/plain; version=0.0.4; charset=utf-8")
		_, _ = fmt.Fprint(w, Global.RenderPrometheus())
	})

	srv := &http.Server{Addr: addr, Handler: mux}
	go func() {
		_ = srv.ListenAndServe()
	}()
	return srv
}

package metrics

import (
	"fmt"
	"net/http"
	"sync/atomic"
)

type Collector struct {
	CommandsTotal      atomic.Uint64
	TradesTotal        atomic.Uint64
	RejectedTotal      atomic.Uint64
	SnapshotsSaved     atomic.Uint64
	SnapshotReplayed   atomic.Uint64
	ActivePairs        atomic.Int64
	RestingOrdersTotal atomic.Int64
}

var Global = &Collector{}

func ServeMetrics(addr string) *http.Server {
	mux := http.NewServeMux()
	mux.HandleFunc("/metrics", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/plain; version=0.0.4; charset=utf-8")
		_, _ = fmt.Fprintf(w,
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
			Global.CommandsTotal.Load(),
			Global.TradesTotal.Load(),
			Global.RejectedTotal.Load(),
			Global.SnapshotsSaved.Load(),
			Global.SnapshotReplayed.Load(),
			Global.ActivePairs.Load(),
			Global.RestingOrdersTotal.Load(),
		)
	})

	srv := &http.Server{Addr: addr, Handler: mux}
	go func() {
		_ = srv.ListenAndServe()
	}()
	return srv
}

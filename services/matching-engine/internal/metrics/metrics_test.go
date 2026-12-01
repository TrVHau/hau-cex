package metrics

import (
	"strings"
	"testing"
	"time"
)

func TestCollectorRendersCumulativeCommandDurationHistogram(t *testing.T) {
	c := &Collector{}
	c.CommandsTotal.Add(3)
	c.ObserveCommandDuration(20 * time.Microsecond)   // <= 50us
	c.ObserveCommandDuration(180 * time.Microsecond)  // <= 250us
	c.ObserveCommandDuration(8000 * time.Microsecond) // > 5000us (+Inf)

	out := c.RenderPrometheus()
	expected := []string{
		"# TYPE hau_cex_engine_command_duration_us histogram",
		`hau_cex_engine_command_duration_us_bucket{le="50"} 1`,
		`hau_cex_engine_command_duration_us_bucket{le="100"} 1`,
		`hau_cex_engine_command_duration_us_bucket{le="250"} 2`,
		`hau_cex_engine_command_duration_us_bucket{le="5000"} 2`,
		`hau_cex_engine_command_duration_us_bucket{le="+Inf"} 3`,
		"hau_cex_engine_command_duration_us_sum 8200.000",
		"hau_cex_engine_command_duration_us_count 3",
	}
	for _, needle := range expected {
		if !strings.Contains(out, needle) {
			t.Fatalf("expected Prometheus output to contain %q\nfull output:\n%s", needle, out)
		}
	}
}

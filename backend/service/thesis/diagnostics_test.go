package thesis

import (
	"testing"
	"time"
)

func TestDiagnoseUsesObservedBreachDurationAndRecovery(t *testing.T) {
	start := time.Date(2026, 11, 8, 6, 30, 0, 0, time.UTC)
	limit := 1000.0
	metric := Metric{Key: "rpm", Threshold: &limit, Direction: BelowThreshold}
	sample := func(minutes int, rpm float64) Point {
		return Point{Time: start.Add(time.Duration(minutes) * time.Minute), SampleMinutes: 10, Values: map[string]float64{"rpm": rpm}}
	}
	breach := []Point{sample(0, 765), sample(10, 755), sample(20, 745)}
	for _, tc := range []struct {
		name     string
		points   []Point
		recovery string
	}{
		{"window ends at last breach", breach, "ongoing"},
		{"next sample shows recovery", append(append([]Point{}, breach...), sample(30, 1200)), "recovered"},
		{"missing sample before normal reading", append(append([]Point{}, breach...), sample(40, 1200)), "unknown"},
		{"single breach", breach[:1], "ongoing"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			diagnostic, first := Diagnose("IDF-01", metric, tc.points, start, tc.points[len(tc.points)-1].Time)
			if diagnostic.State != "breach" || diagnostic.DurationBand != "brief" || diagnostic.Recovery != tc.recovery || !first.Equal(start) {
				t.Fatalf("got %#v at %s, want a brief observed breach with recovery %q", diagnostic, first, tc.recovery)
			}
		})
	}
}

package thesis

import (
	"testing"
	"time"
)

func TestExpandedReplay(t *testing.T) {
	dataset := NewDataset()
	if len(dataset.Devices) != 10 || len(dataset.Alerts) != 7 {
		t.Fatalf("got %d devices and %d alerts, want 10 and 7", len(dataset.Devices), len(dataset.Alerts))
	}
	for _, code := range []string{"HPP-01", "HYD-01"} {
		if len(dataset.History[code]) == 0 {
			t.Errorf("%s: missing auxiliary equipment history", code)
		}
	}
	for _, device := range dataset.Devices {
		points := dataset.History[device.Code]
		if len(points) != 2016 {
			t.Fatalf("%s: got %d samples, want 2016", device.Code, len(points))
		}
		for i, point := range points {
			if want := dataset.Start.Add(time.Duration(i) * SampleInterval); !point.Time.Equal(want) {
				t.Fatalf("%s sample %d: got time %v, want %v", device.Code, i, point.Time, want)
			}
			for _, metric := range device.Metrics {
				if _, found := point.Values[metric.Key]; !found {
					t.Fatalf("%s sample %d: missing metric %s", device.Code, i, metric.Key)
				}
			}
		}
	}
	for _, alert := range dataset.Alerts {
		points := dataset.History[alert.DeviceCode]
		var found bool
		for _, point := range points {
			if !breachesThreshold(alert, point.Values[alert.Metric]) {
				continue
			}
			if !point.Time.Equal(alert.OccurredAt) || point.Values[alert.Metric] != alert.Value {
				t.Fatalf("%s: alert does not match first threshold breach", alert.ID)
			}
			found = true
			break
		}
		if !found {
			t.Fatalf("%s: missing threshold breach", alert.ID)
		}
	}
}

func TestExistingIncidentsRemainAtSameSample(t *testing.T) {
	dataset := NewDataset()
	expected := map[string]struct {
		time  string
		value float64
	}{
		"ALM-001": {time: "2026-11-08T14:30:00+08:00", value: 765.9},
		"ALM-002": {time: "2026-11-08T15:00:00+08:00", value: 1253.9},
	}
	for _, alert := range dataset.Alerts {
		want, exists := expected[alert.ID]
		if !exists {
			continue
		}
		if alert.OccurredAt.Format(time.RFC3339) != want.time || alert.Value != want.value {
			t.Errorf("%s: got %v at %v, want %v at %v", alert.ID, alert.Value, alert.OccurredAt, want.value, want.time)
		}
		delete(expected, alert.ID)
	}
	if len(expected) != 0 {
		t.Fatalf("missing original incidents: %v", expected)
	}
}

package thesis

import (
	"math"
	"time"
)

// Diagnostic contains only categorical results from an authorized time window.
type Diagnostic struct {
	DeviceCode   string `json:"deviceCode"`
	Metric       string `json:"metric"`
	State        string `json:"state"`
	Trend        string `json:"trend"`
	DurationBand string `json:"durationBand"`
	Recovery     string `json:"recovery"`
	Redacted     bool   `json:"redacted"`
}

// Diagnose evaluates a measurement without returning values, counts or sample times.
func Diagnose(deviceCode string, metric Metric, points []Point, from, to time.Time) (Diagnostic, time.Time) {
	result := Diagnostic{DeviceCode: deviceCode, Metric: metric.Key, State: "no_data", Trend: "unavailable", DurationBand: "none", Recovery: "unknown", Redacted: true}
	var first, last, low, high float64
	count, violations := 0, 0
	lastBreached := false
	var firstBreach, previousAt time.Time
	var breachDuration, previousCadence time.Duration
	for _, point := range points {
		value, present := point.Values[metric.Key]
		if !present || math.IsNaN(value) || math.IsInf(value, 0) || point.Time.Before(from) || point.Time.After(to) {
			continue
		}
		if count == 0 {
			first, low, high = value, value, value
		}
		last, low, high = value, min(low, value), max(high, value)
		count++
		elapsed := point.Time.Sub(previousAt)
		contiguous := !previousAt.IsZero() && elapsed > 0 && elapsed <= previousCadence
		breached := metric.Threshold != nil && ((metric.Direction == AboveThreshold && value > *metric.Threshold) ||
			(metric.Direction == BelowThreshold && value < *metric.Threshold))
		if breached {
			violations++
			if lastBreached && contiguous {
				breachDuration += elapsed
			}
			if firstBreach.IsZero() {
				firstBreach = point.Time
			}
			result.Recovery = "ongoing"
		} else if lastBreached {
			result.Recovery = "unknown"
			if contiguous {
				result.Recovery = "recovered"
			}
		}
		lastBreached = breached
		previousAt, previousCadence = point.Time, SampleInterval
		if point.SampleMinutes > 0 {
			previousCadence = time.Duration(point.SampleMinutes) * time.Minute
		}
	}
	if count == 0 {
		return result, firstBreach
	}
	if count > 1 {
		result.Trend = "stable"
		switch band := (high - low) * 0.1; {
		case last-first > band:
			result.Trend = "rising"
		case first-last > band:
			result.Trend = "falling"
		}
	}
	switch {
	case metric.Threshold == nil:
		result.State = "unmonitored"
	case violations == 0:
		result.State = "normal"
		result.Recovery = "not_needed"
	default:
		result.State = "breach"
		switch duration := breachDuration; {
		case duration < 30*time.Minute:
			result.DurationBand = "brief"
		case duration < 2*time.Hour:
			result.DurationBand = "sustained"
		default:
			result.DurationBand = "prolonged"
		}
	}
	return result, firstBreach
}

// Clearance resolves the highest level for the exact device and requires the full chain.
func Clearance(access Access, code string) int {
	if !access.Allows(code, UseAnalysis) || !access.Allows(code, ReadKnowledge) {
		return 0
	}
	if !access.Allows(code, ReadKnowledgeL2) {
		return 1
	}
	if !access.Allows(code, ReadKnowledgeL3) {
		return 2
	}
	return 3
}

// KnowledgeLevels returns only the explicitly authorized levels for this device.
func KnowledgeLevels(access Access, code string) []int {
	levels := []int{}
	if !access.AllowsKnowledge(code) {
		return levels
	}
	for index, permission := range []string{ReadKnowledge, ReadKnowledgeL2, ReadKnowledgeL3} {
		if access.Allows(code, permission) {
			levels = append(levels, index+1)
		}
	}
	return levels
}

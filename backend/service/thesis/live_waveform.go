package thesis

import (
	"hash/fnv"
	"math"
	"math/rand"
	"time"
)

const LiveSampleInterval = 10 * time.Minute

var liveZone = time.FixedZone("UTC+8", 8*60*60)

type liveOperatingPoint struct {
	nominal, load, ripple float64
}

var liveOperatingPoints = map[string][2]liveOperatingPoint{
	ReheatFurnace1Code:   {{1177, 29, 2.5}, {-38, 9, 1.4}},
	ReheatFurnace2Code:   {{1168, 26, 2.3}, {-40, 8, 1.4}},
	InducedDraftFanCode:  {{1420, 75, 9}, {18.2, 2, .28}},
	draftFan2Code:        {{1430, 72, 9}, {18, 1.9, .28}},
	descalingPumpCode:    {{19.6, 1.2, .18}, {184, 15, 2.8}},
	rollerTableCode:      {{1.82, .35, .07}, {43, 6, .85}},
	roughingMillCode:     {{735, 65, 11}, {11800, 960, 152}},
	finishingMillCode:    {{10.8, 1.35, .24}, {665, 65, 8}},
	coolingPumpCode:      {{720, 45, 7}, {.53, .08, .009}},
	hydraulicStationCode: {{17.7, .95, .16}, {48.5, 3, .55}},
}

type liveIncident struct {
	code, severity string
	start          int
	duration       int
}

func seedFor(value string) int64 {
	h := fnv.New64a()
	_, _ = h.Write([]byte(value))
	return int64(h.Sum64())
}

func liveIncidents(day string, devices []Device) []liveIncident {
	rng := rand.New(rand.NewSource(seedFor("incidents:" + day)))
	chosen := rng.Perm(len(devices))
	result := []liveIncident{{devices[chosen[0]].Code, "critical", 46 + rng.Intn(26), 7 + rng.Intn(5)}}
	if len(devices) > 1 && rng.Intn(4) != 0 {
		result = append(result, liveIncident{devices[chosen[1]].Code, "warning", 87 + rng.Intn(37), 5 + rng.Intn(4)})
	}
	return result
}

func makeLiveSample(devices []Device, stamp time.Time, seen map[string]bool) ([]Device, []Alert) {
	local := stamp.In(liveZone)
	day := local.Format("2006-01-02")
	slot := local.Hour()*6 + local.Minute()/10
	incidents := liveIncidents(day, devices)
	// Shared line demand links throughput, currents and flows. The duty cycle follows time of day.
	demand := .45*math.Sin(float64(slot-39)*2*math.Pi/144) +
		.23*math.Sin(float64(slot)*2*math.Pi/19) + .1*math.Sin(float64(slot)*2*math.Pi/7)
	result := make([]Device, 0, len(devices))
	var alerts []Alert
	for _, device := range devices {
		operating := liveOperatingPoints[device.Code]
		values := make(map[string]float64, len(device.Metrics))
		device.Latest, device.UpdatedAt, device.Status = values, stamp, "normal"
		phase := float64(seedFor(device.Code)&255) / 40
		noise := rand.New(rand.NewSource(seedFor(device.Code + stamp.Format(time.RFC3339))))
		for i, metric := range device.Metrics {
			p := operating[i]
			value := p.nominal + p.load*demand + p.ripple*(.7*math.Sin(float64(slot)/2.8+phase)+.4*noise.NormFloat64())
			for _, incident := range incidents {
				if incident.code != device.Code || slot < incident.start-2 || slot > incident.start+incident.duration+3 {
					continue
				}
				delta := slot - incident.start
				weight := math.Min(1, float64(delta+3)/3)
				if delta >= incident.duration {
					weight = 1 - float64(delta-incident.duration+1)/5
				}
				if metric.Threshold == nil {
					value += p.load * weight * .45
					continue
				}
				limit := *metric.Threshold
				sign := 1.0
				if metric.Direction == BelowThreshold {
					sign = -1
				}
				magnitude := .045
				if incident.severity == "critical" {
					magnitude = .14
				}
				target := limit + sign*math.Abs(limit)*magnitude
				value += (target - value) * weight
				if (math.Round(value*100)/100-limit)*sign > 0 {
					device.Status = incident.severity
					id := "SIM-" + local.Format("20060102") + "-" + incident.severity
					if !seen[id] {
						alerts = append(alerts, Alert{ID: id, DeviceCode: device.Code, DeviceName: device.Name,
							Title:    metric.Name + map[ThresholdDirection]string{AboveThreshold: "超出上限", BelowThreshold: "低于下限"}[metric.Direction],
							Severity: incident.severity, OccurredAt: stamp, Metric: metric.Key, Threshold: limit,
							Unit: metric.Unit, Direction: metric.Direction, Action: "核对同时间段的采样趋势、关联设备工况和最近检修记录。"})
					}
				}
			}
			values[metric.Key] = math.Round(value*100) / 100
		}
		result = append(result, device)
	}
	return result, alerts
}

// Package thesis supplies a deterministic replay of workshop incidents.
package thesis

import (
	"math"
	"slices"
	"sort"
	"time"
)

const (
	Workshop             = "热轧一线"
	SampleInterval       = 5 * time.Minute
	samples              = 7 * 24 * time.Hour / SampleInterval
	earlierSamples       = 5 * 24 * time.Hour / SampleInterval
	fanDropIndex         = 366
	overheatIndex        = 372
	fanMinimumRPM        = 1000
	reheatTempOffset     = 390
	furnaceMaxTemp       = 850 + reheatTempOffset
	minRollerSpeed       = 0.9
	maxRoughCurrent      = 840
	minFinishSpeed       = 7
	minCoolingFlow       = 620
	minDescalingPressure = 16.0
	minHydraulicPressure = 13.5
)

const (
	// ReheatFurnace1Code identifies the furnace used for the alarm replay.
	ReheatFurnace1Code = "RHF-01"
	// ReheatFurnace2Code identifies the reference furnace.
	ReheatFurnace2Code = "RHF-02"
	// InducedDraftFanCode identifies the exhaust fan serving furnace 1.
	InducedDraftFanCode  = "IDF-01"
	draftFan2Code        = "IDF-02"
	descalingPumpCode    = "HPP-01"
	rollerTableCode      = "RLT-01"
	roughingMillCode     = "RM-01"
	finishingMillCode    = "FM-01"
	coolingPumpCode      = "CLP-01"
	hydraulicStationCode = "HYD-01"
)

// ThresholdDirection describes which side of a threshold is a breach.
type ThresholdDirection string

const (
	// AboveThreshold is breached by readings greater than the limit.
	AboveThreshold ThresholdDirection = "above"
	// BelowThreshold is breached by readings less than the limit.
	BelowThreshold ThresholdDirection = "below"
)

var replayStart = time.Date(2026, 11, 2, 8, 0, 0, 0, time.FixedZone("UTC+8", 8*60*60))

// Metric describes a measurement and its alert threshold, when configured.
type Metric struct {
	Key       string             `json:"key"`
	Name      string             `json:"name"`
	Unit      string             `json:"unit"`
	Threshold *float64           `json:"threshold,omitempty"`
	Direction ThresholdDirection `json:"direction,omitempty"`
}

// Device is a workshop asset and its last observation in the replay.
type Device struct {
	Group       *AssetGroup        `json:"group,omitempty"`
	Permissions []string           `json:"permissions,omitempty"`
	Code        string             `json:"code"`
	Name        string             `json:"name"`
	Type        string             `json:"type"`
	Area        string             `json:"area"`
	Status      string             `json:"status"`
	UpdatedAt   time.Time          `json:"updatedAt"`
	Metrics     []Metric           `json:"metrics"`
	Latest      map[string]float64 `json:"latest"`
}

// Point contains the measurements from one sample.
type Point struct {
	Time          time.Time          `json:"time"`
	Values        map[string]float64 `json:"values"`
	SampleMinutes int                `json:"sampleMinutes,omitempty"`
}

// Alert records a threshold breach and the sample that triggered it.
type Alert struct {
	ReceivedAt        time.Time          `json:"-" bson:"received_at,omitempty"`
	DispositionStatus string             `json:"dispositionStatus,omitempty"`
	DispositionNote   string             `json:"dispositionNote,omitempty"`
	WorkorderID       string             `json:"workorderId,omitempty"`
	ID                string             `json:"id"`
	DeviceCode        string             `json:"deviceCode"`
	DeviceName        string             `json:"deviceName"`
	Title             string             `json:"title"`
	Severity          string             `json:"severity"`
	OccurredAt        time.Time          `json:"occurredAt"`
	Metric            string             `json:"metric"`
	Value             float64            `json:"value"`
	Threshold         float64            `json:"threshold"`
	Unit              string             `json:"unit"`
	Direction         ThresholdDirection `json:"direction"`
	Action            string             `json:"action"`
}

// Dataset owns the immutable workshop replay.
type Dataset struct {
	Devices []Device
	History map[string][]Point
	Alerts  []Alert
	Start   time.Time
	End     time.Time
}

// NewDataset generates the replay and derives alerts from the sampled values.
func NewDataset() Dataset {
	maxTemp, minRPM := float64(furnaceMaxTemp), float64(fanMinimumRPM)
	rollerLimit, roughLimit := float64(minRollerSpeed), float64(maxRoughCurrent)
	finishLimit, coolingLimit := float64(minFinishSpeed), float64(minCoolingFlow)
	descalingLimit, hydraulicLimit := minDescalingPressure, minHydraulicPressure
	furnaceMetrics := []Metric{
		{Key: "temperature", Name: "均热段温度", Unit: "°C", Threshold: &maxTemp, Direction: AboveThreshold},
		{Key: "pressure", Name: "烟道静压", Unit: "Pa"},
	}
	fanMetrics := []Metric{
		{Key: "rpm", Name: "风机转速", Unit: "rpm", Threshold: &minRPM, Direction: BelowThreshold},
		{Key: "current", Name: "电机电流", Unit: "A"},
	}
	d := Dataset{
		Devices: []Device{
			{Code: ReheatFurnace1Code, Name: "1 号步进梁加热炉", Type: "步进梁加热炉", Area: "板坯加热", Metrics: furnaceMetrics},
			{Code: ReheatFurnace2Code, Name: "2 号步进梁加热炉", Type: "步进梁加热炉", Area: "板坯加热", Metrics: furnaceMetrics},
			{Code: InducedDraftFanCode, Name: "1 号炉烟气引风机", Type: "烟气引风机", Area: "烟气系统", Metrics: fanMetrics},
			{Code: draftFan2Code, Name: "2 号炉烟气引风机", Type: "烟气引风机", Area: "烟气系统", Metrics: fanMetrics},
			{Code: descalingPumpCode, Name: "高压除鳞泵", Type: "除鳞泵", Area: "轧制输送", Metrics: []Metric{
				{Key: "pressure", Name: "出口压力", Unit: "MPa", Threshold: &descalingLimit, Direction: BelowThreshold},
				{Key: "flow", Name: "除鳞流量", Unit: "m³/h"},
			}},
			{Code: rollerTableCode, Name: "出炉输送辊道", Type: "辊道", Area: "轧制输送", Metrics: []Metric{
				{Key: "speed", Name: "输送速度", Unit: "m/s", Threshold: &rollerLimit, Direction: BelowThreshold},
				{Key: "current", Name: "电机电流", Unit: "A"},
			}},
			{Code: roughingMillCode, Name: "粗轧机组", Type: "粗轧机", Area: "轧制输送", Metrics: []Metric{
				{Key: "current", Name: "主电机电流", Unit: "A", Threshold: &roughLimit, Direction: AboveThreshold},
				{Key: "force", Name: "轧制力", Unit: "kN"},
			}},
			{Code: finishingMillCode, Name: "精轧机组", Type: "精轧机", Area: "轧制输送", Metrics: []Metric{
				{Key: "speed", Name: "带钢速度", Unit: "m/s", Threshold: &finishLimit, Direction: BelowThreshold},
				{Key: "current", Name: "主电机电流", Unit: "A"},
			}},
			{Code: coolingPumpCode, Name: "层流冷却供水泵", Type: "供水泵", Area: "层流冷却", Metrics: []Metric{
				{Key: "flow", Name: "供水流量", Unit: "m³/h", Threshold: &coolingLimit, Direction: BelowThreshold},
				{Key: "pressure", Name: "出口压力", Unit: "MPa"},
			}},
			{Code: hydraulicStationCode, Name: "粗轧液压站", Type: "液压站", Area: "轧制输送", Metrics: []Metric{
				{Key: "pressure", Name: "系统油压", Unit: "MPa", Threshold: &hydraulicLimit, Direction: BelowThreshold},
				{Key: "temperature", Name: "液压油温", Unit: "°C"},
			}},
		},
		Alerts: make([]Alert, 0, 7),
		Start:  replayStart,
		End:    replayStart.Add((samples - 1) * SampleInterval),
	}
	d.History = make(map[string][]Point, len(d.Devices))
	for i := range d.Devices {
		device := &d.Devices[i]
		points := generatePoints(device.Code)
		d.History[device.Code] = points
		last := points[len(points)-1]
		device.Status = "normal"
		device.UpdatedAt = last.Time
		device.Latest = last.Values
	}

	d.addAlert(Alert{
		ID: "ALM-002", DeviceCode: ReheatFurnace1Code, Title: "加热炉均热段温度超上限", Severity: "critical",
		Metric: "temperature",
		Action: "核对均热段温度设定和燃烧记录，再对照同期烟道静压与引风机转速。",
	})
	d.addAlert(Alert{
		ID: "ALM-001", DeviceCode: InducedDraftFanCode, Title: "烟气引风机转速低于下限", Severity: "warning",
		Metric: "rpm",
		Action: "核对引风机转速反馈、变频器频率和电机电流，再查看 1 号加热炉烟道静压。",
	})
	for _, alert := range []Alert{
		{ID: "ALM-003", DeviceCode: draftFan2Code, Title: "2 号炉引风机转速偏低", Severity: "warning", Metric: "rpm", Action: "核对转速反馈、电机电流和该时段运行记录。"},
		{ID: "ALM-004", DeviceCode: rollerTableCode, Title: "出炉辊道输送速度偏低", Severity: "warning", Metric: "speed", Action: "对照出炉节拍和辊道驱动电流，核实低速时段。"},
		{ID: "ALM-005", DeviceCode: roughingMillCode, Title: "粗轧主电机电流偏高", Severity: "critical", Metric: "current", Action: "核对同期轧制力、机组负载和生产记录。"},
		{ID: "ALM-006", DeviceCode: finishingMillCode, Title: "精轧带钢速度偏低", Severity: "warning", Metric: "speed", Action: "核对当时的带钢速度与主电机电流。"},
		{ID: "ALM-007", DeviceCode: coolingPumpCode, Title: "层流冷却供水流量偏低", Severity: "warning", Metric: "flow", Action: "对照供水压力、流量和泵组运行记录。"},
	} {
		d.addAlert(alert)
	}
	sort.Slice(d.Alerts, func(i, j int) bool { return d.Alerts[i].OccurredAt.After(d.Alerts[j].OccurredAt) })
	return d
}

func generatePoints(code string) []Point {
	points := make([]Point, 0, samples)
	for i := 0; i < int(samples); i++ {
		// Keep the waveform and incident offsets of the original 48-hour window.
		legacyIndex := i - int(earlierSamples)
		slow := math.Sin(float64(legacyIndex) / 18)
		fast := math.Cos(float64(legacyIndex) / 6)
		values := make(map[string]float64, 2)
		switch code {
		case ReheatFurnace1Code:
			values["temperature"] = round(790 + reheatTempOffset + 8*slow + 3*fast)
			values["pressure"] = round(-38 + 4*slow)
			if legacyIndex >= fanDropIndex {
				values["pressure"] = round(-17 + 3*slow)
			}
			if legacyIndex >= overheatIndex {
				values["temperature"] = round(861 + reheatTempOffset + math.Min(float64(legacyIndex-overheatIndex)*0.8, 29) + 3*slow)
			}
		case ReheatFurnace2Code:
			values["temperature"] = round(785 + reheatTempOffset + 7*fast + 4*slow)
			values["pressure"] = round(-40 + 4*fast)
		case InducedDraftFanCode:
			values["rpm"] = round(1450 + 24*slow)
			values["current"] = round(18 + 0.6*fast)
			if legacyIndex >= fanDropIndex {
				values["rpm"] = round(730 + 36*slow)
				values["current"] = round(11 + 0.5*fast)
			}
		case draftFan2Code:
			values["rpm"], values["current"] = round(1420+31*fast), round(17+0.8*slow)
			if i >= 490 && i < 514 {
				values["rpm"], values["current"] = round(860+25*slow), round(12+0.6*fast)
			}
		case descalingPumpCode:
			values["pressure"], values["flow"] = round(19.4+0.8*slow+0.2*fast), round(182+11*slow)
		case rollerTableCode:
			values["speed"], values["current"] = round(1.8+0.24*slow), round(44+4*fast)
			if i >= 820 && i < 838 {
				values["speed"], values["current"] = round(0.6+0.1*slow), round(32+4*fast)
			}
		case roughingMillCode:
			values["current"], values["force"] = round(720+37*slow), round(12300+830*fast)
			if i >= 1130 && i < 1160 {
				values["current"], values["force"] = round(920+27*slow), round(14900+600*fast)
			}
		case finishingMillCode:
			values["speed"], values["current"] = round(10.6+0.7*slow), round(680+38*fast)
			if i >= 1480 && i < 1504 {
				values["speed"], values["current"] = round(5.8+0.4*slow), round(520+30*fast)
			}
		case coolingPumpCode:
			values["flow"], values["pressure"] = round(810+32*slow), math.Round((0.7+0.04*fast)*100)/100
			if i >= 1944 {
				values["flow"], values["pressure"] = round(553+21*slow), math.Round((0.5+0.04*fast)*100)/100
			}
		case hydraulicStationCode:
			values["pressure"], values["temperature"] = round(16.2+0.4*fast), round(46+2.4*slow)
		}
		points = append(points, Point{Time: replayStart.Add(time.Duration(i) * SampleInterval), Values: values})
	}
	return points
}

func (d *Dataset) addAlert(alert Alert) {
	for i := range d.Devices {
		device := &d.Devices[i]
		if device.Code != alert.DeviceCode {
			continue
		}
		metricIndex := slices.IndexFunc(device.Metrics, func(metric Metric) bool { return metric.Key == alert.Metric })
		if metricIndex < 0 {
			return
		}
		metric := device.Metrics[metricIndex]
		if metric.Threshold == nil {
			return
		}
		alert.Threshold = *metric.Threshold
		alert.Direction = metric.Direction
		alert.Unit = metric.Unit
		for _, point := range d.History[device.Code] {
			value := point.Values[alert.Metric]
			if breachesThreshold(alert, value) {
				if breachesThreshold(alert, device.Latest[alert.Metric]) {
					device.Status = alert.Severity
				}
				alert.DeviceName = device.Name
				alert.OccurredAt = point.Time
				alert.Value = value
				d.Alerts = append(d.Alerts, alert)
				return
			}
		}
	}
}

func breachesThreshold(alert Alert, value float64) bool {
	return (alert.Direction == AboveThreshold && value > alert.Threshold) ||
		(alert.Direction == BelowThreshold && value < alert.Threshold)
}

func round(value float64) float64 {
	return math.Round(value*10) / 10
}

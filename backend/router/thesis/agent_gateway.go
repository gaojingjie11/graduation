package thesis

import (
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"ruitong-new-service/service/thesis"
)

type agentMetric struct {
	Key       string                    `json:"key"`
	Name      string                    `json:"name"`
	Unit      string                    `json:"unit"`
	Direction thesis.ThresholdDirection `json:"direction,omitempty"`
	Threshold *float64                  `json:"threshold,omitempty"`
}

type agentDevice struct {
	Code        string             `json:"code"`
	Name        string             `json:"name"`
	Type        string             `json:"type"`
	Area        string             `json:"area"`
	Group       *thesis.AssetGroup `json:"group"`
	Metrics     []agentMetric      `json:"metrics"`
	Permissions []string           `json:"permissions"`
}

func (a *api) catalog(access thesis.Access, thresholds bool) []agentDevice {
	result := make([]agentDevice, 0, len(a.dataset.Devices))
	for _, d := range a.visibleDevices(access, true) {
		metrics := make([]agentMetric, 0, len(d.Metrics))
		for _, m := range d.Metrics {
			item := agentMetric{Key: m.Key, Name: m.Name, Unit: m.Unit, Direction: m.Direction}
			if thresholds && access.Allows(d.Code, thesis.ReadTelemetry) {
				item.Threshold = m.Threshold
			}
			metrics = append(metrics, item)
		}
		result = append(result, agentDevice{Code: d.Code, Name: d.Name, Type: d.Type, Area: d.Area, Group: d.Group, Metrics: metrics, Permissions: d.Permissions})
	}
	return result
}

func (a *api) agentCatalog(c *gin.Context) {
	devices := a.catalog(currentAccess(c), false)
	start, end, cadence := a.availableSampling()
	catalog := gin.H{"workshop": thesis.Workshop, "start": start, "end": end,
		"datasetStart": a.dataset.Start, "replayEnd": a.dataset.End,
		"sampleMinutes": cadence, "deviceCount": len(devices), "devices": devices}
	if c.MustGet("delegation").(delegationAssertion).Role == "coordinator" {
		options, err := a.accounts.RequestableGroups(c.Request.Context())
		if err != nil {
			fail(c, http.StatusServiceUnavailable, "暂时无法读取协查申请目录")
			return
		}
		catalog["requestableGroupRoles"] = options
	}
	ok(c, catalog)
}

func (a *api) agentOverview(c *gin.Context) {
	access := currentAccess(c)
	devices := a.catalog(access, true)
	alerts := make([]gin.H, 0)
	for _, alert := range a.visibleAlerts(access, true) {
		item := gin.H{"id": alert.ID, "deviceCode": alert.DeviceCode, "deviceName": alert.DeviceName, "title": alert.Title,
			"severity": alert.Severity, "occurredAt": alert.OccurredAt, "metric": alert.Metric, "direction": alert.Direction}
		if access.Allows(alert.DeviceCode, thesis.ReadTelemetry) && !a.isProtectedAlert(alert) {
			item["value"], item["threshold"], item["unit"] = alert.Value, alert.Threshold, alert.Unit
		}
		alerts = append(alerts, item)
	}
	if !a.includeDispositions(c, alerts) {
		return
	}
	start, end, cadence := a.availableSampling()
	ok(c, gin.H{"workshop": thesis.Workshop, "start": start, "end": end,
		"datasetStart": a.dataset.Start, "replayEnd": a.dataset.End,
		"sampleMinutes": cadence, "deviceCount": len(devices), "devices": devices, "alerts": alerts})
}

func (a *api) diagnosticMetric(c *gin.Context, code, key string) (thesis.Metric, bool) {
	access := currentAccess(c)
	if !access.Allows(code, thesis.UseAnalysis) || !access.Allows(code, thesis.ReadAssets) {
		fail(c, http.StatusForbidden, "当前账号无权分析该设备")
		return thesis.Metric{}, false
	}
	for _, d := range a.dataset.Devices {
		if d.Code != code {
			continue
		}
		for _, m := range d.Metrics {
			if m.Key == key || (key == "" && m.Threshold != nil) {
				return m, true
			}
		}
		break
	}
	fail(c, http.StatusBadRequest, "设备指标不存在")
	return thesis.Metric{}, false
}

func (a *api) diagnose(c *gin.Context) {
	code := c.Param("code")
	metric, valid := a.diagnosticMetric(c, code, c.Query("metric"))
	if !valid {
		return
	}
	from, to, valid := a.historyBounds(c)
	if !valid {
		return
	}
	points, err := a.historyPoints(c, code, from, to)
	if err != nil {
		vaultError(c, err)
		return
	}
	result, breach := thesis.Diagnose(code, metric, points, from, to)
	if peerCode := c.Query("peerCode"); peerCode != "" {
		peerMetric, allowed := a.diagnosticMetric(c, peerCode, c.Query("peerMetric"))
		if !allowed {
			return
		}
		peerPoints, err := a.historyPoints(c, peerCode, from, to)
		if err != nil {
			vaultError(c, err)
			return
		}
		peer, peerBreach := thesis.Diagnose(peerCode, peerMetric, peerPoints, from, to)
		sequence := "insufficient"
		switch {
		case breach.IsZero() || peerBreach.IsZero():
		case breach.Before(peerBreach):
			sequence = "first_leads"
		case breach.After(peerBreach):
			sequence = "second_leads"
		default:
			sequence = "simultaneous"
		}
		ok(c, gin.H{"redacted": true, "sequence": sequence, "left": result, "right": peer})
		return
	}
	ok(c, result)
}

func (a *api) knowledgeAccess(c *gin.Context) {
	codes := strings.Split(c.Query("devices"), ",")
	if len(codes) > len(a.dataset.Devices) || codes[0] == "" {
		fail(c, http.StatusBadRequest, "必须指定设备编码")
		return
	}
	access := currentAccess(c)
	type authorization struct {
		Level     int    `json:"level"`
		Levels    []int  `json:"levels"`
		GroupID   string `json:"groupId"`
		Telemetry bool   `json:"telemetry"`
	}
	levels := make(map[string]authorization, len(codes))
	for _, code := range codes {
		if !access.AllowsKnowledge(code) {
			fail(c, http.StatusForbidden, "当前账号无权查询该设备规程")
			return
		}
		levels[code] = authorization{
			Level:     thesis.Clearance(access, code),
			Levels:    thesis.KnowledgeLevels(access, code),
			GroupID:   access.Devices[code].Group.ID,
			Telemetry: access.Allows(code, thesis.ReadTelemetry),
		}
	}
	ok(c, gin.H{"devices": levels})
}

func (a *api) historyBounds(c *gin.Context) (time.Time, time.Time, bool) {
	start, end, _ := a.availableSampling()
	for _, param := range []struct {
		name   string
		target *time.Time
	}{{"from", &start}, {"to", &end}} {
		if raw := c.Query(param.name); raw != "" {
			value, err := time.Parse(time.RFC3339, raw)
			if err != nil {
				fail(c, http.StatusBadRequest, "时间参数必须使用 RFC3339 格式")
				return start, end, false
			}
			*param.target = value
		}
	}
	if start.After(end) {
		fail(c, http.StatusBadRequest, "起始时间必须早于或等于结束时间")
		return start, end, false
	}
	return start, end, true
}

func knownMetric(device agentDevice, key string) bool {
	return slices.ContainsFunc(device.Metrics, func(m agentMetric) bool { return m.Key == key })
}

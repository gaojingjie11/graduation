package thesis

import "sort"

// TelemetryAttributes derives phase-one claims from one resolved Access snapshot.
func (a Access) TelemetryAttributes(actor string) []string {
	attributes := make([]string, 0, len(a.Devices)+1)
	if actor != "human" && actor != "data" {
		return attributes
	}
	attributes = append(attributes, "actor:"+actor)
	for code := range a.Devices {
		if a.AllowsTelemetry(code, actor == "data") {
			attributes = append(attributes, TelemetryAttribute(code))
		}
	}
	sort.Strings(attributes)
	return attributes
}

func TelemetryAttribute(code string) string {
	return "cap:" + ReadTelemetry + "@dev:" + code
}

// AllowsTelemetry is shared by the raw-history gateway and telemetry key issuance.
func (a Access) AllowsTelemetry(code string, agent bool) bool {
	return a.Allows(code, ReadTelemetry) && (!agent || a.Allows(code, UseAnalysis))
}

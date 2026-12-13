package thesis

import (
	"fmt"
	"slices"
)

func manualAttribute(level int, code string, numeric bool) string {
	prefix := fmt.Sprintf("cap:knowledge.l%d", level)
	if numeric {
		prefix += ".numeric"
	}
	return prefix + "@dev:" + code
}

const generalManual = "cap:knowledge.l1.general"

// PurposeAttributes is stable for one authorization revision. Chapter additions
// and the subset of devices selected for a query must not change a subject key.
func (a Access) PurposeAttributes(actor, purpose string) []string {
	if purpose == "telemetry" {
		return a.TelemetryAttributes(actor)
	}
	if actor != "human" && actor != "maintenance" {
		return nil
	}
	level := slices.Index([]string{"l1", "l2", "l3"}, purpose) + 1
	if level == 0 {
		return nil
	}
	claims := []string{"actor:" + actor}
	for code := range a.Devices {
		if !slices.Contains(KnowledgeLevels(a, code), level) {
			continue
		}
		claims = append(claims, manualAttribute(level, code, false))
		if a.Allows(code, ReadTelemetry) {
			claims = append(claims, manualAttribute(level, code, true))
		}
	}
	if level == 1 && len(claims) > 1 {
		claims = append(claims, generalManual)
	}
	slices.Sort(claims)
	return claims
}

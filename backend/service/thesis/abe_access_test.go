package thesis

import (
	"slices"
	"testing"
)

func TestTelemetryAttributesFollowResolvedDeviceGrants(t *testing.T) {
	analysis := []string{ReadAssets, UseAnalysis}
	raw := append(slices.Clone(analysis), ReadTelemetry)
	access := Access{Devices: map[string]DeviceAccess{
		"RHF-01": {Group: AssetGroup{ID: "production"}, Permissions: raw},
		"IDF-01": {Group: AssetGroup{ID: "flue"}, Permissions: analysis},
		"IDF-02": {Group: AssetGroup{ID: "flue"}, Permissions: analysis},
		"CLP-01": {Permissions: []string{ReadAssets, ReadTelemetry}},
	}}
	check := func(actor, code string, want bool) {
		t.Helper()
		got := slices.Contains(access.TelemetryAttributes(actor), TelemetryAttribute(code))
		if got != want {
			t.Errorf("%s/%s: got %t, want %t", actor, code, got, want)
		}
	}
	check("data", "RHF-01", true)
	check("data", "IDF-01", false)
	check("maintenance", "RHF-01", false)
	check("coordinator", "RHF-01", false)
	check("data", "CLP-01", false)
	check("human", "CLP-01", true)

	// ResolveAccess after approval returns a new effective single-device grant.
	access.Devices["IDF-01"] = DeviceAccess{Group: AssetGroup{ID: "flue"}, Permissions: raw}
	check("data", "IDF-01", true)
	check("data", "IDF-02", false)
	access.Devices["IDF-01"] = DeviceAccess{Group: AssetGroup{ID: "flue"}, Permissions: analysis}
	check("data", "IDF-01", false)
}

package thesis

import (
	"os"
	"slices"
	"testing"
)

func TestVaultKnowledgeRequiresL2AndTelemetryOnEveryNumericDevice(t *testing.T) {
	body, err := os.ReadFile("../../../agent-service/knowledge/03-l2-furnace-flue-interlock.md")
	if err != nil {
		t.Fatal(err)
	}
	content, err := onlineHandbook(body)
	if err != nil || len(content) != 5 {
		t.Fatalf("bad enrolled handbook: %v", err)
	}
	l2 := []string{ReadAssets, UseAnalysis, ReadKnowledge, ReadKnowledgeL2}
	access := Access{Devices: map[string]DeviceAccess{
		"RHF-01": {Permissions: append(slices.Clone(l2), ReadTelemetry)},
		"IDF-01": {Permissions: l2},
	}}
	for _, actor := range []string{"human", "maintenance"} {
		if got := len(access.KnowledgeAttributes(actor, VaultChapters[0])); got != 3 {
			t.Errorf("ordinary %s: %d", actor, got)
		}
		if got := len(access.KnowledgeAttributes(actor, VaultChapters[3])); got != 2 {
			t.Errorf("numeric %s: %d", actor, got)
		}
	}
	if got := access.KnowledgeAttributes("data", VaultChapters[0]); len(got) != 0 {
		t.Fatalf("data had knowledge attributes: %v", got)
	}
}

func TestVaultKnowledgeCannotJoinAnalysisAndL2AcrossDevices(t *testing.T) {
	l2 := []string{ReadAssets, UseAnalysis, ReadKnowledge, ReadKnowledgeL2}
	access := Access{Devices: map[string]DeviceAccess{
		"RHF-01": {Permissions: l2},
		"IDF-01": {Permissions: []string{ReadAssets, ReadKnowledge, ReadKnowledgeL2, ReadTelemetry}},
	}}
	claims := access.VaultAttributes("maintenance")
	if !slices.Contains(claims, knowledgeAttribute("RHF-01", false)) ||
		slices.Contains(claims, knowledgeAttribute("IDF-01", false)) ||
		slices.Contains(claims, knowledgeAttribute("IDF-01", true)) || access.AllowsKnowledge("IDF-01") {
		t.Fatalf("incorrect scoped attributes: %v", claims)
	}
}

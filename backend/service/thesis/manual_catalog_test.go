package thesis

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"slices"
	"testing"
)

func TestPurposeAttributesSeparateKeys(t *testing.T) {
	p := []string{ReadAssets, UseAnalysis, ReadKnowledge, ReadKnowledgeL3, ReadTelemetry}
	a := Access{Devices: map[string]DeviceAccess{"FM-01": {Permissions: p}, "IDF-01": {Permissions: p[:4]}, "RHF-01": {Permissions: []string{ReadKnowledgeL2}}}}
	if got := a.PurposeAttributes("human", "telemetry"); !slices.Equal(got, []string{"actor:human", TelemetryAttribute("FM-01")}) {
		t.Fatal(got)
	}
	if got := a.PurposeAttributes("maintenance", "l1"); !slices.Equal(got, []string{"actor:maintenance", generalManual, "cap:knowledge.l1.numeric@dev:FM-01", "cap:knowledge.l1@dev:FM-01", "cap:knowledge.l1@dev:IDF-01"}) {
		t.Fatal(got)
	}
	if got := a.PurposeAttributes("human", "l3"); len(got) != 4 || slices.Contains(got, generalManual) {
		t.Fatal(got)
	}
	for _, pair := range [][2]string{{"human", "l2"}, {"data", "l1"}, {"maintenance", "telemetry"}, {"coordinator", "l2"}, {"coordinator", "telemetry"}} {
		if len(a.PurposeAttributes(pair[0], pair[1])) > 1 {
			t.Fatal(pair)
		}
	}
}

func TestCatalogRejectsMalformedScopeAndSwappedChapters(t *testing.T) {
	c := ManualChunk{ManualScope: ManualScope{"doc#1", 1, []string{}, false}, Title: "t", Source: "s", Content: "c", Aliases: []string{}}
	body, _ := json.Marshal(c)
	entry := ManualEntry{c.ManualScope, fmt.Sprintf("%x", sha256.Sum256(body))}
	dataset := NewDataset()
	if validateManuals([]ManualEntry{entry}, dataset) != nil || entry.Ref().Policy != "(actor:human OR actor:maintenance) AND cap:knowledge.l1.general" {
		t.Fatal("general chapter")
	}
	if _, err := entry.Decode(body); err != nil {
		t.Fatal(err)
	}
	if validateManuals([]ManualEntry{entry, entry}, dataset) == nil {
		t.Fatal("duplicate")
	}
	altered := entry
	altered.Level = 3
	if _, err := altered.Decode(body); err == nil {
		t.Fatal("metadata mismatch")
	}
	for _, scope := range []ManualScope{{"doc#1", 2, []string{}, false}, {"doc#1", 1, []string{}, true}, {"doc#1", 1, []string{"UNKNOWN"}, false}, {"doc#1", 1, nil, false}} {
		altered.ManualScope = scope
		if validateManuals([]ManualEntry{altered}, dataset) == nil {
			t.Fatal(scope)
		}
	}
}

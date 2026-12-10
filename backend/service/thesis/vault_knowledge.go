package thesis

import (
	"errors"
	"slices"
	"strings"
)

const VaultHandbookSource = "加热炉与烟气系统联锁排查"

type VaultChapter struct {
	ID      string
	Title   string
	Devices []string
	Numeric bool
}

var VaultChapters = []VaultChapter{
	{"furnace-flue-interlock#1", "一号加热炉与引风机的事件时序", []string{"RHF-01", "IDF-01"}, false},
	{"furnace-flue-interlock#2", "二号加热炉与引风机的联锁核查", []string{"RHF-02", "IDF-02"}, false},
	{"furnace-flue-interlock#3", "引风机状态反馈", []string{"IDF-01"}, false},
	{"furnace-flue-interlock#4", "炉温与转速回放越限判定表", []string{"RHF-01", "IDF-01"}, true},
	{"furnace-flue-interlock#5", "耦合传导判据与交叉验证", []string{"RHF-01", "IDF-01"}, false},
}

func knowledgeAttribute(code string, numeric bool) string {
	permission := ReadKnowledgeL2
	if numeric {
		permission += ".numeric"
	}
	return "cap:" + permission + "@dev:" + code
}

func (chapter VaultChapter) Ref() VaultRef {
	leaves := []string{"(actor:human OR actor:maintenance)"}
	for _, code := range chapter.Devices {
		leaves = append(leaves, knowledgeAttribute(code, chapter.Numeric))
	}
	return VaultRef{"knowledge:" + chapter.ID, "knowledge_l2", strings.Join(leaves, " AND ")}
}

// AllowsKnowledge gates the data range of both the legacy and encrypted knowledge endpoints.
func (a Access) AllowsKnowledge(code string) bool {
	return a.Allows(code, ReadAssets) && a.Allows(code, UseAnalysis)
}

// VaultAttributes derives the subject's complete Phase 1B scope from one effective access snapshot.
func (a Access) VaultAttributes(actor string) []string {
	attributes := []string{"actor:" + actor}
	if (actor == "human" || actor == "data") && a.AllowsTelemetry(ReheatFurnace1Code, actor == "data") {
		attributes = append(attributes, TelemetryAttribute(ReheatFurnace1Code))
	}
	for _, chapter := range VaultChapters {
		claims := a.KnowledgeAttributes(actor, chapter)
		if len(claims) > 1 {
			attributes = append(attributes, claims[1:]...)
		}
	}
	slices.Sort(attributes)
	return slices.Compact(attributes)
}

// LiveVaultAttributes adds compatible telemetry capabilities for all enrolled devices.
func (a Access) LiveVaultAttributes(actor string) []string {
	claims := a.VaultAttributes(actor)
	if actor == "human" || actor == "data" {
		for code := range a.Devices {
			if code != ReheatFurnace1Code && a.AllowsTelemetry(code, actor == "data") {
				claims = append(claims, TelemetryAttribute(code))
			}
		}
		slices.Sort(claims)
	}
	return claims
}

// KnowledgeAttributes applies the same per-device prerequisites as the knowledge gateway.
func (a Access) KnowledgeAttributes(actor string, chapter VaultChapter) []string {
	attributes := make([]string, 0, len(chapter.Devices)+1)
	if actor != "human" && actor != "maintenance" {
		return attributes
	}
	attributes = append(attributes, "actor:"+actor)
	for _, code := range chapter.Devices {
		if a.AllowsKnowledge(code) && slices.Contains(KnowledgeLevels(a, code), 2) &&
			(!chapter.Numeric || a.Allows(code, ReadTelemetry)) {
			attributes = append(attributes, knowledgeAttribute(code, chapter.Numeric))
		}
	}
	return attributes
}

func onlineHandbook(raw []byte) ([]string, error) {
	sections := strings.Split(strings.ReplaceAll(string(raw), "\r\n", "\n"), "\n## ")
	if len(sections) != len(VaultChapters)+1 ||
		!strings.Contains(sections[0], "\ndocId: furnace-flue-interlock\n") || !strings.Contains(sections[0], "\nclearance: L2\n") {
		return nil, errors.New("unexpected L2 handbook layout")
	}
	result := make([]string, 0, len(VaultChapters))
	for i, chapter := range VaultChapters {
		lines := strings.Split(sections[i+1], "\n")
		expected := "<!-- devices: " + strings.Join(chapter.Devices, ", ") + " -->"
		if len(lines) < 3 || lines[0] != chapter.Title || strings.TrimSpace(lines[1]) != expected ||
			chapter.Numeric != (strings.TrimSpace(lines[2]) == "<!-- telemetry: required -->") {
			return nil, errors.New("L2 handbook chapter does not match the enrolled policy")
		}
		start := 2
		if chapter.Numeric {
			start++
		}
		content := strings.TrimSpace(strings.Join(lines[start:], "\n"))
		if content == "" {
			return nil, errors.New("L2 handbook chapter is empty")
		}
		result = append(result, content)
	}
	return result, nil
}

// SearchVaultChapters uses only the public device scope and curated topic labels.
func SearchVaultChapters(codes []string, focus string) []VaultChapter {
	order := []int{0, 1, 2, 3, 4}
	switch focus {
	case "异常机理":
		order = []int{4, 0, 3, 1, 2}
	case "现场SOP", "应急处置":
		order = []int{2, 0, 1, 4}
	}
	result := make([]VaultChapter, 0, len(order))
	for _, i := range order {
		chapter := VaultChapters[i]
		if !slices.ContainsFunc(chapter.Devices, func(code string) bool { return !slices.Contains(codes, code) }) {
			result = append(result, chapter)
		}
	}
	return result
}

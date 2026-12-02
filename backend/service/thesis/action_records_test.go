package thesis

import (
	"encoding/json"
	"strings"
	"testing"
	"unicode/utf8"
)

func TestAgentRecordPreservesReadableFieldsWithBounds(t *testing.T) {
	steps := make([]string, 14)
	for i := range steps {
		steps[i] = strings.Repeat("查", 140)
	}
	input := map[string]any{
		"title": strings.Repeat("炉", 210), "summary": "同窗检查转速和电流",
		"checklist": steps, "author": "当班运维员",
		"content": strings.Repeat("交", 1300), "reason": "核查烟气系统",
	}
	record, err := json.Marshal(input)
	if err != nil {
		t.Fatal(err)
	}
	bounded, err := boundAgentRecord(record)
	if err != nil {
		t.Fatal(err)
	}
	var output struct {
		Title     string
		Summary   string
		Checklist []string
		Author    string
		Content   string
		Reason    string
	}
	if err := json.Unmarshal(bounded, &output); err != nil {
		t.Fatal(err)
	}
	if utf8.RuneCountInString(output.Title) != 200 || utf8.RuneCountInString(output.Content) != 1200 {
		t.Errorf("unexpected title or content length")
	}
	if output.Summary != input["summary"] || output.Reason != input["reason"] || output.Author != input["author"] {
		t.Errorf("human-readable fields were lost")
	}
	if len(output.Checklist) != 12 || utf8.RuneCountInString(output.Checklist[0]) != 120 {
		t.Errorf("checklist does not respect its size budget")
	}
}

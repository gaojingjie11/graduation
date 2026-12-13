package thesis

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"unicode/utf8"
)

func TestScopedWorkorderDeniesCrossDevicePermission(t *testing.T) {
	access := Access{Granular: true, Devices: map[string]DeviceAccess{
		"IDF-01": {Permissions: []string{UseAnalysis, ReadWorkorders}},
		"RHF-02": {Permissions: []string{UseAnalysis}},
		"CLP-01": {Permissions: []string{ReadWorkorders}},
	}}
	accounts := &Accounts{}
	for _, code := range []string{"RHF-02", "CLP-01"} {
		_, err := accounts.ActionRecords(context.Background(), "viewer", access, "workorders", ActionRecordFilter{DeviceCode: code}, true)
		if !errors.Is(err, ErrActionDenied) {
			t.Fatalf("expected denied scoped lookup for %s, got %v", code, err)
		}
	}
}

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

func TestHumanActionAuthorizationDecouplesAnalysisPermission(t *testing.T) {
	access := Access{
		Devices: map[string]DeviceAccess{
			"RHF-01": {Group: AssetGroup{ID: "production"}, Permissions: []string{ReadAssets, ManageWorkorders}},
			"IDF-01": {Group: AssetGroup{ID: "flue"}, Permissions: []string{ReadAssets}},
		},
	}
	workorder := ActionPayload{DeviceCode: "RHF-01", Title: "检修冷却水阀", Summary: "更换密封垫", Priority: "high"}
	if err := authorizeActionWithMode(access, "create_workorder", workorder, true); err == nil {
		t.Fatal("agent proposal should still require analysis.use")
	}
	if err := authorizeActionWithMode(access, "create_workorder", workorder, false); err != nil {
		t.Fatalf("human operator with workorder.manage rejected: %v", err)
	}
	if err := authorizeActionWithMode(access, "create_workorder", ActionPayload{DeviceCode: "IDF-01", Title: "越权建单", Summary: "测试", Priority: "low"}, false); err == nil {
		t.Fatal("human without workorder.manage on IDF-01 should be rejected")
	}
	notice := ActionPayload{GroupID: "production", Title: "交接提醒", Content: "关注步进梁水压", Severity: "info"}
	if err := authorizeActionWithMode(access, "publish_notice", notice, false); err != nil {
		t.Fatalf("human group notice rejected: %v", err)
	}
	if err := authorizeActionWithMode(Access{}, "request_access", ActionPayload{GroupID: "production", RoleID: "operator", Reason: "跨班组协查"}, false); err != nil {
		t.Fatalf("ungranted user should be allowed to request access: %v", err)
	}
}

package thesis

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	data "ruitong-new-service/service/thesis"
)

type humanActionAccounts struct {
	testAccounts
	recordFilter data.ActionRecordFilter
	dispositions map[string]data.AlertDisposition
	executed     []struct {
		kind    string
		payload data.ActionPayload
	}
}

func (a *humanActionAccounts) CreateProposal(context.Context, data.User, string, string, string, string, data.ActionPayload, string, int64) (data.Action, error) {
	return data.Action{}, nil
}
func (a *humanActionAccounts) DecideProposal(context.Context, data.User, string, bool) (data.Action, error) {
	return data.Action{}, nil
}
func (a *humanActionAccounts) ReadProposal(context.Context, string, data.Access, string) (data.ActionView, error) {
	return data.ActionView{}, nil
}
func (a *humanActionAccounts) ExecuteHumanAction(_ context.Context, _ data.User, kind string, p data.ActionPayload) (map[string]any, error) {
	a.executed = append(a.executed, struct {
		kind    string
		payload data.ActionPayload
	}{kind, p})
	return map[string]any{"ok": true, "kind": kind}, nil
}
func (a *humanActionAccounts) ReviewAccessRequest(context.Context, data.User, string, string) (map[string]any, error) {
	return map[string]any{"status": "approved"}, nil
}
func (a *humanActionAccounts) ActionRecords(_ context.Context, _ string, _ data.Access, _ string, filter data.ActionRecordFilter, _ bool) ([]json.RawMessage, error) {
	a.recordFilter = filter
	if filter.DeviceCode == "CLP-01" {
		return nil, data.ErrActionDenied
	}
	return []json.RawMessage{}, nil
}
func (a *humanActionAccounts) Dispositions(context.Context, []string) (map[string]data.AlertDisposition, error) {
	return a.dispositions, nil
}

func TestBoardOverviewExcludesResolvedAlerts(t *testing.T) {
	alerts := data.NewDataset().Alerts
	resolved, investigating := alerts[0].ID, alerts[1].ID
	store := &humanActionAccounts{
		testAccounts: testAccounts{"operator": {Username: "operator"}},
		dispositions: map[string]data.AlertDisposition{
			resolved:      {Status: "resolved"},
			investigating: {Status: "investigating"},
		},
	}
	sessionKey := bytes.Repeat([]byte("s"), 32)
	engine, err := newEngine(store, testKey, sessionKey, nil)
	if err != nil {
		t.Fatal(err)
	}
	token, err := (&api{key: sessionKey}).signToken("operator", 0)
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		path         string
		wantResolved bool
	}{
		{path: "/api/thesis/overview?surface=board"},
		{path: "/api/thesis/overview", wantResolved: true},
	} {
		request := httptest.NewRequest(http.MethodGet, tc.path, nil)
		request.Header.Set("Authorization", "Bearer "+token)
		response := httptest.NewRecorder()
		engine.ServeHTTP(response, request)
		if response.Code != http.StatusOK {
			t.Fatalf("%s: status = %d", tc.path, response.Code)
		}
		var body struct {
			Data struct {
				AlertCount int
				Alerts     []data.Alert
			}
		}
		if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil {
			t.Fatal(err)
		}
		wantCount := len(alerts) - 1
		if tc.wantResolved {
			wantCount++
		}
		if body.Data.AlertCount != wantCount || len(body.Data.Alerts) != wantCount {
			t.Fatalf("%s: count = %d, list size = %d, want %d", tc.path, body.Data.AlertCount, len(body.Data.Alerts), wantCount)
		}
		states := make(map[string]string)
		for _, alert := range body.Data.Alerts {
			states[alert.ID] = alert.DispositionStatus
		}
		if (states[resolved] == "resolved") != tc.wantResolved || states[investigating] != "investigating" {
			t.Fatalf("%s: unexpected alert states %v", tc.path, states)
		}
	}
}

func TestHumanOperationsEndpointsRejectDelegationAndValidatePayloads(t *testing.T) {
	store := &humanActionAccounts{testAccounts: testAccounts{"operator": {Username: "operator"}}}
	sessionKey := bytes.Repeat([]byte("s"), 32)
	engine, err := newEngine(store, testKey, sessionKey, nil)
	if err != nil {
		t.Fatal(err)
	}
	userToken, err := (&api{key: sessionKey}).signToken("operator", 0)
	if err != nil {
		t.Fatal(err)
	}
	delegatedToken, assertion := testDelegation(t, engine, userToken, "operator", "coordinator")

	send := func(method, path string, body any, token, delegation string) *httptest.ResponseRecorder {
		raw, _ := json.Marshal(body)
		req := httptest.NewRequest(method, "/api/thesis"+path, bytes.NewReader(raw))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Authorization", "Bearer "+token)
		if delegation != "" {
			req.Header.Set("X-Agent-Delegation", delegation)
		}
		rec := httptest.NewRecorder()
		engine.ServeHTTP(rec, req)
		return rec
	}

	if res := send(http.MethodGet, "/agent/records/workorders?deviceCode=RHF-02", nil, delegatedToken, assertion); res.Code != http.StatusOK || store.recordFilter.DeviceCode != "RHF-02" {
		t.Fatalf("scoped workorders must preserve the target device: %d, %q", res.Code, store.recordFilter.DeviceCode)
	}
	if res := send(http.MethodGet, "/agent/alerts/ALM-001/workorders?deviceCode=IDF-01", nil, delegatedToken, assertion); res.Code != http.StatusOK ||
		store.recordFilter != (data.ActionRecordFilter{DeviceCode: "IDF-01", AlertID: "ALM-001"}) {
		t.Fatalf("alert lookup did not preserve the scope: %d, %#v", res.Code, store.recordFilter)
	}
	if res := send(http.MethodGet, "/agent/records/workorders?deviceCode=CLP-01", nil, delegatedToken, assertion); res.Code != http.StatusForbidden {
		t.Fatalf("scoped workorders must report access denial, got %d", res.Code)
	}

	if res := send(http.MethodPost, "/workorders", map[string]any{
		"deviceCode": "RHF-01", "title": "点检炉门密封", "summary": "排班例行检查", "priority": "medium",
	}, delegatedToken, assertion); res.Code != http.StatusForbidden {
		t.Fatalf("delegated token must be rejected on human workorder endpoint, got %d", res.Code)
	}

	if res := send(http.MethodPost, "/workorders", map[string]any{
		"deviceCode": "RHF-01", "title": "点检炉门密封", "summary": "排班例行检查", "priority": "medium",
	}, userToken, ""); res.Code != http.StatusOK {
		t.Fatalf("human workorder creation failed: %d %s", res.Code, res.Body.String())
	}

	if res := send(http.MethodPatch, "/workorders/WO-20261203-1", map[string]any{
		"deviceCode": "RHF-01", "status": "in_progress",
	}, userToken, ""); res.Code != http.StatusOK {
		t.Fatalf("human workorder update failed: %d %s", res.Code, res.Body.String())
	}

	if res := send(http.MethodPost, "/notices", map[string]any{
		"groupId": "production", "title": "夜班通报", "content": "核查引风机轴承温升", "severity": "warning",
	}, userToken, ""); res.Code != http.StatusOK {
		t.Fatalf("human notice creation failed: %d %s", res.Code, res.Body.String())
	}

	if res := send(http.MethodPost, "/access-requests", map[string]any{
		"groupId": "flue", "roleId": "operator", "reason": "跨组排查烟道静压联动",
	}, userToken, ""); res.Code != http.StatusOK {
		t.Fatalf("human access request failed: %d %s", res.Code, res.Body.String())
	}

	if res := send(http.MethodPost, "/access-requests", map[string]any{
		"groupId": "flue", "roleId": "administrator", "reason": "尝试申请管理员",
	}, userToken, ""); res.Code != http.StatusBadRequest {
		t.Fatalf("admin role request should fail validation, got %d", res.Code)
	}

	optRes := scopedRequest(engine, http.MethodGet, "/access-requests/options", userToken, "")
	if optRes.Code != http.StatusOK {
		t.Fatalf("options endpoint failed: %d", optRes.Code)
	}
	if len(store.executed) != 4 {
		t.Fatalf("expected 4 executed human actions, got %d", len(store.executed))
	}
}

package thesis

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	data "ruitong-new-service/service/thesis"
)

func TestAlertClosureRequiresRecovery(t *testing.T) {
	trigger := time.Date(2026, 11, 8, 6, 30, 0, 0, time.UTC)
	alert := data.Alert{DeviceCode: "IDF-01", OccurredAt: trigger}
	for _, tc := range []struct {
		name, status string
		sample       time.Time
		allowed      bool
	}{
		{name: "missing sample"},
		{name: "normal sample before alert", status: "normal", sample: trigger.Add(-time.Minute)},
		{name: "still breaching on trigger", status: "warning", sample: trigger},
		{name: "still breaching after trigger", status: "critical", sample: trigger.Add(time.Minute)},
		{name: "post-alert recovery", status: "normal", sample: trigger.Add(time.Minute), allowed: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			a := &api{dataset: data.Dataset{Devices: []data.Device{{Code: alert.DeviceCode, Status: tc.status, UpdatedAt: tc.sample}}}}
			if reason := a.alertClosureBlock(alert); (reason == "") != tc.allowed {
				t.Fatalf("allowed = %t, got %q", tc.allowed, reason)
			}
		})
	}
}

func TestOperationsAlertAndWorkorderLifecycle(t *testing.T) {
	dsn := os.Getenv("THESIS_TEST_LIFECYCLE_DSN")
	if dsn == "" {
		t.Skip("set THESIS_TEST_LIFECYCLE_DSN to an isolated PostgreSQL schema")
	}
	ctx := context.Background()
	dataset := data.NewDataset()
	accounts, err := data.OpenAccounts(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer accounts.Close()
	if err := accounts.InitializeAccess(ctx, dataset.Devices); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"admin", "operator", "viewer"} {
		role := "operator"
		if name == "viewer" {
			role = "viewer"
		}
		if err := accounts.CreateInitial(ctx, name, "local-test-password", role, name); err != nil {
			t.Fatal(err)
		}
	}
	event := dataset.Alerts[0]
	a := &api{dataset: dataset}
	for _, candidate := range dataset.Alerts {
		if a.alertClosureBlock(candidate) == "" {
			event = candidate
			break
		}
	}
	if reason := a.alertClosureBlock(event); reason != "" {
		t.Fatalf("test fixture requires a recovered alert: %s", reason)
	}
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	if _, err := pool.Exec(ctx, `INSERT INTO access_grants(username,role_id,device_code)
		VALUES('viewer','viewer',$1) ON CONFLICT DO NOTHING`, event.DeviceCode); err != nil {
		t.Fatal(err)
	}

	sessionKey := bytes.Repeat([]byte("s"), 32)
	engine, err := newEngine(accounts, testKey, sessionKey, nil)
	if err != nil {
		t.Fatal(err)
	}
	signer := &api{key: sessionKey}
	admin, err := signer.signToken("admin", 0)
	if err != nil {
		t.Fatal(err)
	}
	operator, err := signer.signToken("operator", 0)
	if err != nil {
		t.Fatal(err)
	}
	viewer, err := signer.signToken("viewer", 0)
	if err != nil {
		t.Fatal(err)
	}
	send := func(method, path, token string, body any, want int) map[string]any {
		t.Helper()
		raw, err := json.Marshal(body)
		if err != nil {
			t.Fatal(err)
		}
		req := httptest.NewRequest(method, "/api/thesis"+path, bytes.NewReader(raw))
		req.Header.Set("Authorization", "Bearer "+token)
		req.Header.Set("Content-Type", "application/json")
		res := httptest.NewRecorder()
		engine.ServeHTTP(res, req)
		if res.Code != want {
			t.Fatalf("%s %s: got %d, want %d: %s", method, path, res.Code, want, res.Body.String())
		}
		var result struct{ Data map[string]any }
		if err := json.Unmarshal(res.Body.Bytes(), &result); err != nil {
			t.Fatal(err)
		}
		return result.Data
	}

	payload := map[string]string{"deviceCode": event.DeviceCode, "alertId": event.ID, "title": "核对采样", "summary": "核对告警发生后的设备状态", "priority": "medium"}
	id := send(http.MethodPost, "/workorders", operator, payload, http.StatusOK)["workorderId"].(string)
	delete(payload, "alertId")
	standalone := send(http.MethodPost, "/workorders", operator, payload, http.StatusOK)["workorderId"].(string)
	transition := map[string]string{"deviceCode": event.DeviceCode, "status": "in_progress"}
	send(http.MethodPatch, "/workorders/"+id, operator, transition, http.StatusOK)
	transition["status"] = "closed"
	send(http.MethodPatch, "/workorders/"+id, operator, transition, http.StatusBadRequest)
	transition["note"] = "已完成现场检查"
	send(http.MethodPatch, "/workorders/"+id, operator, transition, http.StatusOK)
	transition["note"] = "重复提交"
	send(http.MethodPatch, "/workorders/"+id, operator, transition, http.StatusOK)
	var status, note string
	var standaloneLinked bool
	if err := pool.QueryRow(ctx, `SELECT status,completion_note,
		(SELECT alert_id IS NOT NULL FROM maintenance_workorders WHERE id=$2)
		FROM maintenance_workorders WHERE id=$1`, id, standalone).Scan(&status, &note, &standaloneLinked); err != nil {
		t.Fatal(err)
	}
	if status != "closed" || note != "已完成现场检查" || standaloneLinked {
		t.Fatalf("unexpected workorder persistence: %s, %q, standalone linked = %t", status, note, standaloneLinked)
	}

	detail := "/alerts/" + event.ID
	read := send(http.MethodGet, detail, viewer, nil, http.StatusOK)
	if read["dispositionStatus"] != "unacknowledged" || read["workorderId"] != id {
		t.Fatalf("completed workorder changed alert state or association: %v", read)
	}
	payload["alertId"] = event.ID
	followUp := send(http.MethodPost, "/workorders", operator, payload, http.StatusOK)["workorderId"].(string)
	reason := map[string]string{"note": "采样恢复后现场复核通过"}
	send(http.MethodPost, detail+"/close", viewer, reason, http.StatusForbidden)
	send(http.MethodPost, detail+"/close", operator, reason, http.StatusForbidden)
	send(http.MethodPost, detail+"/close", admin, map[string]string{"note": " "}, http.StatusBadRequest)
	send(http.MethodPost, detail+"/close", admin, reason, http.StatusOK)
	send(http.MethodPost, detail+"/close", admin, map[string]string{"note": "重复关闭"}, http.StatusOK)
	read = send(http.MethodGet, detail, viewer, nil, http.StatusOK)
	if read["dispositionStatus"] != "resolved" || read["dispositionNote"] != reason["note"] || read["workorderId"] != followUp {
		t.Fatalf("unexpected closed alert: %v", read)
	}
	if err := pool.QueryRow(ctx, `SELECT status FROM maintenance_workorders WHERE id=$1`, followUp).Scan(&status); err != nil {
		t.Fatal(err)
	}
	if status != "open" {
		t.Fatalf("closing the alert changed the follow-up workorder to %s", status)
	}
}

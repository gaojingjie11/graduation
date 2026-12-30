package thesis

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"os"
	"slices"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	data "ruitong-new-service/service/thesis"
)

type workorderTestAccounts struct{ *data.Accounts }

// The fixture exercises normal delegation and RBAC without starting an Agent task server.
func (workorderTestAccounts) AgentTaskActive(context.Context, string, string, string, int64) (bool, error) {
	return true, nil
}

func TestAlertWorkordersFindsOlderRecordsWithinDeviceScope(t *testing.T) {
	dsn := os.Getenv("THESIS_TEST_LINKED_WORKORDERS_DSN")
	if dsn == "" {
		t.Skip("set THESIS_TEST_LINKED_WORKORDERS_DSN to an isolated PostgreSQL database")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	accounts, err := data.OpenAccounts(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(accounts.Close)
	if err := accounts.InitializeAccess(ctx, data.NewDataset().Devices); err != nil {
		t.Fatal(err)
	}
	for _, user := range []string{"operator", "viewer"} {
		if err := accounts.CreateInitial(ctx, user, "local-test-password", user, user); err != nil {
			t.Fatal(err)
		}
	}
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	if _, err := pool.Exec(ctx, `
		INSERT INTO maintenance_workorders(id,device_code,alert_id,title,priority,status,summary,created_by,created_at,updated_at)
		VALUES
			('WO-OLD-LINK','IDF-01','ALM-001','关联的旧工单','high','in_progress','测试','operator','2026-11-08','2026-11-08'),
			('WO-OLD-LEGACY','IDF-01',NULL,'旧版关联的工单','high','closed','测试','operator','2026-11-07','2026-11-07'),
			('WO-WRONG-DEVICE','RHF-02','ALM-001','其他设备工单','high','open','测试','operator','2026-11-09','2026-11-09');
		INSERT INTO alert_dispositions(alert_id,device_code,status,note,workorder_id,updated_by)
		VALUES ('ALM-001','IDF-01','unacknowledged','','WO-OLD-LEGACY','operator');
		INSERT INTO maintenance_workorders(id,device_code,title,priority,status,summary,created_by,created_at,updated_at)
		SELECT 'WO-NEW-'||n,'IDF-01','较新的无关工单','low','open','测试','operator','2026-12-08','2026-12-08' FROM generate_series(1,61) n
	`); err != nil {
		t.Fatal(err)
	}
	sessionKey := bytes.Repeat([]byte("s"), 32)
	engine, err := newEngine(workorderTestAccounts{accounts}, testKey, sessionKey, nil)
	if err != nil {
		t.Fatal(err)
	}
	signer := api{key: sessionKey}
	for _, tc := range []struct {
		user, path string
		status     int
		wantIDs    []string
	}{
		{"operator", "/agent/alerts/ALM-001/workorders?deviceCode=IDF-01", http.StatusOK, []string{"WO-OLD-LINK", "WO-OLD-LEGACY"}},
		{"operator", "/agent/alerts/ALM-001/workorders?deviceCode=RHF-02", http.StatusNotFound, nil},
		{"operator", "/agent/alerts/ALM-007/workorders?deviceCode=CLP-01", http.StatusOK, []string{}},
		{"operator", "/agent/alerts/ALM-001/workorders", http.StatusBadRequest, nil},
		{"viewer", "/agent/alerts/ALM-001/workorders?deviceCode=IDF-01", http.StatusForbidden, nil},
	} {
		token, err := signer.signToken(tc.user, 0)
		if err != nil {
			t.Fatal(err)
		}
		delegated, assertion := testDelegation(t, engine, token, tc.user, "coordinator")
		response := scopedRequest(engine, http.MethodGet, tc.path, delegated, assertion)
		if response.Code != tc.status {
			t.Fatalf("%s %s: status %d, want %d", tc.user, tc.path, response.Code, tc.status)
		}
		var body struct{ Data []struct{ ID string } }
		if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil {
			t.Fatal(err)
		}
		ids := make([]string, 0, len(body.Data))
		for _, record := range body.Data {
			ids = append(ids, record.ID)
		}
		if !slices.Equal(ids, tc.wantIDs) {
			t.Fatalf("%s %s: got %v, want %v", tc.user, tc.path, ids, tc.wantIDs)
		}
	}
}

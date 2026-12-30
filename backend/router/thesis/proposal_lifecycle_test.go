package thesis

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	data "ruitong-new-service/service/thesis"
)

// Run the real Gin, session, delegation, authorization and transaction paths.
// Every run uses a fresh schema, including when repeated with -count.
func TestAgentProposalLifecycle(t *testing.T) {
	dsn := os.Getenv("THESIS_TEST_PROPOSALS_DSN")
	if dsn == "" {
		t.Skip("set THESIS_TEST_PROPOSALS_DSN to an isolated PostgreSQL URL")
	}
	conn, err := url.Parse(dsn)
	if err != nil || (conn.Scheme != "postgres" && conn.Scheme != "postgresql") {
		t.Fatal("expected PostgreSQL URL")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	admin, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer admin.Close()
	schema := fmt.Sprintf("proposal_test_%d", time.Now().UnixNano())
	if _, err = admin.Exec(ctx, "CREATE SCHEMA "+schema); err != nil {
		t.Fatal(err)
	}
	defer admin.Exec(context.Background(), "DROP SCHEMA "+schema+" CASCADE")
	query := conn.Query()
	query.Set("search_path", schema)
	conn.RawQuery = query.Encode()
	accounts, err := data.OpenAccounts(ctx, conn.String())
	if err != nil {
		t.Fatal(err)
	}
	defer accounts.Close()
	if err = accounts.InitializeAccess(ctx, data.NewDataset().Devices); err != nil {
		t.Fatal(err)
	}
	if err = accounts.CreateInitial(ctx, "operator", "local-test-password", "operator", "operator"); err != nil {
		t.Fatal(err)
	}
	access, err := accounts.ResolveAccess(ctx, "operator")
	if err != nil {
		t.Fatal(err)
	}
	pool, err := pgxpool.New(ctx, conn.String())
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	sql := func(q string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, q, args...); err != nil {
			t.Fatal(err)
		}
	}
	const taskID = "26d41bed-3553-42a0-969a-60b2bddc4747"
	sql(`CREATE TABLE agent_conversations (id UUID PRIMARY KEY, owner text, access_tag text, deleted_at timestamptz);
        CREATE TABLE agent_tasks (id UUID PRIMARY KEY, conversation_id UUID, owner text, status text, document jsonb NOT NULL DEFAULT '{}')`)
	sql("INSERT INTO agent_conversations(id,owner,access_tag) VALUES ($1,'operator',$2)", taskID, access.AgentScope())
	sql("INSERT INTO agent_tasks(id,conversation_id,owner,status) VALUES ($1,$1,'operator','running')", taskID)
	key := bytes.Repeat([]byte("s"), 32)
	engine, err := newEngine(accounts, testKey, key, nil)
	if err != nil {
		t.Fatal(err)
	}
	token, err := (&api{key: key}).signToken("operator", 0)
	if err != nil {
		t.Fatal(err)
	}
	legacy, legacySpec := testDelegation(t, engine, token, "operator", "coordinator")
	if res := scopedRequest(engine, "GET", "/agent/records/workorders", legacy, legacySpec); res.Code != 200 {
		t.Fatalf("old schema %d", res.Code)
	}
	sql(`ALTER TABLE agent_tasks ADD COLUMN lease_epoch bigint NOT NULL DEFAULT 0, ADD COLUMN lease_until timestamptz;
        UPDATE agent_tasks SET lease_epoch=1,lease_until=now()+interval '1 min'`)
	if res := scopedRequest(engine, "GET", "/agent/records/workorders", legacy, legacySpec); res.Code != 403 {
		t.Fatalf("old lease used new task: %d", res.Code)
	}
	delegated, spec := testDelegationAtEpoch(t, engine, token, "operator", "coordinator", 1)
	worker, workerSpec := testDelegationAtEpoch(t, engine, token, "operator", "data", 1)
	post := func(path, bearer, assertion, body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, "/api/thesis"+path, bytes.NewBufferString(body))
		req.Header.Set("Authorization", "Bearer "+bearer)
		req.Header.Set("Content-Type", "application/json")
		if assertion != "" {
			req.Header.Set(delegationHeader, assertion)
		}
		res := httptest.NewRecorder()
		engine.ServeHTTP(res, req)
		return res
	}
	const path = "/agent/proposals"
	message := func(op, title string) string {
		raw, _ := json.Marshal(map[string]any{"operationId": op, "actionType": "create_workorder", "payload": map[string]string{
			"title": title, "priority": "medium", "summary": "恢复时不得重复建单", "deviceCode": "RHF-02"}})
		return string(raw)
	}
	body := message("op-1", "例行检查")
	assertStatus := func(r *httptest.ResponseRecorder, want int) {
		t.Helper()
		if r.Code != want {
			t.Fatalf("status=%d, want %d; %s", r.Code, want, r.Body.String())
		}
	}
	assertStatus(post(path, worker, workerSpec, body), 403)
	assertStatus(post(path, delegated, spec, message("bad id", "检查")), 400)
	concurrent := func(send func() *httptest.ResponseRecorder) data.Action {
		t.Helper()
		records := make([]*httptest.ResponseRecorder, 10)
		var wg sync.WaitGroup
		for i := range records {
			wg.Add(1)
			go func() { defer wg.Done(); records[i] = send() }()
		}
		wg.Wait()
		var first data.Action
		for i, res := range records {
			assertStatus(res, 200)
			var reply struct{ Data data.Action }
			if err := json.Unmarshal(res.Body.Bytes(), &reply); err != nil {
				t.Fatal(err)
			}
			action := reply.Data
			if i == 0 {
				first = action
			}
			if action.ID == "" || action.ID != first.ID || !bytes.Equal(action.Result, first.Result) {
				t.Fatalf("mismatched proposal %+v", action)
			}
		}
		return first
	}
	created := concurrent(func() *httptest.ResponseRecorder { return post(path, delegated, spec, body) })
	if created.Status != "pending" {
		t.Fatal(created.Status)
	}
	assertStatus(post(path, delegated, spec, message("op-1", "修改内容")), 409)
	approve := "/actions/" + created.ID + "/approve"
	assertStatus(post(approve, "", "", ""), 401)
	assertStatus(post(approve, delegated, spec, ""), 403)
	assertStatus(post(approve, token, "", ""), 409)
	sql("UPDATE agent_tasks SET status='cancelling'")
	assertStatus(post(path, delegated, spec, body), 403)
	sql("UPDATE agent_tasks SET status='running', lease_until=now()-interval '1 minute'")
	assertStatus(post(path, delegated, spec, body), 403)
	sql("UPDATE agent_tasks SET lease_epoch=2, lease_until=now()+interval '1 minute'")
	assertStatus(post(path, delegated, spec, body), 403)
	// Authorized takeover of the same task must recover the original proposal.
	replacement, renewed := testDelegationAtEpoch(t, engine, token, "operator", "coordinator", 2)
	if again := concurrent(func() *httptest.ResponseRecorder { return post(path, replacement, renewed, body) }); again.ID != created.ID {
		t.Fatal("proposal replaced")
	}
	sql("UPDATE agent_tasks SET status='completed'")
	assertStatus(post(approve, token, "", ""), 409)
	sql("UPDATE agent_tasks SET document=jsonb_build_object('proposals',jsonb_build_array($1::text))", created.ID)
	sql("UPDATE agent_conversations SET deleted_at=now()")
	assertStatus(post(approve, token, "", ""), 409)
	sql("UPDATE agent_conversations SET deleted_at=NULL")
	result := concurrent(func() *httptest.ResponseRecorder { return post(approve, token, "", "") })
	var receipt struct{ WorkorderID string }
	if err := json.Unmarshal(result.Result, &receipt); err != nil || receipt.WorkorderID == "" || result.Status != "approved" {
		t.Fatalf("missing receipt %v", err)
	}
	assertStatus(post("/actions/"+created.ID+"/reject", token, "", ""), 409)
	var proposals, works int
	var workID string
	if err := pool.QueryRow(ctx, `SELECT (SELECT count(*) FROM agent_action_proposals), count(*), min(id) FROM maintenance_workorders`).Scan(&proposals, &works, &workID); err != nil || proposals != 1 || works != 1 || workID != receipt.WorkorderID {
		t.Fatalf("proposals=%d workorders=%d matching=%t err=%v", proposals, works, workID == receipt.WorkorderID, err)
	}
	sql("DELETE FROM access_grants WHERE username='operator'")
	assertStatus(post(approve, token, "", ""), 403)
}

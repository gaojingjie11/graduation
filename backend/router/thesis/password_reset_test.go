package thesis

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"

	data "ruitong-new-service/service/thesis"
)

func TestPasswordResetAllowsDirectLogin(t *testing.T) {
	dsn := os.Getenv("THESIS_TEST_RESET_DSN")
	if dsn == "" {
		t.Skip("set THESIS_TEST_RESET_DSN to an empty integration-test database")
	}
	ctx := context.Background()
	accounts, err := data.OpenAccounts(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer accounts.Close()
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()

	devices := data.NewDataset().Devices
	if err := accounts.InitializeAccess(ctx, devices); err != nil {
		t.Fatal(err)
	}
	const original = "original-password"
	for _, username := range []string{"admin", "operator"} {
		if err := accounts.CreateInitial(ctx, username, original, "operator", username); err != nil {
			t.Fatal(err)
		}
	}
	// The v10 fixture predates the v14 platform role and grant-scope trigger.
	if _, err := pool.Exec(ctx, `ALTER TABLE users ADD COLUMN must_change_password BOOLEAN NOT NULL DEFAULT false;
		UPDATE users SET must_change_password=true WHERE username='operator';
		ALTER TABLE access_audit_logs ADD COLUMN envelope_id TEXT NOT NULL;
		DROP TRIGGER access_grant_scope_check ON access_grants;
		DELETE FROM access_roles WHERE id='basic_user';
		DELETE FROM access_permissions WHERE id IN ('page.preview','analysis.chat','access.request.self');
		UPDATE access_state SET schema_version=10 WHERE singleton`); err != nil {
		t.Fatal(err)
	}
	if err := accounts.InitializeAccess(ctx, devices); err != nil {
		t.Fatal(err)
	}
	var oldColumnExists bool
	if err := pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM information_schema.columns
		WHERE table_schema=current_schema() AND table_name='users' AND column_name='must_change_password')`).Scan(&oldColumnExists); err != nil || oldColumnExists {
		t.Fatalf("legacy password field still present: %t, error: %v", oldColumnExists, err)
	}
	if err := accounts.InitializeAccess(ctx, devices); err != nil {
		t.Fatal(err)
	}

	engine, err := newEngine(accounts, bytes.Repeat([]byte("d"), 32), bytes.Repeat([]byte("s"), 32), nil)
	if err != nil {
		t.Fatal(err)
	}
	login := func(username, password string, want int) string {
		t.Helper()
		req := httptest.NewRequest(http.MethodPost, "/api/thesis/login",
			strings.NewReader(fmt.Sprintf(`{"username":%q,"password":%q}`, username, password)))
		req.Header.Set("Content-Type", "application/json")
		res := httptest.NewRecorder()
		engine.ServeHTTP(res, req)
		if res.Code != want {
			t.Fatalf("login %s: got %d, want %d", username, res.Code, want)
		}
		var body struct{ Data struct{ Token string } }
		if err := json.Unmarshal(res.Body.Bytes(), &body); err != nil {
			t.Fatal(err)
		}
		return body.Data.Token
	}
	admin := login("admin", original, http.StatusOK)
	old := login("operator", original, http.StatusOK)
	reset := "/access/users/operator/reset-password"
	resetPassword := func(path, token, password string) int {
		req := httptest.NewRequest(http.MethodPost, "/api/thesis"+path,
			strings.NewReader(fmt.Sprintf(`{"password":%q}`, password)))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Authorization", "Bearer "+token)
		res := httptest.NewRecorder()
		engine.ServeHTTP(res, req)
		return res.Code
	}
	const replacement = "operator-replacement-password"
	if got := resetPassword(reset, old, replacement); got != http.StatusForbidden {
		t.Fatalf("non-administrator reset returned %d", got)
	}
	if got := scopedRequest(engine, http.MethodPost, reset, admin, "").Code; got != http.StatusBadRequest {
		t.Fatalf("reset without a password returned %d", got)
	}
	if got := resetPassword(reset, admin, "123456"); got != http.StatusBadRequest {
		t.Fatalf("reset with a short password returned %d", got)
	}
	if got := scopedRequest(engine, http.MethodGet, "/session", old, "").Code; got != http.StatusOK {
		t.Fatalf("invalid reset interrupted an existing session: %d", got)
	}
	if got := resetPassword(reset, admin, replacement); got != http.StatusOK {
		t.Fatalf("reset returned %d", got)
	}
	if got := scopedRequest(engine, http.MethodGet, "/session", old, "").Code; got != http.StatusUnauthorized {
		t.Fatalf("old session returned %d", got)
	}
	login("operator", original, http.StatusUnauthorized)
	fresh := login("operator", replacement, http.StatusOK)
	if got := scopedRequest(engine, http.MethodGet, "/devices", fresh, "").Code; got != http.StatusOK {
		t.Fatalf("account could not access devices after reset: %d", got)
	}
	settings := scopedRequest(engine, http.MethodGet, "/access", admin, "")
	if settings.Code != http.StatusOK || strings.Contains(settings.Body.String(), "mustChangePassword") {
		t.Fatalf("administration settings returned %d or exposed removed field", settings.Code)
	}
}

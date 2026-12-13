package thesis

import (
	"context"
	"os"
	"testing"
	"time"
)

func TestVaultAuditResourceIDMigration(t *testing.T) {
	dsn := os.Getenv("THESIS_TEST_AUDIT_DSN")
	if dsn == "" {
		t.Skip("set THESIS_TEST_AUDIT_DSN to an empty integration-test database")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	accounts, err := OpenAccounts(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer accounts.Close()
	devices := NewDataset().Devices
	if err := accounts.InitializeAccess(ctx, devices); err != nil {
		t.Fatal(err)
	}
	// The v12 audit migration also runs all later migrations on startup.
	var currentVersion int
	if err := accounts.pool.QueryRow(ctx, `SELECT schema_version FROM access_state WHERE singleton`).Scan(&currentVersion); err != nil || currentVersion < 12 {
		t.Fatalf("unexpected initial schema: version %d, error %v", currentVersion, err)
	}
	audit := VaultAudit{
		RequestID: "audit-request", Username: "test-auditor", Actor: "human",
		Ref: VaultRef{ID: "test-resource", Kind: "telemetry_day", Policy: "actor:human"}, Decision: "ALLOW",
	}
	record := func() {
		t.Helper()
		if err := accounts.pool.QueryRow(ctx, `SELECT revision FROM access_state WHERE singleton`).Scan(&audit.Revision); err != nil {
			t.Fatal(err)
		}
		if err := accounts.RecordVaultAudit(ctx, audit); err != nil {
			t.Fatal(err)
		}
	}
	record()

	if _, err := accounts.pool.Exec(ctx, `
		ALTER TABLE access_audit_logs ADD COLUMN envelope_id TEXT NOT NULL DEFAULT 'different-identifier';
		UPDATE access_state SET schema_version=11 WHERE singleton
	`); err != nil {
		t.Fatal(err)
	}
	if err := accounts.InitializeAccess(ctx, devices); err == nil {
		t.Fatal("migration unexpectedly accepted a distinct envelope ID")
	}
	var oldID string
	if err := accounts.pool.QueryRow(ctx, `SELECT envelope_id FROM access_audit_logs`).Scan(&oldID); err != nil || oldID != "different-identifier" {
		t.Fatalf("failed migration did not retain the original ID: %v", err)
	}
	if _, err := accounts.pool.Exec(ctx, `UPDATE access_audit_logs SET envelope_id=resource_id`); err != nil {
		t.Fatal(err)
	}
	if err := accounts.InitializeAccess(ctx, devices); err != nil {
		t.Fatal(err)
	}
	var version int
	var legacyColumnExists bool
	if err := accounts.pool.QueryRow(ctx, `SELECT schema_version, EXISTS (
		SELECT 1 FROM information_schema.columns WHERE table_schema=current_schema()
		AND table_name='access_audit_logs' AND column_name='envelope_id'
	) FROM access_state WHERE singleton`).Scan(&version, &legacyColumnExists); err != nil || version != currentVersion || legacyColumnExists {
		t.Fatalf("unexpected post-migration schema: version %d, old column %t, error %v", version, legacyColumnExists, err)
	}
	record()
	entries, err := accounts.ListVaultAudits(ctx, VaultAuditFilter{}, 10)
	if err != nil || len(entries) != 2 || entries[0].ResourceID != audit.Ref.ID || entries[1].ResourceID != audit.Ref.ID {
		t.Fatalf("audit read after migration: count %d, error %v", len(entries), err)
	}
}

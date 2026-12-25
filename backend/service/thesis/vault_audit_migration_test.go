package thesis

import (
	"context"
	"errors"
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgconn"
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
		DROP TRIGGER access_grant_scope_check ON access_grants;
		DELETE FROM access_roles WHERE id='basic_user';
		DELETE FROM access_permissions WHERE id IN ('page.preview','analysis.chat','access.request.self');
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

func TestVaultAuditRecordsDifferentKeyPurposes(t *testing.T) {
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

	// Recreate the v14 key table layout, with one existing issuance row.
	if _, err := accounts.pool.Exec(ctx, `
		ALTER TABLE abe_subject_keys DROP COLUMN purpose;
		ALTER TABLE abe_subject_keys ADD CONSTRAINT abe_subject_keys_scope_unique
			UNIQUE(scheme,is_sandbox,params_id,username,agent_role,access_revision);
		INSERT INTO abe_subject_keys(key_id,params_id,username,agent_role,access_revision,attributes,sk_bytes,o_hash,extract_ms)
			SELECT 'old-key','test-params','test-purpose-auditor','maintenance',revision,ARRAY['actor:maintenance'],256,'test',1
			FROM access_state WHERE singleton;
		UPDATE access_state SET schema_version=14 WHERE singleton`); err != nil {
		t.Fatal(err)
	}
	_, err = accounts.pool.Exec(ctx, `INSERT INTO abe_subject_keys
		(key_id,params_id,username,agent_role,access_revision,attributes,sk_bytes,o_hash,extract_ms)
		SELECT 'conflicting-key',params_id,username,agent_role,access_revision,attributes,sk_bytes,o_hash,extract_ms
		FROM abe_subject_keys WHERE key_id='old-key'`)
	var conflict *pgconn.PgError
	if !errors.As(err, &conflict) || conflict.ConstraintName != "abe_subject_keys_scope_unique" {
		t.Fatalf("expected the v14 scope conflict, got %v", err)
	}
	if err := accounts.InitializeAccess(ctx, devices); err != nil {
		t.Fatal(err)
	}
	var revision int64
	if err := accounts.pool.QueryRow(ctx, `SELECT revision FROM access_state WHERE singleton`).Scan(&revision); err != nil {
		t.Fatal(err)
	}
	var oldPurpose string
	if err := accounts.pool.QueryRow(ctx, `SELECT purpose FROM abe_subject_keys WHERE key_id='old-key'`).Scan(&oldPurpose); err != nil || oldPurpose != "" {
		t.Fatalf("migration did not preserve the existing issuance: purpose %q, error %v", oldPurpose, err)
	}

	record := func(purpose string, expectedRevision int64) error {
		key := IssuedVaultKey{Purpose: purpose, KeyID: "test-key-" + purpose, ParamsID: "test-params",
			Revision: expectedRevision, Attributes: []string{"actor:maintenance"}, KeyBytes: 256,
			VectorHash: "test", ExtractMS: 1}
		return accounts.RecordVaultAudit(ctx, VaultAudit{
			RequestID: "test-purpose-request", Username: "test-purpose-auditor", Actor: "maintenance",
			Revision: expectedRevision, Decision: "ALLOW",
			Ref:    VaultRef{Kind: "knowledge_" + purpose, ID: "chapter-" + purpose, Policy: "actor:maintenance"},
			Timing: VaultTiming{KeyID: key.KeyID, Issued: &key},
		})
	}
	for _, purpose := range []string{"l1", "l2", "l3", "l1"} {
		if err := record(purpose, revision); err != nil {
			t.Fatalf("audit for %s failed: %v", purpose, err)
		}
	}
	var issuances, auditedReads int
	if err := accounts.pool.QueryRow(ctx, `
		SELECT COUNT(DISTINCT k.key_id), COUNT(a.id) FROM abe_subject_keys k JOIN access_audit_logs a USING(key_id)
		WHERE k.username='test-purpose-auditor' AND k.access_revision=$1 AND k.purpose IN ('l1','l2','l3')
			AND a.resource_type='knowledge_' || k.purpose AND a.decision='ALLOW'`, revision).
		Scan(&issuances, &auditedReads); err != nil || issuances != 3 || auditedReads != 4 {
		t.Fatalf("expected three purpose-specific issuances and four audited reads, got %d and %d: %v", issuances, auditedReads, err)
	}
	if err := record("l2", revision-1); !errors.Is(err, ErrVaultRevision) {
		t.Fatalf("stale permission revision was not rejected: %v", err)
	}
}

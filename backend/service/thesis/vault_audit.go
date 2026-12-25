package thesis

import (
	"context"

	"github.com/jackc/pgx/v5"
)

const vaultAuditSchema = `
CREATE TABLE IF NOT EXISTS access_audit_logs (
	id BIGSERIAL PRIMARY KEY,
	request_id TEXT NOT NULL,
	task_id TEXT NOT NULL DEFAULT '',
	username TEXT NOT NULL,
	agent_role TEXT NOT NULL CHECK(agent_role IN ('human','data','maintenance')),
	resource_type TEXT NOT NULL,
	resource_id TEXT NOT NULL,
	envelope_id TEXT NOT NULL,
	policy_expr TEXT NOT NULL,
	scheme TEXT NOT NULL DEFAULT 'lattice_rcr_cpabe',
	decision TEXT NOT NULL CHECK(decision IN ('ALLOW','DENY_POLICY','DENY_GCM_AUTH',
		'DENY_CRYPTO_UNAVAILABLE','DENY_STORAGE_UNAVAILABLE')),
	go_handler_ms DOUBLE PRECISION NOT NULL,
	storage_ms DOUBLE PRECISION NOT NULL,
	abe_algo_ms DOUBLE PRECISION NOT NULL,
	abe_rpc_ms DOUBLE PRECISION NOT NULL,
	aes_dec_ms DOUBLE PRECISION NOT NULL,
	created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON access_audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_task ON access_audit_logs(task_id) WHERE task_id <> '';
UPDATE access_state SET schema_version=4 WHERE singleton;
`

func migrateVaultAudit(ctx context.Context, tx pgx.Tx) error {
	_, err := tx.Exec(ctx, vaultAuditSchema)
	return err
}

func migrateVaultAuditResourceID(ctx context.Context, tx pgx.Tx) error {
	_, err := tx.Exec(ctx, `
		SELECT 1 FROM access_state WHERE singleton FOR UPDATE;
		LOCK TABLE access_audit_logs IN ACCESS EXCLUSIVE MODE;
		DO $$ BEGIN
			IF EXISTS (SELECT 1 FROM access_audit_logs WHERE envelope_id IS DISTINCT FROM resource_id) THEN
				RAISE EXCEPTION 'audit envelope IDs differ from resource IDs';
			END IF;
		END $$;
		ALTER TABLE access_audit_logs DROP COLUMN envelope_id;
		UPDATE access_state SET schema_version=12 WHERE singleton`)
	return err
}

type VaultAudit struct {
	RequestID string
	TaskID    string
	Username  string
	Actor     string
	Revision  int64
	Ref       VaultRef
	Decision  string
	Scheme    string
	Sandbox   bool
	HandlerMS float64
	Timing    VaultTiming
}

func (a *Accounts) RecordVaultAudit(ctx context.Context, audit VaultAudit) error {
	if audit.Scheme == "" {
		audit.Scheme = LatticeVaultScheme
	}
	stale := false
	err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		var revision int64
		if err := tx.QueryRow(ctx, `SELECT revision FROM access_state WHERE singleton FOR SHARE`).Scan(&revision); err != nil {
			return err
		}
		if revision != audit.Revision {
			stale = true
			if audit.Decision == "ALLOW" {
				audit.Decision = ErrVaultPolicy.Error()
			}
		}
		if key := audit.Timing.Issued; key != nil {
			if _, err := tx.Exec(ctx, `INSERT INTO abe_subject_keys(key_id,params_id,username,agent_role,access_revision,
				attributes,sk_bytes,o_hash,extract_ms,scheme,is_sandbox,purpose) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
				ON CONFLICT(key_id) DO UPDATE SET purpose=EXCLUDED.purpose
				WHERE abe_subject_keys.purpose='' AND EXCLUDED.purpose<>''`,
				key.KeyID, key.ParamsID, audit.Username, audit.Actor, audit.Revision,
				key.Attributes, key.KeyBytes, key.VectorHash, key.ExtractMS, audit.Scheme, audit.Sandbox, key.Purpose); err != nil {
				return err
			}
		}
		_, err := tx.Exec(ctx, `INSERT INTO access_audit_logs(request_id,task_id,username,agent_role,
			resource_type,resource_id,policy_expr,decision,go_handler_ms,storage_ms,abe_algo_ms,abe_rpc_ms,
			aes_dec_ms,key_issue_ms,key_id,access_revision,scheme,is_sandbox)
			VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)`,
			audit.RequestID, audit.TaskID, audit.Username, audit.Actor, audit.Ref.Kind, audit.Ref.ID, audit.Ref.Policy,
			audit.Decision, audit.HandlerMS, audit.Timing.Storage, audit.Timing.ABEAlgo, audit.Timing.ABERPC,
			audit.Timing.AES, audit.Timing.KeyIssue, audit.Timing.KeyID, audit.Revision, audit.Scheme, audit.Sandbox)
		return err
	})
	if err == nil && stale {
		return ErrVaultRevision
	}
	return err
}

const vaultKeyAuditSchema = `
ALTER TABLE access_audit_logs
	ADD COLUMN IF NOT EXISTS key_issue_ms DOUBLE PRECISION NOT NULL DEFAULT 0,
	ADD COLUMN IF NOT EXISTS key_id TEXT NOT NULL DEFAULT '',
	ADD COLUMN IF NOT EXISTS access_revision BIGINT;
CREATE TABLE IF NOT EXISTS abe_subject_keys (
	key_id TEXT PRIMARY KEY,
	params_id TEXT NOT NULL,
	username TEXT NOT NULL,
	agent_role TEXT NOT NULL CHECK(agent_role IN ('human','data','maintenance')),
	access_revision BIGINT NOT NULL CHECK(access_revision >= 1),
	attributes TEXT[] NOT NULL,
	sk_bytes BIGINT NOT NULL CHECK(sk_bytes > 0),
	o_hash TEXT NOT NULL,
	extract_ms DOUBLE PRECISION NOT NULL CHECK(extract_ms >= 0),
	issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
	UNIQUE (params_id, username, agent_role, access_revision)
);
UPDATE access_state SET schema_version=5 WHERE singleton;
`

func migrateVaultKeys(ctx context.Context, tx pgx.Tx) error {
	_, err := tx.Exec(ctx, vaultKeyAuditSchema)
	return err
}

const vaultEvaluationSchema = `
ALTER TABLE access_audit_logs
	ADD COLUMN is_sandbox BOOLEAN NOT NULL DEFAULT FALSE,
	ADD CONSTRAINT access_audit_logs_scheme_check CHECK(scheme IN ('lattice_rcr_cpabe','pairing_bsw07')),
	DROP CONSTRAINT access_audit_logs_decision_check,
	ADD CONSTRAINT access_audit_logs_decision_check CHECK(decision IN ('ALLOW','DENY_POLICY','DENY_GCM_AUTH',
		'DENY_CRYPTO_UNAVAILABLE','DENY_STORAGE_UNAVAILABLE') OR (is_sandbox AND decision='DENY_COLLUSION'));
ALTER TABLE abe_subject_keys
	ADD COLUMN is_sandbox BOOLEAN NOT NULL DEFAULT FALSE,
	ADD COLUMN scheme TEXT NOT NULL DEFAULT 'lattice_rcr_cpabe'
		CHECK(scheme IN ('lattice_rcr_cpabe','pairing_bsw07')),
	DROP CONSTRAINT abe_subject_keys_params_id_username_agent_role_access_revis_key,
	ADD CONSTRAINT abe_subject_keys_scope_unique
		UNIQUE(scheme,is_sandbox,params_id,username,agent_role,access_revision);
CREATE INDEX idx_audit_scope_created ON access_audit_logs(is_sandbox,created_at DESC,id DESC);
UPDATE access_state SET schema_version=6 WHERE singleton;
`

func migrateVaultEvaluation(ctx context.Context, tx pgx.Tx) error {
	_, err := tx.Exec(ctx, vaultEvaluationSchema)
	return err
}

func migrateVaultKeyPurpose(ctx context.Context, tx pgx.Tx) error {
	// Existing rows have no stored purpose. Keep their credential IDs and
	// audit references, and fill the purpose on a subsequent verified receipt.
	_, err := tx.Exec(ctx, `
		ALTER TABLE abe_subject_keys
			ADD COLUMN IF NOT EXISTS purpose TEXT NOT NULL DEFAULT '',
			DROP CONSTRAINT IF EXISTS abe_subject_keys_scope_unique;
		CREATE UNIQUE INDEX IF NOT EXISTS abe_subject_keys_purpose_scope_unique
			ON abe_subject_keys(scheme,is_sandbox,params_id,username,agent_role,access_revision,purpose);
		UPDATE access_state SET schema_version=15 WHERE singleton`)
	return err
}

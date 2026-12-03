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

type VaultAudit struct {
	RequestID string
	TaskID    string
	Username  string
	Actor     string
	Revision  int64
	Ref       VaultRef
	Decision  string
	HandlerMS float64
	Timing    VaultTiming
}

func (a *Accounts) RecordVaultAudit(ctx context.Context, audit VaultAudit) error {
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
				attributes,sk_bytes,o_hash,extract_ms) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)
				ON CONFLICT(key_id) DO NOTHING`, key.KeyID, key.ParamsID, audit.Username, audit.Actor, audit.Revision,
				key.Attributes, key.KeyBytes, key.VectorHash, key.ExtractMS); err != nil {
				return err
			}
		}
		_, err := tx.Exec(ctx, `INSERT INTO access_audit_logs(request_id,task_id,username,agent_role,
			resource_type,resource_id,envelope_id,policy_expr,decision,go_handler_ms,storage_ms,abe_algo_ms,abe_rpc_ms,
			aes_dec_ms,key_issue_ms,key_id,access_revision)
			VALUES($1,$2,$3,$4,$5,$6,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
			audit.RequestID, audit.TaskID, audit.Username, audit.Actor, audit.Ref.Kind, audit.Ref.ID, audit.Ref.Policy,
			audit.Decision, audit.HandlerMS, audit.Timing.Storage, audit.Timing.ABEAlgo, audit.Timing.ABERPC,
			audit.Timing.AES, audit.Timing.KeyIssue, audit.Timing.KeyID, audit.Revision)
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

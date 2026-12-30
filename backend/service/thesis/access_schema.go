package thesis

import (
	"context"

	"github.com/jackc/pgx/v5"
)

const accessSchema = `
CREATE TABLE IF NOT EXISTS users (
	username TEXT PRIMARY KEY,
	password_hash BYTEA NOT NULL,
	name TEXT NOT NULL,
	created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE users ADD COLUMN IF NOT EXISTS enabled BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE users ADD COLUMN IF NOT EXISTS credential_version BIGINT NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS legacy_agent_scope TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS mobile TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS mobile_verified_at TIMESTAMPTZ;
CREATE UNIQUE INDEX IF NOT EXISTS users_verified_mobile_unique ON users (mobile) WHERE mobile_verified_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS users_mobile_idx ON users (mobile) WHERE mobile IS NOT NULL;
CREATE TABLE IF NOT EXISTS asset_groups (
	id TEXT PRIMARY KEY, name TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS asset_group_members (
	device_code TEXT PRIMARY KEY, group_id TEXT NOT NULL REFERENCES asset_groups(id)
);
CREATE TABLE IF NOT EXISTS access_roles (
	id TEXT PRIMARY KEY, name TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS access_permissions (
	id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL,
	scope TEXT NOT NULL CHECK(scope IN ('device','platform')), display_order SMALLINT NOT NULL UNIQUE
);
CREATE TABLE IF NOT EXISTS access_role_permissions (
	role_id TEXT NOT NULL REFERENCES access_roles(id) ON DELETE CASCADE,
	permission_id TEXT NOT NULL REFERENCES access_permissions(id),
	PRIMARY KEY(role_id, permission_id)
);
CREATE TABLE IF NOT EXISTS access_grants (
	username TEXT NOT NULL REFERENCES users(username),
	role_id TEXT NOT NULL REFERENCES access_roles(id),
	group_id TEXT REFERENCES asset_groups(id),
	device_code TEXT REFERENCES asset_group_members(device_code),
	CHECK (num_nonnulls(group_id, device_code) <= 1),
	CHECK ((role_id = 'administrator') = (num_nonnulls(group_id, device_code) = 0))
);
CREATE UNIQUE INDEX IF NOT EXISTS access_grants_unique
	ON access_grants (username, role_id, COALESCE(group_id, ''), COALESCE(device_code, ''));
CREATE INDEX IF NOT EXISTS access_grants_role_idx ON access_grants(role_id);
CREATE TABLE IF NOT EXISTS access_state (
	singleton BOOLEAN PRIMARY KEY DEFAULT true CHECK(singleton), revision BIGINT NOT NULL
);
ALTER TABLE access_state ADD COLUMN IF NOT EXISTS schema_version INTEGER NOT NULL DEFAULT 0;
INSERT INTO access_state(singleton,revision) VALUES (true, 1) ON CONFLICT DO NOTHING;
`

var defaultDevicePermissions = []string{ReadAssets, ReadTelemetry, ReadAlarms, UseAnalysis, ReadKnowledge}

// InitializeAccess installs or migrates the access schema in a single transaction.
func (a *Accounts) InitializeAccess(ctx context.Context, devices []Device) error {
	return a.changeAccess(ctx, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(926008092)`); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, accessSchema); err != nil {
			return err
		}
		for _, device := range devices {
			if _, err := tx.Exec(ctx, `INSERT INTO asset_groups(id,name)
				SELECT seed.id,seed.name FROM (VALUES ('hsm1-production','生产运行'), ('hsm1-flue','烟气治理'),
					('hsm1-utilities','公辅保障')) seed(id,name)
				WHERE seed.id=$2 AND NOT EXISTS (SELECT 1 FROM asset_group_members WHERE device_code=$1)
				ON CONFLICT DO NOTHING`, device.Code, DefaultGroup(device.Code)); err != nil {
				return err
			}
			if _, err := tx.Exec(ctx, `INSERT INTO asset_group_members(device_code,group_id) VALUES ($1,$2)
				ON CONFLICT DO NOTHING`, device.Code, DefaultGroup(device.Code)); err != nil {
				return err
			}
		}
		var version int
		if err := tx.QueryRow(ctx, `SELECT schema_version FROM access_state WHERE singleton`).Scan(&version); err != nil {
			return err
		}
		if version == 0 {
			if err := migrateAccess(ctx, tx, devices); err != nil {
				return err
			}
		}
		if version < 2 {
			_, err := tx.Exec(ctx, `ALTER TABLE access_grants ADD COLUMN id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY;
				CREATE INDEX IF NOT EXISTS access_grants_group_idx ON access_grants(group_id);
				CREATE INDEX IF NOT EXISTS asset_group_members_group_idx ON asset_group_members(group_id);
				UPDATE access_state SET schema_version=2 WHERE singleton`)
			if err != nil {
				return err
			}
		}
		if version < 3 {
			if err := migrateAgentActions(ctx, tx); err != nil {
				return err
			}
		}
		if version < 4 {
			if err := migrateVaultAudit(ctx, tx); err != nil {
				return err
			}
		}
		if version < 5 {
			if err := migrateVaultKeys(ctx, tx); err != nil {
				return err
			}
		}
		if version < 6 {
			if err := migrateVaultEvaluation(ctx, tx); err != nil {
				return err
			}
		}
		if version < 7 {
			_, err := tx.Exec(ctx, `
				CREATE INDEX IF NOT EXISTS workorders_alert_updated_idx ON maintenance_workorders(alert_id,updated_at DESC);
				UPDATE access_state SET schema_version=7 WHERE singleton`)
			if err != nil {
				return err
			}
		}
		if version < 8 {
			if err := migrateGranularAccess(ctx, tx); err != nil {
				return err
			}
		}
		if version < 9 {
			if err := migrateAlertEmail(ctx, tx); err != nil {
				return err
			}
		}
		if version < 10 {
			if err := migrateHTMLMail(ctx, tx); err != nil {
				return err
			}
		}
		if version < 11 {
			_, err := tx.Exec(ctx, `
				ALTER TABLE users DROP COLUMN IF EXISTS must_change_password;
				UPDATE access_state SET schema_version=11 WHERE singleton`)
			if err != nil {
				return err
			}
		}
		if version < 12 {
			if err := migrateVaultAuditResourceID(ctx, tx); err != nil {
				return err
			}
		}
		if version < 13 {
			if err := migrateOperationsLifecycle(ctx, tx); err != nil {
				return err
			}
		}
		if version < 14 {
			if err := migrateBasicUser(ctx, tx); err != nil {
				return err
			}
		}
		if version < 15 {
			if err := migrateVaultKeyPurpose(ctx, tx); err != nil {
				return err
			}
		}
		if version < 16 {
			_, err := tx.Exec(ctx, `ALTER TABLE agent_action_proposals ADD COLUMN IF NOT EXISTS operation_id text;
        CREATE UNIQUE INDEX IF NOT EXISTS agent_action_operation ON agent_action_proposals(owner,task_id,operation_id);
        UPDATE access_state SET schema_version=16 WHERE singleton`)
			return err
		}
		return nil
	})
}

func migrateAccess(ctx context.Context, tx pgx.Tx, devices []Device) error {
	if _, err := tx.Exec(ctx, `INSERT INTO access_permissions(id,name,description,scope,display_order) VALUES
		('assets.read','设备档案与工况','查看工作台、大屏产线、设备档案和末次工况。','device',1),
		('telemetry.read','历史采样与回放','查询指标时序、回放、分布和相关性。','device',2),
		('alarms.read','告警记录','查看告警列表、详情和大屏告警。','device',3),
		('analysis.use','AI 数据分析','使用 AI 工作台，并在已有数据权限内调用工具。','device',4),
		('knowledge.read','运维手册检索','允许 AI 检索共用运维指引和调用运维分析。','device',5),
		('access.manage','系统管理','管理设备分组、账号、密码重置与角色授权。','platform',6)`); err != nil {
		return err
	}
	var oldPermissions bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM pg_attribute
		WHERE attrelid='access_roles'::regclass AND attname='permissions' AND NOT attisdropped)`).Scan(&oldPermissions); err != nil {
		return err
	}
	if oldPermissions {
		if _, err := tx.Exec(ctx, `INSERT INTO access_role_permissions(role_id,permission_id)
			SELECT id,unnest(permissions) FROM access_roles;
			INSERT INTO access_role_permissions(role_id,permission_id)
				SELECT role_id,'knowledge.read' FROM access_role_permissions WHERE permission_id='analysis.use'
				ON CONFLICT DO NOTHING;
			ALTER TABLE access_roles DROP COLUMN permissions`); err != nil {
			return err
		}
	}
	if _, err := tx.Exec(ctx, `WITH inserted AS (
		INSERT INTO access_roles(id,name) VALUES ('administrator','系统管理员'),('operator','运维员'),('viewer','巡检员')
		ON CONFLICT DO NOTHING RETURNING id
	)
	INSERT INTO access_role_permissions(role_id,permission_id)
	SELECT id,unnest(CASE WHEN id='administrator' THEN ARRAY['access.manage'] ELSE $1::text[] END) FROM inserted`, defaultDevicePermissions); err != nil {
		return err
	}

	var oldRole bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM pg_attribute
		WHERE attrelid='users'::regclass AND attname='role' AND NOT attisdropped)`).Scan(&oldRole); err != nil {
		return err
	}
	if oldRole {
		if err := migrateLegacyAccounts(ctx, tx, devices); err != nil {
			return err
		}
	}
	_, err := tx.Exec(ctx, `UPDATE access_state SET schema_version=1 WHERE singleton`)
	return err
}

func migrateLegacyAccounts(ctx context.Context, tx pgx.Tx, devices []Device) error {
	if _, err := tx.Exec(ctx, `ALTER TABLE users ADD COLUMN IF NOT EXISTS access_initialized BOOLEAN NOT NULL DEFAULT false;
		INSERT INTO access_grants(username,role_id) SELECT username,'administrator' FROM users
			WHERE username='admin' AND NOT access_initialized ON CONFLICT DO NOTHING;
		INSERT INTO access_grants(username,role_id,group_id)
			SELECT username,'operator',g.id FROM users CROSS JOIN asset_groups g
			WHERE users.role='operator' AND NOT access_initialized
				AND g.id IN ('hsm1-production','hsm1-flue','hsm1-utilities') ON CONFLICT DO NOTHING;
		INSERT INTO access_grants(username,role_id,device_code) SELECT username,'viewer','RHF-02' FROM users
			WHERE users.role='viewer' AND NOT access_initialized ON CONFLICT DO NOTHING`); err != nil {
		return err
	}
	// Empty-tagged historical conversations can only be opened with their original equipment scope.
	full := Access{Permissions: defaultDevicePermissions, Devices: make(map[string]DeviceAccess, len(devices))}
	restricted := Access{Permissions: defaultDevicePermissions, Devices: make(map[string]DeviceAccess, 1)}
	for _, device := range devices {
		current := DeviceAccess{Permissions: defaultDevicePermissions}
		full.Devices[device.Code] = current
		if device.Code == ReheatFurnace2Code {
			restricted.Devices[device.Code] = current
		}
	}
	if _, err := tx.Exec(ctx, `UPDATE users SET legacy_agent_scope=CASE role WHEN 'operator' THEN $1::text ELSE $2::text END`,
		full.LegacyAgentScope(), restricted.LegacyAgentScope()); err != nil {
		return err
	}
	_, err := tx.Exec(ctx, `ALTER TABLE users DROP COLUMN role, DROP COLUMN access_initialized`)
	return err
}

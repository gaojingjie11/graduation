package thesis

import (
	"context"

	"github.com/jackc/pgx/v5"
)

func migrateOperationsLifecycle(ctx context.Context, tx pgx.Tx) error {
	_, err := tx.Exec(ctx, `
		ALTER TABLE maintenance_workorders ADD COLUMN IF NOT EXISTS completion_note TEXT NOT NULL DEFAULT '';
		INSERT INTO access_permissions(id,name,description,scope,display_order) VALUES
			('alarms.manage','关闭告警','在设备恢复后，填写原因并关闭授权设备的告警。','device',29)
			ON CONFLICT (id) DO NOTHING;
		INSERT INTO access_role_permissions(role_id,permission_id)
			SELECT role_id,'alarms.manage' FROM access_role_permissions
			WHERE permission_id='alarms.read' AND role_id='chief_engineer'
			ON CONFLICT DO NOTHING;
		UPDATE access_state SET schema_version=13 WHERE singleton`)
	return err
}

const actionSchema = `
CREATE SEQUENCE IF NOT EXISTS maintenance_workorder_number;
CREATE TABLE IF NOT EXISTS maintenance_workorders (
	id TEXT PRIMARY KEY, device_code TEXT NOT NULL REFERENCES asset_group_members(device_code),
	alert_id TEXT, title TEXT NOT NULL, priority TEXT NOT NULL CHECK(priority IN ('low','medium','high','urgent')),
	status TEXT NOT NULL CHECK(status IN ('open','in_progress','resolved','closed')),
	assignee_group TEXT REFERENCES asset_groups(id), summary TEXT NOT NULL,
	checklist JSONB NOT NULL DEFAULT '[]' CHECK(jsonb_typeof(checklist)='array'),
	created_by TEXT NOT NULL REFERENCES users(username), created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
	updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), UNIQUE(id,device_code)
);
CREATE TABLE IF NOT EXISTS alert_dispositions (
	alert_id TEXT PRIMARY KEY, device_code TEXT NOT NULL REFERENCES asset_group_members(device_code),
	status TEXT NOT NULL CHECK(status IN ('unacknowledged','investigating','resolved')), note TEXT NOT NULL,
	workorder_id TEXT, updated_by TEXT NOT NULL REFERENCES users(username), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
	FOREIGN KEY(workorder_id,device_code) REFERENCES maintenance_workorders(id,device_code)
);
CREATE TABLE IF NOT EXISTS shift_notices (
	id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, group_id TEXT REFERENCES asset_groups(id),
	title TEXT NOT NULL, content TEXT NOT NULL, severity TEXT NOT NULL CHECK(severity IN ('info','warning','important')),
	author TEXT NOT NULL REFERENCES users(username), created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS access_requests (
	id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, requester TEXT NOT NULL REFERENCES users(username),
	requested_role_id TEXT NOT NULL REFERENCES access_roles(id) CHECK(requested_role_id<>'administrator'),
	group_id TEXT REFERENCES asset_groups(id), device_code TEXT REFERENCES asset_group_members(device_code),
	reason TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
	reviewed_by TEXT REFERENCES users(username), reviewed_at TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
	CHECK(num_nonnulls(group_id,device_code)=1),
	CHECK((status='pending' AND reviewed_by IS NULL AND reviewed_at IS NULL) OR
	      (status<>'pending' AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS access_requests_pending_scope_idx ON access_requests
	(requester,requested_role_id,COALESCE(group_id,''),COALESCE(device_code,'')) WHERE status='pending';
CREATE TABLE IF NOT EXISTS agent_action_proposals (
	id UUID PRIMARY KEY, conversation_id UUID NOT NULL, task_id UUID NOT NULL,
	owner TEXT NOT NULL REFERENCES users(username), action_type TEXT NOT NULL CHECK(action_type IN
		('create_workorder','update_workorder','acknowledge_alert','publish_notice','request_access','approve_access_request')),
	device_code TEXT REFERENCES asset_group_members(device_code), title TEXT NOT NULL, summary TEXT NOT NULL,
	payload JSONB NOT NULL CHECK(jsonb_typeof(payload)='object'),
	status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
	result_json JSONB, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), decided_at TIMESTAMPTZ,
	CHECK((status='pending' AND decided_at IS NULL AND result_json IS NULL) OR
	      (status='approved' AND decided_at IS NOT NULL AND result_json IS NOT NULL) OR
	      (status='rejected' AND decided_at IS NOT NULL AND result_json IS NULL))
);
CREATE INDEX IF NOT EXISTS workorders_device_updated_idx ON maintenance_workorders(device_code,updated_at DESC);
CREATE INDEX IF NOT EXISTS notices_group_created_idx ON shift_notices(group_id,created_at DESC);
CREATE INDEX IF NOT EXISTS access_requests_actor_idx ON access_requests(requester,created_at DESC);
CREATE INDEX IF NOT EXISTS proposals_owner_task_idx ON agent_action_proposals(owner,task_id,created_at);
`

func migrateAgentActions(ctx context.Context, tx pgx.Tx) error {
	if _, err := tx.Exec(ctx, actionSchema); err != nil {
		return err
	}
	_, err := tx.Exec(ctx, `
		UPDATE access_permissions SET name='巡检规程 (L1)',description='检索目标设备日常点检与操作规程。' WHERE id='knowledge.read';
		INSERT INTO access_permissions(id,name,description,scope,display_order) VALUES
			('knowledge.l2','联锁机理 (L2)','检索目标设备热工耦合、传动与联锁排查规程。','device',7),
			('knowledge.l3','核心工艺 (L3)','检索目标设备受限工艺与事故复盘材料。','device',8),
			('workorder.manage','检修派单与通报','为设备发起和流转工单，发布所在组的班次通报。','device',9);
		INSERT INTO access_role_permissions(role_id,permission_id)
			SELECT 'operator',p.id FROM access_permissions p WHERE p.id IN ('knowledge.l2','workorder.manage')
			  AND EXISTS (SELECT 1 FROM access_role_permissions WHERE role_id='operator' AND permission_id='knowledge.read')
			ON CONFLICT DO NOTHING;
		INSERT INTO access_roles(id,name) VALUES('chief_engineer','工艺总工');
		INSERT INTO access_role_permissions(role_id,permission_id)
			SELECT 'chief_engineer',id FROM access_permissions WHERE scope='device';
		INSERT INTO access_grants(username,role_id,group_id)
			SELECT u.username,'chief_engineer',g.id FROM users u CROSS JOIN asset_groups g WHERE u.username='admin'
			ON CONFLICT DO NOTHING;
		INSERT INTO shift_notices(group_id,title,content,severity,author)
			SELECT NULL,notice.title,notice.content,notice.severity,u.username FROM users u CROSS JOIN (VALUES
			 ('热轧一线交接班记录','按设备档案和告警时间顺序核对各工段，交接时标注未查明的异常。','info'),
			 ('设备异常复核交接','交班前检查待处理告警和在途检修工单，复核结果记录到对应设备。','warning')
			) notice(title,content,severity) WHERE u.username='admin';
		UPDATE access_state SET schema_version=3 WHERE singleton`)
	return err
}

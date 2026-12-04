package thesis

import (
	"context"
	"encoding/json"
	"slices"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
)

type AlertDisposition struct {
	AlertID     string
	Status      string
	Note        string
	WorkorderID string
}

// AgentTaskActive binds worker credentials to a running task and its exact conversation scope.
func (a *Accounts) AgentTaskActive(ctx context.Context, id, owner, scope string) (bool, error) {
	var active bool
	err := a.pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM agent_tasks t
		JOIN agent_conversations c ON c.id=t.conversation_id AND c.owner=t.owner
		WHERE t.id=$1 AND t.owner=$2 AND t.status='running' AND c.access_tag=$3 AND c.deleted_at IS NULL)`, id, owner, scope).Scan(&active)
	return active, err
}

func (a *Accounts) Dispositions(ctx context.Context, ids []string) (map[string]AlertDisposition, error) {
	result := make(map[string]AlertDisposition)
	if len(ids) == 0 {
		return result, nil
	}
	rows, err := a.pool.Query(ctx, `SELECT alert_id,status,note,COALESCE(workorder_id,'')
		FROM alert_dispositions WHERE alert_id=ANY($1::text[])`, ids)
	if err != nil {
		return nil, err
	}
	items, err := pgx.CollectRows(rows, pgx.RowToStructByPos[AlertDisposition])
	if err != nil {
		return nil, err
	}
	for _, item := range items {
		result[item.AlertID] = item
	}
	return result, nil
}

func (a *Accounts) ActionRecords(ctx context.Context, user string, access Access, kind string, agent bool) ([]json.RawMessage, error) {
	devices := make([]string, 0)
	groups := make([]string, 0)
	for code, d := range access.Devices {
		if access.Allows(code, ReadAssets) && (!agent || access.Allows(code, UseAnalysis)) {
			devices = append(devices, code)
			if !slices.Contains(groups, d.Group.ID) {
				groups = append(groups, d.Group.ID)
			}
		}
	}
	var rows pgx.Rows
	var err error
	switch kind {
	case "workorders":
		rows, err = a.pool.Query(ctx, `SELECT jsonb_build_object('id',w.id,'deviceCode',w.device_code,'status',w.status,'priority',w.priority,
			'alertId',w.alert_id,'groupId',w.assignee_group,'groupName',g.name,'createdBy',w.created_by,'createdAt',w.created_at,'updatedAt',w.updated_at,
			'title',w.title,'summary',w.summary,'checklist',w.checklist)
			FROM maintenance_workorders w LEFT JOIN asset_groups g ON g.id=w.assignee_group
			WHERE w.device_code=ANY($1::text[]) ORDER BY w.updated_at DESC,w.id DESC LIMIT 60`, devices)
	case "notices":
		rows, err = a.pool.Query(ctx, `SELECT jsonb_build_object('id',n.id::text,'groupId',n.group_id,'groupName',g.name,
			'severity',n.severity,'createdAt',n.created_at,'title',n.title,'content',n.content,'author',n.author)
			FROM shift_notices n LEFT JOIN asset_groups g ON g.id=n.group_id
			WHERE n.group_id=ANY($1::text[]) OR (n.group_id IS NULL AND (cardinality($1::text[])>0 OR $2))
			ORDER BY n.created_at DESC,n.id DESC LIMIT 40`, groups, canManage(access))
	case "access_requests":
		rows, err = a.pool.Query(ctx, `SELECT jsonb_build_object('id',r.id::text,'requester',r.requester,'roleId',r.requested_role_id,'roleName',p.name,
			'groupId',r.group_id,'groupName',g.name,'deviceCode',r.device_code,'status',r.status,'reviewedBy',r.reviewed_by,'reviewedAt',r.reviewed_at,
			'createdAt',r.created_at,'reason',r.reason)
			FROM access_requests r JOIN access_roles p ON p.id=r.requested_role_id LEFT JOIN asset_groups g ON g.id=r.group_id
			WHERE r.requester=$1 OR $2 ORDER BY (r.status='pending') DESC,r.created_at DESC,r.id DESC LIMIT 60`, user, canManage(access))
	default:
		return nil, ErrInvalidAccess
	}
	if err != nil {
		return nil, err
	}
	items, err := pgx.CollectRows(rows, pgx.RowTo[json.RawMessage])
	if err != nil {
		return nil, err
	}
	if items == nil {
		items = []json.RawMessage{}
	}
	if agent {
		for i, item := range items {
			items[i], err = boundAgentRecord(item)
			if err != nil {
				return nil, err
			}
		}
	}
	return items, nil
}

func boundAgentRecord(record json.RawMessage) (json.RawMessage, error) {
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(record, &fields); err != nil {
		return nil, err
	}
	for name, maxChars := range map[string]int{"title": 200, "author": 120, "summary": 1200, "content": 1200, "reason": 1200} {
		var value string
		if raw := fields[name]; len(raw) != 0 && json.Unmarshal(raw, &value) == nil && utf8.RuneCountInString(value) > maxChars {
			fields[name], _ = json.Marshal(string([]rune(value)[:maxChars]))
		}
	}
	var steps []string
	if raw := fields["checklist"]; len(raw) > 0 && json.Unmarshal(raw, &steps) == nil && steps != nil {
		steps = steps[:min(len(steps), 12)]
		for i, step := range steps {
			if utf8.RuneCountInString(step) > 120 {
				steps[i] = string([]rune(step)[:120])
			}
		}
		fields["checklist"], _ = json.Marshal(steps)
	}
	return json.Marshal(fields)
}

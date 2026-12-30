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

// During a rolling schema upgrade only legacy tasks may lack a lease.
const activeLeaseSQL = `COALESCE((to_jsonb(t)->>'lease_epoch')::bigint,0)=$4::bigint AND
 ($4::bigint=0 OR (to_jsonb(t)->>'lease_until')::timestamptz>clock_timestamp())`

// AgentTaskActive binds worker credentials to a running task and its exact conversation scope.
func (a *Accounts) AgentTaskActive(ctx context.Context, id, owner, scope string, epoch int64) (bool, error) {
	var active bool
	err := a.pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM agent_tasks t
		JOIN agent_conversations c ON c.id=t.conversation_id AND c.owner=t.owner
		WHERE t.id=$1 AND t.owner=$2 AND t.status='running' AND c.access_tag=$3 AND c.deleted_at IS NULL AND `+activeLeaseSQL+`)`, id, owner, scope, epoch).Scan(&active)
	return active, err
}

func (a *Accounts) Dispositions(ctx context.Context, ids []string) (map[string]AlertDisposition, error) {
	result := make(map[string]AlertDisposition)
	if len(ids) == 0 {
		return result, nil
	}
	rows, err := a.pool.Query(ctx, `
		SELECT requested.id,
		       CASE WHEN d.status='resolved' THEN 'resolved' ELSE 'unacknowledged' END,
		       COALESCE(d.note,''), COALESCE(work.id,d.workorder_id,'')
		FROM unnest($1::text[]) AS requested(id)
		LEFT JOIN alert_dispositions d ON d.alert_id=requested.id
		LEFT JOIN LATERAL (
			SELECT w.id FROM maintenance_workorders w
			WHERE w.alert_id=requested.id OR w.id=d.workorder_id
			ORDER BY (w.status IN ('open','in_progress')) DESC,w.updated_at DESC,w.id DESC LIMIT 1
		) work ON TRUE
		WHERE d.alert_id IS NOT NULL OR work.id IS NOT NULL`, ids)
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

// ActionRecordFilter scopes workorder reads to a device or to an alert on that device.
type ActionRecordFilter struct {
	DeviceCode string
	AlertID    string
}

func (a Access) allowsWorkorderRead(code string) bool {
	return a.AllowsCapability(code, ReadWorkorders, ReadAssets) || a.Allows(code, ManageWorkorders)
}

// AllowsAgentAlertWorkorders requires both alert and workorder access on the analysis device.
func (a Access) AllowsAgentAlertWorkorders(code string) bool {
	return a.Allows(code, UseAnalysis) && a.Allows(code, ReadAlarms) && a.allowsWorkorderRead(code)
}

// ActionRecords returns authorized, current business records.
func (a *Accounts) ActionRecords(ctx context.Context, user string, access Access, kind string, filter ActionRecordFilter, agent bool) ([]json.RawMessage, error) {
	if kind != "workorders" && filter != (ActionRecordFilter{}) {
		return nil, ErrInvalidAccess
	}
	if filter.AlertID != "" && (filter.DeviceCode == "" || !bounded(filter.AlertID, 80)) {
		return nil, ErrInvalidAccess
	}
	devices := make([]string, 0)
	groups := make([]string, 0)
	for code, d := range access.Devices {
		if agent && !access.Allows(code, UseAnalysis) {
			continue
		}
		if access.allowsWorkorderRead(code) {
			devices = append(devices, code)
		}
		if (access.AllowsCapability(code, ReadNotices, ReadAssets) || access.Allows(code, PublishNotices)) &&
			!slices.Contains(groups, d.Group.ID) {
			groups = append(groups, d.Group.ID)
		}
	}
	var rows pgx.Rows
	var err error
	switch kind {
	case "workorders":
		if filter.DeviceCode != "" {
			if !slices.Contains(devices, filter.DeviceCode) {
				return nil, ErrActionDenied
			}
			devices = []string{filter.DeviceCode}
		}
		where, args := "w.device_code=ANY($1::text[])", []any{devices}
		if filter.AlertID != "" {
			if !access.AllowsAgentAlertWorkorders(filter.DeviceCode) {
				return nil, ErrActionDenied
			}
			// Older alert dispositions can refer to a workorder whose alert_id is empty.
			where += ` AND (w.alert_id=$2 OR w.id=(
				SELECT d.workorder_id FROM alert_dispositions d WHERE d.alert_id=$2 AND d.device_code=$3
			))`
			args = append(args, filter.AlertID, filter.DeviceCode)
		}
		rows, err = a.pool.Query(ctx, `SELECT jsonb_build_object('id',w.id,'deviceCode',w.device_code,'status',CASE WHEN w.status='resolved' THEN 'closed' ELSE w.status END,'priority',w.priority,
			'alertId',w.alert_id,'groupId',w.assignee_group,'groupName',g.name,'createdBy',w.created_by,'createdAt',w.created_at,'updatedAt',w.updated_at,
			'title',w.title,'summary',w.summary,'checklist',w.checklist,'completionNote',NULLIF(w.completion_note,''))
			FROM maintenance_workorders w LEFT JOIN asset_groups g ON g.id=w.assignee_group
			WHERE `+where+` ORDER BY w.updated_at DESC,w.id DESC LIMIT 60`, args...)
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
	for name, maxChars := range map[string]int{"title": 200, "author": 120, "summary": 1200, "content": 1200, "reason": 1200, "completionNote": 800} {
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

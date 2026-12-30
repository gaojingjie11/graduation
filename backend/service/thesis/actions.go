package thesis

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

var (
	ErrActionDenied   = errors.New("action is not authorized")
	ErrActionConflict = errors.New("action conflicts with current state")
	operationPattern  = regexp.MustCompile(`^[A-Za-z0-9_-]{1,100}$`)
	actionUUID        = regexp.MustCompile(`^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$`)
	requestIDPattern  = regexp.MustCompile(`^[1-9][0-9]{0,17}$`)
)

type ActionPayload struct {
	DeviceCode  string   `json:"deviceCode,omitempty"`
	AlertID     string   `json:"alertId,omitempty"`
	Title       string   `json:"title,omitempty"`
	Summary     string   `json:"summary,omitempty"`
	Priority    string   `json:"priority,omitempty"`
	Checklist   []string `json:"checklist,omitempty"`
	WorkorderID string   `json:"workorderId,omitempty"`
	Status      string   `json:"status,omitempty"`
	Note        string   `json:"note,omitempty"`
	GroupID     string   `json:"groupId,omitempty"`
	Content     string   `json:"content,omitempty"`
	Severity    string   `json:"severity,omitempty"`
	RoleID      string   `json:"roleId,omitempty"`
	Reason      string   `json:"reason,omitempty"`
	RequestID   string   `json:"requestId,omitempty"`
	Decision    string   `json:"decision,omitempty"`
}

type Action struct {
	ID         string          `json:"id"`
	Type       string          `json:"actionType"`
	DeviceCode string          `json:"deviceCode,omitempty"`
	Title      string          `json:"title"`
	Summary    string          `json:"summary"`
	Payload    ActionPayload   `json:"payload"`
	Status     string          `json:"status"`
	Result     json.RawMessage `json:"result"`
	CreatedAt  time.Time       `json:"createdAt"`
}

// ActionView adds presentation names to an authorized proposal.
type ActionView struct {
	Action
	RoleName  string `json:"roleName,omitempty"`
	GroupName string `json:"groupName,omitempty"`
}

var actionFields = map[string][]string{
	"create_workorder":       {"deviceCode", "alertId", "title", "summary", "priority", "checklist"},
	"update_workorder":       {"deviceCode", "workorderId", "status", "note"},
	"publish_notice":         {"deviceCode", "groupId", "title", "content", "severity"},
	"request_access":         {"deviceCode", "groupId", "roleId", "reason"},
	"approve_access_request": {"requestId", "decision"},
}

func DecodeAction(kind string, raw json.RawMessage) (ActionPayload, error) {
	var input ActionPayload
	var fields map[string]json.RawMessage
	keys, known := actionFields[kind]
	if !known || json.Unmarshal(raw, &fields) != nil || fields == nil {
		return input, ErrInvalidAccess
	}
	for key, value := range fields {
		if !slices.Contains(keys, key) || string(value) == "null" {
			return input, ErrInvalidAccess
		}
	}
	if err := json.Unmarshal(raw, &input); err != nil {
		return input, ErrInvalidAccess
	}
	if !validAction(kind, input) {
		return input, ErrInvalidAccess
	}
	return input, nil
}

func bounded(text string, max int) bool {
	return strings.TrimSpace(text) != "" && len(text) <= max && !strings.ContainsRune(text, 0)
}

func validAction(kind string, p ActionPayload) bool {
	switch kind {
	case "create_workorder":
		if p.DeviceCode == "" || !bounded(p.Title, 360) || !bounded(p.Summary, 3000) || len(p.Checklist) > 12 ||
			!slices.Contains([]string{"low", "medium", "high", "urgent"}, p.Priority) {
			return false
		}
		for _, item := range p.Checklist {
			if !bounded(item, 450) {
				return false
			}
		}
		return true
	case "update_workorder":
		return p.DeviceCode != "" && bounded(p.WorkorderID, 64) &&
			(p.Status == "in_progress" && p.Note == "" || p.Status == "closed" && bounded(p.Note, 3000))
	case "close_alert":
		return p.DeviceCode != "" && bounded(p.AlertID, 80) && bounded(p.Note, 3000)
	case "publish_notice":
		return bounded(p.Title, 360) && bounded(p.Content, 4500) && slices.Contains([]string{"info", "warning", "important"}, p.Severity)
	case "request_access":
		return (p.GroupID == "") != (p.DeviceCode == "") && identifier.MatchString(p.RoleID) && p.RoleID != adminRole && bounded(p.Reason, 3000)
	case "approve_access_request":
		return requestIDPattern.MatchString(p.RequestID) && slices.Contains([]string{"approved", "rejected"}, p.Decision)
	}
	return false
}

func actionTitle(kind string, p ActionPayload) (string, string) {
	switch kind {
	case "create_workorder":
		return "创建检修工单", p.Title
	case "update_workorder":
		return "流转检修工单", p.WorkorderID
	case "publish_notice":
		return "发布班次通报", p.Title
	case "request_access":
		return "提交协查权限申请", p.RoleID
	default:
		return "审批协查权限申请", p.RequestID
	}
}

func canManage(access Access) bool { return slices.Contains(access.Permissions, ManageAccess) }

func authorizeAction(access Access, kind string, p ActionPayload) error {
	return authorizeActionWithMode(access, kind, p, true)
}

func authorizeActionWithMode(access Access, kind string, p ActionPayload, requireAnalysis bool) error {
	analysisOK := func(code string) bool {
		return !requireAnalysis || access.Allows(code, UseAnalysis)
	}
	switch kind {
	case "request_access":
		if !access.Granular || access.Has(RequestAccess, "") || canManage(access) {
			return nil
		}
	case "approve_access_request":
		if canManage(access) {
			return nil
		}
	case "close_alert":
		if !requireAnalysis && access.Allows(p.DeviceCode, ReadAlarms) && access.Allows(p.DeviceCode, CloseAlarms) {
			return nil
		}
	case "acknowledge_alert":
		return ErrActionDenied
	case "publish_notice":
		if !requireAnalysis && canManage(access) {
			return nil
		}
		if p.GroupID == "" && p.DeviceCode == "" {
			if canManage(access) {
				return nil
			}
			return ErrActionDenied
		}
		for code, d := range access.Devices {
			if (p.DeviceCode == "" || code == p.DeviceCode) && (p.GroupID == "" || d.Group.ID == p.GroupID) &&
				access.AllowsCapability(code, PublishNotices, ManageWorkorders) && analysisOK(code) {
				return nil
			}
		}
	default:
		if access.Allows(p.DeviceCode, ManageWorkorders) && analysisOK(p.DeviceCode) {
			return nil
		}
	}
	return ErrActionDenied
}

const actionColumns = `id::text,action_type,COALESCE(device_code,''),title,summary,payload,status,result_json,created_at`

func (a *Accounts) actionTransaction(ctx context.Context, user User, run func(pgx.Tx, Access) error) error {
	err := pgx.BeginTxFunc(ctx, a.pool, pgx.TxOptions{IsoLevel: pgx.Serializable}, func(tx pgx.Tx) error {
		var version int64
		if err := tx.QueryRow(ctx, `SELECT credential_version FROM users
			WHERE username=$1 AND enabled FOR SHARE`, user.Username).Scan(&version); err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return ErrCredentialChanged
			}
			return err
		}
		if version != user.CredentialVersion {
			return ErrCredentialChanged
		}
		access, err := resolveAccess(ctx, tx, user.Username)
		if err != nil {
			return err
		}
		return run(tx, access)
	})
	var dbErr *pgconn.PgError
	if errors.As(err, &dbErr) {
		switch dbErr.Code {
		case "23503", "23514", "22P02":
			return ErrInvalidAccess
		case "40001", "40P01":
			return errors.Join(ErrActionConflict, dbErr)
		case "23505":
			return ErrActionConflict
		}
	}
	return err
}

// Only retry transactions that PostgreSQL has explicitly rolled back.
func (a *Accounts) proposalTransaction(ctx context.Context, user User, run func(pgx.Tx, Access) error) error {
	for i := 0; ; i++ {
		err := a.actionTransaction(ctx, user, run)
		var db *pgconn.PgError
		if i >= 3 || !errors.As(err, &db) || (db.Code != "40001" && db.Code != "40P01") {
			return err
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(time.Duration(i+1) * 10 * time.Millisecond):
		}
	}
}

func (a *Accounts) CreateProposal(ctx context.Context, user User, scope, taskID, id, kind string, p ActionPayload, operation string, epoch int64) (Action, error) {
	if operation == "" {
		target, _ := json.Marshal([]string{kind, p.DeviceCode, p.GroupID, p.AlertID, p.WorkorderID, p.RoleID, p.RequestID})
		operation = fmt.Sprintf("%x", sha256.Sum256(target))
	}
	if !operationPattern.MatchString(operation) {
		return Action{}, ErrInvalidAccess
	}
	var action Action
	if !validAction(kind, p) || !actionUUID.MatchString(taskID) || !actionUUID.MatchString(id) {
		return action, ErrInvalidAccess
	}
	err := a.proposalTransaction(ctx, user, func(tx pgx.Tx, access Access) error {
		if access.AgentScope() != scope || !slices.Contains(access.Permissions, UseAnalysis) {
			return ErrActionDenied
		}
		if err := authorizeAction(access, kind, p); err != nil {
			return err
		}
		if err := validateActionRecords(ctx, tx, kind, p); err != nil {
			return err
		}
		var conversation string
		if err := tx.QueryRow(ctx, `SELECT t.conversation_id::text FROM agent_tasks t
     JOIN agent_conversations c ON c.id=t.conversation_id AND c.owner=t.owner
     WHERE t.id=$1 AND t.owner=$2 AND c.access_tag=$3 AND t.status='running' AND c.deleted_at IS NULL AND `+activeLeaseSQL+` FOR SHARE OF t,c`, taskID, user.Username, scope, epoch).Scan(&conversation); err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return ErrActionDenied
			}
			return err
		}
		title, summary := actionTitle(kind, p)
		rows, err := tx.Query(ctx, `INSERT INTO agent_action_proposals(id,conversation_id,task_id,owner,action_type,device_code,title,summary,payload,operation_id)
 VALUES($1,$2,$3,$4,$5,NULLIF($6,''),$7,$8,$9,$10)
 ON CONFLICT(owner,task_id,operation_id) DO NOTHING
 RETURNING `+actionColumns, id, conversation, taskID, user.Username, kind, p.DeviceCode, title, summary, p, operation)
		if err != nil {
			return err
		}
		action, err = pgx.CollectExactlyOneRow(rows, pgx.RowToStructByPos[Action])
		if errors.Is(err, pgx.ErrNoRows) {
			original, readErr := tx.Query(ctx, `SELECT `+actionColumns+` FROM agent_action_proposals
 WHERE owner=$1 AND task_id=$2 AND operation_id=$3 AND action_type=$4 AND payload=$5::jsonb`, user.Username, taskID, operation, kind, p)
			if readErr != nil {
				return readErr
			}
			action, err = pgx.CollectExactlyOneRow(original, pgx.RowToStructByPos[Action])
			if errors.Is(err, pgx.ErrNoRows) {
				return ErrActionConflict
			}
			return err
		}
		return err
	})
	return action, err
}

// RequestableGroupRole contains public application labels only.
type RequestableGroupRole struct {
	GroupID   string `json:"groupId"`
	GroupName string `json:"groupName"`
	RoleID    string `json:"roleId"`
	RoleName  string `json:"roleName"`
}

// A scoped request can target a device role, never a platform administration role.
const requestableRolesSQL = `SELECT r.id, r.name FROM access_roles r WHERE r.role_scope='device' AND r.id <> 'administrator'
	AND NOT EXISTS (SELECT 1 FROM access_role_permissions rp JOIN access_permissions p ON p.id=rp.permission_id
	WHERE rp.role_id=r.id AND p.scope='platform')`

func (a *Accounts) RequestableGroups(ctx context.Context) ([]RequestableGroupRole, error) {
	rows, err := a.pool.Query(ctx, `SELECT g.id,g.name,r.id,r.name FROM asset_groups g CROSS JOIN (`+requestableRolesSQL+`) r ORDER BY g.id,r.id`)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[RequestableGroupRole])
}

func validateActionRecords(ctx context.Context, tx pgx.Tx, kind string, p ActionPayload) error {
	var valid bool
	var err error
	switch kind {
	case "request_access":
		err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM (`+requestableRolesSQL+`) r WHERE id=$1)
			AND (CASE WHEN $2='' THEN EXISTS(SELECT 1 FROM asset_group_members WHERE device_code=$3)
			ELSE EXISTS(SELECT 1 FROM asset_groups WHERE id=$2) END)`, p.RoleID, p.GroupID, p.DeviceCode).Scan(&valid)
	case "approve_access_request":
		err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM access_requests WHERE id=$1::bigint)`, p.RequestID).Scan(&valid)
	case "update_workorder":
		err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM maintenance_workorders WHERE id=$1 AND device_code=$2)`, p.WorkorderID, p.DeviceCode).Scan(&valid)
	default:
		return nil
	}
	if err == nil && !valid {
		return ErrAccessNotFound
	}
	return err
}

func (a *Accounts) ReadProposal(ctx context.Context, user string, access Access, id string) (ActionView, error) {
	var result ActionView
	if !actionUUID.MatchString(id) {
		return result, ErrInvalidAccess
	}
	rows, err := a.pool.Query(ctx, `SELECT `+actionColumns+` FROM agent_action_proposals WHERE id=$1 AND owner=$2`, id, user)
	if err != nil {
		return result, err
	}
	item, err := pgx.CollectExactlyOneRow(rows, pgx.RowToStructByPos[Action])
	if errors.Is(err, pgx.ErrNoRows) {
		return result, ErrAccessNotFound
	}
	if err != nil {
		return result, err
	}
	if item.Type == "acknowledge_alert" {
		if !access.Allows(item.DeviceCode, ReadAlarms) || !access.Allows(item.DeviceCode, UseAnalysis) {
			return result, ErrActionDenied
		}
	} else if err := authorizeAction(access, item.Type, item.Payload); err != nil {
		return result, err
	}
	result.Action = item
	if item.Payload.RoleID == "" && item.Payload.GroupID == "" {
		return result, nil
	}
	err = a.pool.QueryRow(ctx, `SELECT COALESCE((SELECT name FROM access_roles WHERE id=$1),''),
		COALESCE((SELECT name FROM asset_groups WHERE id=$2),'')`, item.Payload.RoleID, item.Payload.GroupID).
		Scan(&result.RoleName, &result.GroupName)
	return result, err
}

func (a *Accounts) DecideProposal(ctx context.Context, user User, id string, approve bool) (Action, error) {
	var action Action
	if !actionUUID.MatchString(id) {
		return action, ErrInvalidAccess
	}
	err := a.proposalTransaction(ctx, user, func(tx pgx.Tx, access Access) error {
		rows, err := tx.Query(ctx, `SELECT `+actionColumns+` FROM agent_action_proposals
			WHERE id=$1 AND owner=$2 FOR UPDATE`, id, user.Username)
		if err != nil {
			return err
		}
		action, err = pgx.CollectExactlyOneRow(rows, pgx.RowToStructByPos[Action])
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrAccessNotFound
		}
		if err != nil {
			return err
		}
		desired := "rejected"
		if approve {
			desired = "approved"
			if err := authorizeAction(access, action.Type, action.Payload); err != nil {
				return err
			}
		}
		if action.Status == desired {
			return nil
		}
		if action.Status != "pending" {
			return ErrActionConflict
		}
		var result json.RawMessage
		if approve {
			var completed bool
			if err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM agent_tasks t
				JOIN agent_conversations c ON c.id=t.conversation_id AND c.owner=t.owner
				JOIN agent_action_proposals p ON p.task_id=t.id AND p.owner=t.owner
				WHERE p.id=$1 AND t.status='completed' AND c.deleted_at IS NULL AND c.access_tag=$2 AND (t.document->'proposals') ? p.id::text)`, id, access.AgentScope()).Scan(&completed); err != nil {
				return err
			}
			if !completed {
				return ErrActionConflict
			}
			if !validAction(action.Type, action.Payload) {
				return ErrInvalidAccess
			}
			if err := validateActionRecords(ctx, tx, action.Type, action.Payload); err != nil {
				return err
			}
			value, err := executeAction(ctx, tx, user.Username, access, action.Type, action.Payload)
			if err != nil {
				return err
			}
			result, err = json.Marshal(value)
			if err != nil {
				return err
			}
		}
		_, err = tx.Exec(ctx, `UPDATE agent_action_proposals SET status=$2,decided_at=NOW(),result_json=$3 WHERE id=$1`, id, desired, result)
		if err == nil {
			action.Status, action.Result = desired, result
		}
		return err
	})
	return action, err
}

func executeAction(ctx context.Context, tx pgx.Tx, actor string, access Access, kind string, p ActionPayload) (map[string]any, error) {
	switch kind {
	case "create_workorder":
		var id string
		checklist := p.Checklist
		if checklist == nil {
			checklist = []string{}
		}
		err := tx.QueryRow(ctx, `INSERT INTO maintenance_workorders(id,device_code,alert_id,title,priority,status,assignee_group,summary,checklist,created_by)
			VALUES ('WO-' || to_char(NOW() AT TIME ZONE 'Asia/Shanghai','YYYYMMDD') || '-' || nextval('maintenance_workorder_number'),
				$1,NULLIF($2,''),$3,$4,'open',$5,$6,$7,$8) RETURNING id`,
			p.DeviceCode, p.AlertID, p.Title, p.Priority, access.Devices[p.DeviceCode].Group.ID, p.Summary, checklist, actor).Scan(&id)
		return map[string]any{"workorderId": id, "status": "open"}, err
	case "update_workorder":
		var old string
		err := tx.QueryRow(ctx, `SELECT status FROM maintenance_workorders WHERE id=$1 AND device_code=$2 FOR UPDATE`, p.WorkorderID, p.DeviceCode).Scan(&old)
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrAccessNotFound
		}
		if err != nil {
			return nil, err
		}
		result := map[string]any{"workorderId": p.WorkorderID, "status": p.Status}
		if old == "resolved" {
			old = "closed"
		}
		if old == p.Status {
			return result, nil
		}
		if !(old == "open" && p.Status == "in_progress" || old == "in_progress" && p.Status == "closed") {
			return nil, ErrActionConflict
		}
		_, err = tx.Exec(ctx, `UPDATE maintenance_workorders SET status=$2,completion_note=$3,updated_at=NOW() WHERE id=$1`,
			p.WorkorderID, p.Status, strings.TrimSpace(p.Note))
		return result, err
	case "close_alert":
		var note string
		err := tx.QueryRow(ctx, `INSERT INTO alert_dispositions AS d(alert_id,device_code,status,note,updated_by)
			VALUES ($1,$2,'resolved',$3,$4) ON CONFLICT(alert_id) DO UPDATE SET
			status=excluded.status,
			note=CASE WHEN d.status='resolved' THEN d.note ELSE excluded.note END,
			updated_by=CASE WHEN d.status='resolved' THEN d.updated_by ELSE excluded.updated_by END,
			updated_at=CASE WHEN d.status='resolved' THEN d.updated_at ELSE NOW() END
			RETURNING note`, p.AlertID, p.DeviceCode, strings.TrimSpace(p.Note), actor).Scan(&note)
		return map[string]any{"alertId": p.AlertID, "status": "resolved", "note": note}, err
	case "publish_notice":
		group := p.GroupID
		if group == "" && p.DeviceCode != "" {
			group = access.Devices[p.DeviceCode].Group.ID
			if group == "" {
				_ = tx.QueryRow(ctx, `SELECT group_id FROM asset_group_members WHERE device_code=$1`, p.DeviceCode).Scan(&group)
			}
		}
		var id string
		err := tx.QueryRow(ctx, `INSERT INTO shift_notices(group_id,title,content,severity,author)
			VALUES(NULLIF($1,''),$2,$3,$4,$5) RETURNING id::text`, group, p.Title, p.Content, p.Severity, actor).Scan(&id)
		return map[string]any{"noticeId": id}, err
	case "request_access":
		var id string
		err := tx.QueryRow(ctx, `INSERT INTO access_requests(requester,requested_role_id,group_id,device_code,reason)
			VALUES($1,$2,NULLIF($3,''),NULLIF($4,''),$5)
			ON CONFLICT (requester,requested_role_id,COALESCE(group_id,''),COALESCE(device_code,'')) WHERE status='pending'
			DO UPDATE SET requester=excluded.requester RETURNING id::text`, actor, p.RoleID, p.GroupID, p.DeviceCode, p.Reason).Scan(&id)
		return map[string]any{"requestId": id, "status": "pending"}, err
	case "approve_access_request":
		return reviewAccessRequest(ctx, tx, actor, p.RequestID, p.Decision)
	default:
		return nil, fmt.Errorf("unsupported action %q", kind)
	}
}

// ExecuteHumanAction executes a direct user-initiated operation without requiring AI analysis permission.
func (a *Accounts) ExecuteHumanAction(ctx context.Context, user User, kind string, p ActionPayload) (map[string]any, error) {
	switch kind {
	case "create_workorder", "update_workorder", "close_alert", "publish_notice", "request_access":
	default:
		return nil, ErrInvalidAccess
	}
	if !validAction(kind, p) {
		return nil, ErrInvalidAccess
	}
	var value map[string]any
	err := a.actionTransaction(ctx, user, func(tx pgx.Tx, access Access) error {
		if err := authorizeActionWithMode(access, kind, p, false); err != nil {
			return err
		}
		if err := validateActionRecords(ctx, tx, kind, p); err != nil {
			return err
		}
		var err error
		value, err = executeAction(ctx, tx, user.Username, access, kind, p)
		return err
	})
	return value, err
}

func (a *Accounts) ReviewAccessRequest(ctx context.Context, user User, id, decision string) (map[string]any, error) {
	if !requestIDPattern.MatchString(id) || decision != "approved" && decision != "rejected" {
		return nil, ErrInvalidAccess
	}
	var value map[string]any
	err := a.actionTransaction(ctx, user, func(tx pgx.Tx, access Access) error {
		if !canManage(access) {
			return ErrActionDenied
		}
		var err error
		value, err = reviewAccessRequest(ctx, tx, user.Username, id, decision)
		return err
	})
	return value, err
}

func reviewAccessRequest(ctx context.Context, tx pgx.Tx, actor, id, decision string) (map[string]any, error) {
	var requester, role, group, device, status string
	err := tx.QueryRow(ctx, `SELECT requester,requested_role_id,COALESCE(group_id,''),COALESCE(device_code,''),status
		FROM access_requests WHERE id=$1::bigint FOR UPDATE`, id).Scan(&requester, &role, &group, &device, &status)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrAccessNotFound
	}
	if err != nil {
		return nil, err
	}
	result := map[string]any{"requestId": id, "status": decision}
	if status == decision {
		return result, nil
	}
	if status != "pending" {
		return nil, ErrActionConflict
	}
	if decision == "approved" {
		if err := validateActionRecords(ctx, tx, "request_access", ActionPayload{RoleID: role, GroupID: group, DeviceCode: device}); err != nil {
			return nil, err
		}
		_, err = tx.Exec(ctx, `INSERT INTO access_grants(username,role_id,group_id,device_code)
			VALUES($1,$2,NULLIF($3,''),NULLIF($4,'')) ON CONFLICT DO NOTHING`, requester, role, group, device)
		if err != nil {
			return nil, err
		}
		if _, err = tx.Exec(ctx, `UPDATE access_state SET revision=revision+1 WHERE singleton`); err != nil {
			return nil, err
		}
	}
	_, err = tx.Exec(ctx, `UPDATE access_requests SET status=$2,reviewed_by=$3,reviewed_at=NOW() WHERE id=$1::bigint`, id, decision, actor)
	return result, err
}

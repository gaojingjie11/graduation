package thesis

import (
	"context"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

// VaultAuditFilter limits audit queries to the selected scope and shows newest events first.
type VaultAuditFilter struct {
	Username string
	TaskID   string
	Actor    string
	Scheme   string
	Decision string
	Scope    string
	From     *time.Time
	To       *time.Time
	BeforeID int64
}

// VaultAuditView contains the audit attributes and measured phases available to administrators.
type VaultAuditView struct {
	ID         int64       `json:"id"`
	Username   string      `json:"username"`
	Name       string      `json:"name"`
	Actor      string      `json:"actor"`
	Scheme     string      `json:"scheme"`
	Decision   string      `json:"decision"`
	ResourceID string      `json:"resourceId"`
	Kind       string      `json:"resourceType"`
	TaskID     string      `json:"taskId"`
	KeyID      string      `json:"keyId,omitempty"`
	Sandbox    bool        `json:"isSandbox"`
	HandlerMS  float64     `json:"handlerMs"`
	Timing     VaultTiming `json:"timing"`
	CreatedAt  time.Time   `json:"createdAt"`
}

func auditWhere(filter VaultAuditFilter) (string, pgx.NamedArgs) {
	args := pgx.NamedArgs{}
	conditions := make([]string, 0, 8)
	for _, where := range []struct{ condition, arg, value string }{
		{"l.username=@username", "username", filter.Username},
		{"task_id=@task_id", "task_id", filter.TaskID},
		{"agent_role=@actor", "actor", filter.Actor},
		{"scheme=@scheme", "scheme", filter.Scheme},
		{"decision=@decision", "decision", filter.Decision},
	} {
		if where.value != "" {
			conditions = append(conditions, where.condition)
			args[where.arg] = where.value
		}
	}
	if filter.Scope != "" {
		conditions = append(conditions, "is_sandbox=@sandbox")
		args["sandbox"] = filter.Scope == "sandbox"
	}
	if filter.From != nil {
		conditions = append(conditions, "l.created_at>=@from_time")
		args["from_time"] = filter.From
	}
	if filter.To != nil {
		conditions = append(conditions, "l.created_at<@to_time")
		args["to_time"] = filter.To
	}
	if filter.BeforeID > 0 {
		conditions = append(conditions, "l.id<@before_id")
		args["before_id"] = filter.BeforeID
	}
	if len(conditions) == 0 {
		return "", args
	}
	return " WHERE " + strings.Join(conditions, " AND "), args
}

func auditSelect(filter VaultAuditFilter) (string, pgx.NamedArgs) {
	query := `SELECT l.id,l.username,COALESCE(u.name,l.username),agent_role,scheme,decision,
		resource_id,resource_type,task_id,l.key_id,is_sandbox,go_handler_ms,storage_ms,abe_algo_ms,abe_rpc_ms,
		aes_dec_ms,key_issue_ms,l.created_at FROM access_audit_logs l LEFT JOIN users u ON u.username=l.username`
	where, args := auditWhere(filter)
	return query + where + " ORDER BY l.id DESC", args
}

func scanAuditRow(row pgx.CollectableRow) (VaultAuditView, error) {
	var entry VaultAuditView
	err := row.Scan(&entry.ID, &entry.Username, &entry.Name, &entry.Actor, &entry.Scheme, &entry.Decision,
		&entry.ResourceID, &entry.Kind, &entry.TaskID, &entry.KeyID, &entry.Sandbox, &entry.HandlerMS,
		&entry.Timing.Storage, &entry.Timing.ABEAlgo, &entry.Timing.ABERPC, &entry.Timing.AES,
		&entry.Timing.KeyIssue, &entry.CreatedAt)
	return entry, err
}

// ListVaultAudits retrieves one cursor page. Callers may request an extra row for forward navigation.
func (a *Accounts) ListVaultAudits(ctx context.Context, filter VaultAuditFilter, limit int) ([]VaultAuditView, error) {
	query, args := auditSelect(filter)
	args["page_limit"] = limit
	rows, err := a.pool.Query(ctx, query+" LIMIT @page_limit", args)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, scanAuditRow)
}

// CountVaultAudits returns the total audit record count matching filter (ignoring cursor before-id).
func (a *Accounts) CountVaultAudits(ctx context.Context, filter VaultAuditFilter) (int64, error) {
	filter.BeforeID = 0
	where, args := auditWhere(filter)
	var total int64
	err := a.pool.QueryRow(ctx, "SELECT COUNT(*) FROM access_audit_logs l"+where, args).Scan(&total)
	return total, err
}

// ListVaultAuditsPage retrieves a 1-based offset page alongside the filtered total count.
func (a *Accounts) ListVaultAuditsPage(ctx context.Context, filter VaultAuditFilter, page, pageSize int) ([]VaultAuditView, int64, error) {
	filter.BeforeID = 0
	total, err := a.CountVaultAudits(ctx, filter)
	if err != nil {
		return nil, 0, err
	}
	if page < 1 {
		page = 1
	}
	if pageSize < 1 {
		pageSize = 20
	}
	offset := int64(page-1) * int64(pageSize)
	if offset >= total {
		return []VaultAuditView{}, total, nil
	}
	query, args := auditSelect(filter)
	args["page_limit"] = pageSize
	args["page_offset"] = offset
	rows, err := a.pool.Query(ctx, query+" LIMIT @page_limit OFFSET @page_offset", args)
	if err != nil {
		return nil, 0, err
	}
	entries, err := pgx.CollectRows(rows, scanAuditRow)
	return entries, total, err
}

// VaultAuditCSV returns localized status labels and raw millisecond values for a CSV row.
func VaultAuditCSV(entry VaultAuditView) []string {
	num := func(value float64) string { return strconv.FormatFloat(value, 'f', 3, 64) }
	cell := func(value string) string {
		// Quoting alone does not prevent spreadsheet formula interpretation.
		if strings.HasPrefix(strings.TrimSpace(value), "=") || strings.HasPrefix(strings.TrimSpace(value), "+") ||
			strings.HasPrefix(strings.TrimSpace(value), "-") || strings.HasPrefix(strings.TrimSpace(value), "@") {
			return "'" + value
		}
		return value
	}
	role := map[string]string{"human": "人工会话", "data": "数据专家", "maintenance": "运维专家"}
	scheme := map[string]string{LatticeVaultScheme: "格 CP-ABE", PairingVaultScheme: "双线性对 BSW07"}
	decision := map[string]string{
		"ALLOW": "授权解密", "DENY_POLICY": "策略拒绝", "DENY_COLLUSION": "独立凭证拒绝",
		"DENY_GCM_AUTH": "密文完整性校验失败", "DENY_CRYPTO_UNAVAILABLE": "密码服务不可用",
		"DENY_STORAGE_UNAVAILABLE": "密文存储不可用",
	}
	scope := "在线"
	if entry.Sandbox {
		scope = "沙箱"
	}
	return []string{strconv.FormatInt(entry.ID, 10), entry.CreatedAt.In(time.FixedZone("UTC+8", 8*3600)).Format(time.RFC3339),
		cell(entry.Username), cell(entry.Name), role[entry.Actor], scheme[entry.Scheme], decision[entry.Decision],
		cell(entry.ResourceID), cell(entry.TaskID), scope, num(entry.HandlerMS), num(entry.Timing.Storage),
		num(entry.Timing.KeyIssue), num(entry.Timing.ABEAlgo), num(entry.Timing.ABERPC), num(entry.Timing.AES)}
}

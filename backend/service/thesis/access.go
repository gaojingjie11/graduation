package thesis

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"regexp"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"golang.org/x/crypto/bcrypt"
)

const (
	ReadAssets       = "assets.read"
	ReadTelemetry    = "telemetry.read"
	ReadAlarms       = "alarms.read"
	CloseAlarms      = "alarms.manage"
	UseAnalysis      = "analysis.use"
	ReadKnowledge    = "knowledge.read"
	ReadKnowledgeL2  = "knowledge.l2"
	ReadKnowledgeL3  = "knowledge.l3"
	ManageWorkorders = "workorder.manage"
	ManageAccess     = "access.manage"

	adminRole = "administrator"
	basicRole = "basic_user"
)

var identifier = regexp.MustCompile(`^[a-z][a-z0-9_-]{1,39}$`)

var (
	ErrInvalidAccess  = errors.New("invalid access configuration")
	ErrAccessConflict = errors.New("access identifier already exists")
	ErrRoleInUse      = errors.New("role still in use")
	ErrBuiltInRole    = errors.New("built-in role")
	ErrGroupInUse     = errors.New("group still in use")
	ErrDuplicateGrant = errors.New("duplicate grant")
	ErrAccessNotFound = errors.New("access resource not found")
)

type AssetGroup struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

type AccessPermission struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Description string `json:"description"`
	Scope       string `json:"scope"`
}

type GroupMember struct {
	Code    string `json:"code"`
	GroupID string `json:"groupId"`
}

type AccessRole struct {
	Scope       string   `json:"scope"`
	ID          string   `json:"id"`
	Name        string   `json:"name"`
	Permissions []string `json:"permissions"`
	BuiltIn     bool     `json:"builtIn"`
}

type RoleGrant struct {
	ID         string `json:"id,omitempty"`
	RoleID     string `json:"roleId"`
	GroupID    string `json:"groupId,omitempty"`
	DeviceCode string `json:"deviceCode,omitempty"`
}

type AccessUser struct {
	Username string      `json:"username"`
	Name     string      `json:"name"`
	Enabled  bool        `json:"enabled"`
	Grants   []RoleGrant `json:"grants"`
}

type AccessSettings struct {
	Revision    int64              `json:"revision"`
	Permissions []AccessPermission `json:"permissions"`
	Groups      []AssetGroup       `json:"groups"`
	Devices     []GroupMember      `json:"devices"`
	Roles       []AccessRole       `json:"roles"`
	Users       []AccessUser       `json:"users"`
}

type ProfileGrant struct {
	ID          string   `json:"id"`
	RoleID      string   `json:"roleId"`
	RoleName    string   `json:"roleName"`
	GroupID     string   `json:"groupId,omitempty"`
	GroupName   string   `json:"groupName,omitempty"`
	DeviceCode  string   `json:"deviceCode,omitempty"`
	DeviceName  string   `json:"deviceName,omitempty"`
	Permissions []string `json:"permissions"`
}

type AccountProfile struct {
	Permissions    []AccessPermission
	Grants         []ProfileGrant
	MobileMasked   string
	MobileVerified bool
}

type DeviceAccess struct {
	Group       AssetGroup
	Permissions []string
}

type Access struct {
	Granular    bool
	Revision    int64
	Permissions []string
	Devices     map[string]DeviceAccess
}

func builtInRole(id string) bool {
	return id == adminRole || id == basicRole || id == "operator" || id == "viewer" || id == "chief_engineer"
}

func (a Access) Allows(code string, action string) bool {
	return slices.Contains(a.Devices[code].Permissions, action)
}

// AgentScope identifies the data an account can use in a persisted Agent conversation.
func (a Access) AgentScope() string { return a.agentScope(true) }

// LegacyAgentScope matches historical records produced before per-device clearance.
func (a Access) LegacyAgentScope() string { return a.agentScope(false) }

func (a Access) CanReadLegacyAgent() bool {
	for code := range a.Devices {
		if a.Allows(code, UseAnalysis) && (!a.Allows(code, ReadTelemetry) ||
			(slices.Contains(a.Permissions, ReadKnowledge) && !a.Allows(code, ReadKnowledge)) ||
			(a.Granular && (!a.Allows(code, ReadWorkorders) || !a.Allows(code, ReadNotices)))) {
			return false
		}
	}
	return true
}

func (a Access) agentScope(scoped bool) string {
	var entries []string
	if scoped {
		entries = append(entries, "gateway:v3")
	}
	if !slices.Contains(a.Permissions, ReadKnowledge) {
		entries = append(entries, "knowledge:unavailable")
	}
	for code := range a.Devices {
		allowed := a.Allows(code, UseAnalysis) && a.Allows(code, ReadAssets)
		if allowed {
			entries = append(entries, code)
			if scoped {
				for _, permission := range []string{ReadKnowledge, ReadKnowledgeL2, ReadKnowledgeL3, ManageWorkorders} {
					if a.Allows(code, permission) {
						entries = append(entries, code+":"+permission)
					}
				}
			}
			if scoped && a.Granular {
				for _, capability := range []string{ReadWorkorders, ReadNotices} {
					if !a.Allows(code, capability) {
						entries = append(entries, code+":no:"+capability)
					}
				}
				if a.Allows(code, PublishNotices) != a.Allows(code, ManageWorkorders) {
					entries = append(entries, code+":notice-policy")
				}
			}
			if a.Allows(code, ReadTelemetry) {
				entries = append(entries, code+":telemetry")
			}
			if a.Allows(code, ReadAlarms) {
				entries = append(entries, code+":alarms")
			}
		}
	}
	if scoped && slices.Contains(a.Permissions, ManageAccess) {
		entries = append(entries, "platform:access.manage")
	}
	slices.Sort(entries)
	sum := sha256.Sum256([]byte(strings.Join(entries, "\n")))
	return hex.EncodeToString(sum[:])
}

func DefaultGroup(code string) string {
	switch code {
	case InducedDraftFanCode, draftFan2Code:
		return "hsm1-flue"
	case descalingPumpCode, coolingPumpCode, hydraulicStationCode:
		return "hsm1-utilities"
	default:
		return "hsm1-production"
	}
}

// ResolveAccess resolves actions per device on a single PostgreSQL snapshot.
func (a *Accounts) ResolveAccess(ctx context.Context, username string) (Access, error) {
	return resolveAccess(ctx, a.pool, username)
}

func resolveAccess(ctx context.Context, db interface {
	Query(context.Context, string, ...any) (pgx.Rows, error)
}, username string) (Access, error) {
	access := Access{Granular: true, Permissions: []string{}, Devices: make(map[string]DeviceAccess)}
	rows, err := db.Query(ctx, `
		WITH grants AS (
			SELECT g.group_id, g.device_code, rp.permission_id FROM access_grants g
			JOIN access_role_permissions rp ON rp.role_id=g.role_id
			JOIN access_permissions p ON p.id=rp.permission_id
			WHERE g.username=$1 AND (p.scope='platform')=(g.group_id IS NULL AND g.device_code IS NULL)
		)
		SELECT s.revision, m.device_code, g.id, g.name, ARRAY(
			SELECT DISTINCT a.permission_id FROM grants a
			WHERE a.group_id=g.id OR a.device_code=m.device_code ORDER BY a.permission_id
		)
		FROM access_state s CROSS JOIN asset_group_members m JOIN asset_groups g ON g.id=m.group_id
		UNION ALL
		SELECT revision,'','','',ARRAY(
			SELECT DISTINCT a.permission_id FROM grants a
			WHERE a.group_id IS NULL AND a.device_code IS NULL ORDER BY a.permission_id
		) FROM access_state`, username)
	if err != nil {
		return Access{}, err
	}
	defer rows.Close()
	for rows.Next() {
		var code string
		var device DeviceAccess
		if err := rows.Scan(&access.Revision, &code, &device.Group.ID, &device.Group.Name, &device.Permissions); err != nil {
			return Access{}, err
		}
		if code == "" {
			access.Permissions = device.Permissions
		} else {
			access.Devices[code] = device
		}
	}
	if err := rows.Err(); err != nil {
		return Access{}, err
	}
	return effectiveAccess(access), nil
}

func collectAccessRows[T any](ctx context.Context, tx pgx.Tx, query string) ([]T, error) {
	rows, err := tx.Query(ctx, query)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[T])
}

// Settings returns the group and role configuration for the administration interface.
func (a *Accounts) Settings(ctx context.Context) (AccessSettings, error) {
	var settings AccessSettings
	err := pgx.BeginTxFunc(ctx, a.pool, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly}, func(tx pgx.Tx) error {
		if err := tx.QueryRow(ctx, `SELECT revision FROM access_state WHERE singleton`).Scan(&settings.Revision); err != nil {
			return err
		}
		var err error
		if settings.Groups, err = collectAccessRows[AssetGroup](ctx, tx, `SELECT id,name FROM asset_groups ORDER BY id`); err != nil {
			return err
		}
		if settings.Devices, err = collectAccessRows[GroupMember](ctx, tx, `SELECT device_code,group_id FROM asset_group_members ORDER BY device_code`); err != nil {
			return err
		}
		if settings.Permissions, err = collectAccessRows[AccessPermission](ctx, tx, `
			SELECT id,name,description,scope FROM access_permissions WHERE id NOT IN ('assets.read','telemetry.read') ORDER BY display_order`); err != nil {
			return err
		}
		if settings.Roles, err = collectAccessRows[AccessRole](ctx, tx, `
			SELECT r.role_scope,r.id,r.name,ARRAY(SELECT rp.permission_id FROM access_role_permissions rp
				JOIN access_permissions p ON p.id=rp.permission_id
				WHERE rp.role_id=r.id ORDER BY p.display_order), false
			FROM access_roles r ORDER BY CASE WHEN r.id='basic_user' THEN 1 ELSE 0 END, r.id`); err != nil {
			return err
		}
		for i := range settings.Roles {
			settings.Roles[i].BuiltIn = builtInRole(settings.Roles[i].ID)
		}
		rows, err := tx.Query(ctx, `
			SELECT u.username,u.name,u.enabled,COALESCE(
				jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id',r.id::text,'roleId',r.role_id,'groupId',r.group_id,'deviceCode',r.device_code))
					ORDER BY r.role_id,r.group_id,r.device_code) FILTER (WHERE r.role_id IS NOT NULL), '[]')
			FROM users u LEFT JOIN access_grants r ON r.username=u.username
			GROUP BY u.username ORDER BY u.username`)
		if err != nil {
			return err
		}
		settings.Users, err = pgx.CollectRows(rows, pgx.RowToStructByPos[AccessUser])
		return err
	})
	return settings, err
}

// Profile returns the current user's resolved grants and the permission catalog.
func (a *Accounts) Profile(ctx context.Context, username string) (AccountProfile, error) {
	var profile AccountProfile
	err := pgx.BeginTxFunc(ctx, a.pool, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly}, func(tx pgx.Tx) error {
		var err error
		if err = tx.QueryRow(ctx, `SELECT COALESCE(LEFT(mobile,3) || '****' || RIGHT(mobile,4),''),
			mobile_verified_at IS NOT NULL FROM users WHERE username=$1 AND enabled`, username).
			Scan(&profile.MobileMasked, &profile.MobileVerified); err != nil {
			return err
		}
		if profile.Permissions, err = collectAccessRows[AccessPermission](ctx, tx, `
			SELECT id,name,description,scope FROM access_permissions WHERE id NOT IN ('assets.read','telemetry.read') ORDER BY display_order`); err != nil {
			return err
		}
		rows, err := tx.Query(ctx, `
			SELECT g.id::text, g.role_id, r.name, COALESCE(g.group_id,''), COALESCE(ag.name,''), COALESCE(g.device_code,''),
				ARRAY(
					SELECT rp.permission_id FROM access_role_permissions rp
					JOIN access_permissions p ON p.id=rp.permission_id
					WHERE rp.role_id=g.role_id ORDER BY p.display_order
				)
			FROM access_grants g
			JOIN access_roles r ON r.id=g.role_id
			LEFT JOIN asset_groups ag ON ag.id=g.group_id
			WHERE g.username=$1
			ORDER BY g.id`, username)
		if err != nil {
			return err
		}
		defer rows.Close()
		profile.Grants = []ProfileGrant{}
		for rows.Next() {
			var item ProfileGrant
			if err := rows.Scan(&item.ID, &item.RoleID, &item.RoleName, &item.GroupID, &item.GroupName, &item.DeviceCode, &item.Permissions); err != nil {
				return err
			}
			profile.Grants = append(profile.Grants, item)
		}
		return rows.Err()
	})
	return profile, err
}

func (a *Accounts) changeAccess(ctx context.Context, change func(pgx.Tx) error) error {
	err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		if err := change(tx); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, `UPDATE access_state SET revision=revision+1 WHERE singleton`)
		return err
	})
	var dbErr *pgconn.PgError
	if errors.As(err, &dbErr) {
		switch dbErr.Code {
		case "23505":
			return ErrAccessConflict
		case "23503", "23514":
			return ErrInvalidAccess
		}
	}
	return err
}

func validName(name string) bool {
	return name == strings.TrimSpace(name) && name != "" && utf8.RuneCountInString(name) <= 50
}

func (a *Accounts) SaveGroup(ctx context.Context, group AssetGroup, create bool) error {
	if !identifier.MatchString(group.ID) || !validName(group.Name) {
		return ErrInvalidAccess
	}
	return a.changeAccess(ctx, func(tx pgx.Tx) error {
		if create {
			_, err := tx.Exec(ctx, `INSERT INTO asset_groups(id,name) VALUES($1,$2)`, group.ID, group.Name)
			return err
		}
		result, err := tx.Exec(ctx, `UPDATE asset_groups SET name=$2 WHERE id=$1`, group.ID, group.Name)
		if err == nil && result.RowsAffected() != 1 {
			return ErrInvalidAccess
		}
		return err
	})
}

func (a *Accounts) DeleteGroup(ctx context.Context, id string) error {
	if !identifier.MatchString(id) {
		return ErrInvalidAccess
	}
	return a.changeAccess(ctx, func(tx pgx.Tx) error {
		result, err := tx.Exec(ctx, `DELETE FROM asset_groups WHERE id=$1`, id)
		var dbErr *pgconn.PgError
		if errors.As(err, &dbErr) && dbErr.Code == "23503" {
			return ErrGroupInUse
		}
		if err == nil && result.RowsAffected() != 1 {
			return ErrAccessNotFound
		}
		return err
	})
}

func (a *Accounts) MoveDevice(ctx context.Context, code, groupID string) error {
	return a.changeAccess(ctx, func(tx pgx.Tx) error {
		result, err := tx.Exec(ctx, `UPDATE asset_group_members SET group_id=$2 WHERE device_code=$1`, code, groupID)
		if err == nil && result.RowsAffected() != 1 {
			return ErrInvalidAccess
		}
		return err
	})
}

func (a *Accounts) SaveRole(ctx context.Context, role AccessRole, create bool) error {
	if role.Scope == "" {
		role.Scope = "device"
	}
	if !identifier.MatchString(role.ID) || (role.ID == adminRole || role.ID == basicRole) || !validName(role.Name) ||
		(role.Scope != "device" && role.Scope != "platform") {
		return ErrInvalidAccess
	}
	return a.changeAccess(ctx, func(tx pgx.Tx) error {
		if create {
			if _, err := tx.Exec(ctx, `INSERT INTO access_roles(id,name,role_scope) VALUES($1,$2,$3)`, role.ID, role.Name, role.Scope); err != nil {
				return err
			}
		} else {
			result, err := tx.Exec(ctx, `UPDATE access_roles SET name=$2 WHERE id=$1 AND role_scope=$3`, role.ID, role.Name, role.Scope)
			if err != nil {
				return err
			}
			if result.RowsAffected() != 1 {
				return ErrAccessNotFound
			}
			if _, err := tx.Exec(ctx, `DELETE FROM access_role_permissions WHERE role_id=$1`, role.ID); err != nil {
				return err
			}
		}
		result, err := tx.Exec(ctx, `INSERT INTO access_role_permissions(role_id,permission_id)
			SELECT $1,item.id FROM unnest($2::text[]) item(id)
			JOIN access_permissions p ON p.id=item.id AND p.scope=$3 AND p.id NOT IN ('assets.read','telemetry.read')`, role.ID, role.Permissions, role.Scope)
		if err == nil && result.RowsAffected() != int64(len(role.Permissions)) {
			return ErrInvalidAccess
		}
		return err
	})
}

func (a *Accounts) DeleteRole(ctx context.Context, id string) error {
	if !identifier.MatchString(id) {
		return ErrInvalidAccess
	}
	if builtInRole(id) {
		return ErrBuiltInRole
	}
	return a.changeAccess(ctx, func(tx pgx.Tx) error {
		result, err := tx.Exec(ctx, `DELETE FROM access_roles WHERE id=$1`, id)
		var dbErr *pgconn.PgError
		if errors.As(err, &dbErr) && dbErr.Code == "23503" && dbErr.ConstraintName == "access_grants_role_id_fkey" {
			return ErrRoleInUse
		}
		if err == nil && result.RowsAffected() != 1 {
			return ErrAccessNotFound
		}
		return err
	})
}

func (a *Accounts) SaveUser(ctx context.Context, user AccessUser, password string, create bool) error {
	if !identifier.MatchString(user.Username) || !validName(user.Name) || len(user.Grants) > 50 ||
		(user.Username == "admin" && !user.Enabled) || (!create && password != "") {
		return ErrInvalidAccess
	}
	var hash []byte
	if create {
		if !validPassword(password) {
			return ErrInvalidAccess
		}
		var err error
		hash, err = bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
		if err != nil {
			return err
		}
	}
	if create && len(user.Grants) == 0 {
		user.Grants = append(user.Grants, RoleGrant{RoleID: basicRole})
	}
	seen := make(map[RoleGrant]struct{}, len(user.Grants))
	for _, grant := range user.Grants {
		if !identifier.MatchString(grant.RoleID) || grant.RoleID == adminRole || (grant.GroupID != "" && grant.DeviceCode != "") {
			return ErrInvalidAccess
		}
		grant.ID = ""
		if _, duplicate := seen[grant]; duplicate {
			return ErrDuplicateGrant
		}
		seen[grant] = struct{}{}
	}
	grants, err := json.Marshal(user.Grants)
	if err != nil {
		return err
	}
	return a.changeAccess(ctx, func(tx pgx.Tx) error {
		for _, grant := range user.Grants {
			var scope string
			if err := tx.QueryRow(ctx, `SELECT role_scope FROM access_roles WHERE id=$1`, grant.RoleID).Scan(&scope); err != nil {
				if errors.Is(err, pgx.ErrNoRows) {
					return ErrAccessNotFound
				}
				return err
			}
			if (scope == "platform") != (grant.GroupID == "" && grant.DeviceCode == "") {
				return ErrInvalidAccess
			}
		}
		if create {
			if _, err := tx.Exec(ctx, `INSERT INTO users(username,password_hash,name,enabled)
				VALUES($1,$2,$3,$4)`, user.Username, hash, user.Name, user.Enabled); err != nil {
				return err
			}
		} else {
			result, err := tx.Exec(ctx, `UPDATE users SET name=$2,enabled=$3,
				credential_version=credential_version+CASE WHEN enabled AND NOT $3 THEN 1 ELSE 0 END WHERE username=$1`, user.Username, user.Name, user.Enabled)
			if err != nil {
				return err
			}
			if result.RowsAffected() != 1 {
				return ErrInvalidAccess
			}
		}
		if _, err := tx.Exec(ctx, `DELETE FROM access_grants g WHERE g.username=$1 AND g.role_id<>'administrator'
			AND NOT EXISTS (
				SELECT 1 FROM jsonb_to_recordset(COALESCE(NULLIF($2::jsonb,'null'),'[]')) AS input("roleId" text, "groupId" text, "deviceCode" text)
				WHERE g.role_id=input."roleId" AND g.group_id IS NOT DISTINCT FROM NULLIF(input."groupId",'')
				AND g.device_code IS NOT DISTINCT FROM NULLIF(input."deviceCode",'')
			)`, user.Username, string(grants)); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, `INSERT INTO access_grants(username,role_id,group_id,device_code)
			SELECT $1,input."roleId",NULLIF(input."groupId",''),NULLIF(input."deviceCode",'')
			FROM jsonb_to_recordset(COALESCE(NULLIF($2::jsonb,'null'),'[]')) AS input("roleId" text, "groupId" text, "deviceCode" text)
			ON CONFLICT DO NOTHING`, user.Username, string(grants))
		return err
	})
}

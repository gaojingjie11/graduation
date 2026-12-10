package thesis

import (
	"context"
	"slices"

	"github.com/jackc/pgx/v5"
)

const (
	ViewOverview   = "page.overview"
	ViewBoard      = "page.board"
	ViewAssets     = "page.devices"
	ViewTrends     = "page.trends"
	ViewReplay     = "page.replay"
	ViewSecurity   = "security.read"
	RunSandbox     = "security.sandbox"
	ViewAudit      = "audit.read"
	ExportAudit    = "audit.export"
	ReadWorkorders = "workorder.read"
	ReadNotices    = "notice.read"
	PublishNotices = "notice.publish"
	RequestAccess  = "access.request"
	UseOperations  = "operations.use"
)

func migrateGranularAccess(ctx context.Context, tx pgx.Tx) error {
	_, err := tx.Exec(ctx, `
		ALTER TABLE access_roles ADD COLUMN role_scope TEXT NOT NULL DEFAULT 'device'
			CHECK(role_scope IN ('device','platform'));
		UPDATE access_roles SET role_scope='platform' WHERE id='administrator';
		INSERT INTO access_permissions(id,name,description,scope,display_order) VALUES
		('page.overview','产线总览','查看授权设备的产线总览。','device',20),
		('page.board','产线大屏','查看授权设备的大屏。','device',21),
		('page.devices','设备台账','查看授权设备的档案。','device',22),
		('page.trends','数据趋势','读取授权设备的历史曲线。','device',23),
		('page.replay','时空回放','回放授权设备的历史工况。','device',24),
		('workorder.read','查看工单','查看授权设备的检修工单。','device',25),
		('notice.read','查看班次通报','查看所在授权组的通报。','device',26),
		('notice.publish','发布班次通报','在授权组内发布通报。','device',27),
		('access.request','申请协查','申请额外设备权限和查看申请进度。','device',28),
		('security.read','加密与凭证','查看加密策略和签发记录。','platform',31),
		('security.sandbox','运行沙箱','运行隔离的密码验证。','platform',32),
		('audit.read','审计与性能','查看访问审计和性能结果。','platform',33),
		('audit.export','导出审计与实验','导出当前权限允许查看的审计和实验。','platform',34);
		INSERT INTO access_role_permissions(role_id,permission_id)
		SELECT src.role_id,m.target FROM access_role_permissions src JOIN (VALUES
			('assets.read','page.overview'),('assets.read','page.board'),('assets.read','page.devices'),
			('assets.read','workorder.read'),('assets.read','notice.read'),('assets.read','access.request'),
			('telemetry.read','page.trends'),('telemetry.read','page.replay'),
			('workorder.manage','notice.publish'),('access.manage','security.read'),
			('access.manage','security.sandbox'),('access.manage','audit.read'),('access.manage','audit.export')
		) m(original,target) ON src.permission_id=m.original ON CONFLICT DO NOTHING;
		DELETE FROM access_role_permissions WHERE permission_id IN ('assets.read','telemetry.read');
		UPDATE access_permissions SET name='创建与流转工单',description='创建和处理授权设备的检修工单。'
			WHERE id='workorder.manage';
		UPDATE access_state SET schema_version=8 WHERE singleton`)
	return err
}

func deviceCapabilities(permissions []string) []string {
	permissions = slices.Clone(permissions)
	if len(permissions) != 0 && !slices.Contains(permissions, ReadAssets) {
		permissions = append(permissions, ReadAssets)
	}
	if (slices.Contains(permissions, ViewTrends) || slices.Contains(permissions, ViewReplay)) && !slices.Contains(permissions, ReadTelemetry) {
		permissions = append(permissions, ReadTelemetry)
	}
	return permissions
}

func (a Access) Has(capability, legacy string) bool {
	return slices.Contains(a.Permissions, capability) || (!a.Granular && legacy != "" && slices.Contains(a.Permissions, legacy))
}

func (a Access) AllowsCapability(code, capability, legacy string) bool {
	return a.Allows(code, capability) || (!a.Granular && legacy != "" && a.Allows(code, legacy))
}

func (a Access) WithCapability(capability, legacy string) Access {
	filtered := make(map[string]DeviceAccess)
	for code, device := range a.Devices {
		if a.AllowsCapability(code, capability, legacy) {
			filtered[code] = device
		}
	}
	a.Devices = filtered
	return a
}

func effectiveAccess(access Access) Access {
	for code, device := range access.Devices {
		if access.Granular {
			device.Permissions = deviceCapabilities(device.Permissions)
			access.Devices[code] = device
		}
		for _, capability := range device.Permissions {
			if !slices.Contains(access.Permissions, capability) {
				access.Permissions = append(access.Permissions, capability)
			}
		}
	}
	if access.Granular && len(access.Permissions) == 0 {
		access.Permissions = append(access.Permissions, RequestAccess)
	}
	for _, capability := range []string{ReadWorkorders, ManageWorkorders, ReadNotices, PublishNotices, RequestAccess, ManageAccess} {
		if slices.Contains(access.Permissions, capability) && !slices.Contains(access.Permissions, UseOperations) {
			access.Permissions = append(access.Permissions, UseOperations)
			break
		}
	}
	slices.Sort(access.Permissions)
	return access
}

// PreviewAccess resolves a grant draft with the same capability rules as session access.
func PreviewAccess(settings AccessSettings, grants []RoleGrant) (Access, error) {
	access := Access{Granular: true, Revision: settings.Revision, Permissions: []string{}, Devices: map[string]DeviceAccess{}}
	roles := make(map[string]AccessRole, len(settings.Roles))
	for _, role := range settings.Roles {
		roles[role.ID] = role
	}
	groups := make(map[string]AssetGroup, len(settings.Groups))
	for _, group := range settings.Groups {
		groups[group.ID] = group
	}
	for _, device := range settings.Devices {
		access.Devices[device.Code] = DeviceAccess{Group: groups[device.GroupID]}
	}
	for _, grant := range grants {
		role, found := roles[grant.RoleID]
		if !found || (grant.DeviceCode != "" && grant.GroupID != "") ||
			((grant.DeviceCode == "" && grant.GroupID == "") != (role.Scope == "platform")) {
			return Access{}, ErrInvalidAccess
		}
		if role.Scope == "platform" {
			for _, permission := range role.Permissions {
				if !slices.Contains(access.Permissions, permission) {
					access.Permissions = append(access.Permissions, permission)
				}
			}
			continue
		}
		if grant.GroupID != "" {
			if _, found := groups[grant.GroupID]; !found {
				return Access{}, ErrAccessNotFound
			}
		} else if _, found := access.Devices[grant.DeviceCode]; !found {
			return Access{}, ErrAccessNotFound
		}
		for code, device := range access.Devices {
			if (grant.GroupID != "" && device.Group.ID == grant.GroupID) || grant.DeviceCode == code {
				for _, permission := range role.Permissions {
					if !slices.Contains(device.Permissions, permission) {
						device.Permissions = append(device.Permissions, permission)
					}
				}
				access.Devices[code] = device
			}
		}
	}
	return effectiveAccess(access), nil
}

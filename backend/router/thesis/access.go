package thesis

import (
	"context"
	"errors"
	"net/http"

	"github.com/gin-gonic/gin"
	"ruitong-new-service/service/thesis"
)

type accessAdministration interface {
	Settings(context.Context) (thesis.AccessSettings, error)
	SaveGroup(context.Context, thesis.AssetGroup, bool) error
	DeleteGroup(context.Context, string) error
	MoveDevice(context.Context, string, string) error
	SaveRole(context.Context, thesis.AccessRole, bool) error
	DeleteRole(context.Context, string) error
	ResetPassword(context.Context, string, string) error
	SaveUser(context.Context, thesis.AccessUser, string, bool) error
}

func registerAccessAdministration(group *gin.RouterGroup, accounts accountStore, devices []thesis.Device) {
	admin := group.Group("/access", requirePermission(thesis.ManageAccess))
	store, exists := accounts.(accessAdministration)
	if !exists {
		return
	}

	deviceNames := make(map[string]string, len(devices))
	for _, d := range devices {
		deviceNames[d.Code] = d.Name
	}
	admin.GET("", func(c *gin.Context) {
		settings, err := store.Settings(c.Request.Context())
		if err != nil {
			writeAccessResult(c, err)
			return
		}
		ok(c, gin.H{"groups": settings.Groups, "devices": settings.Devices, "roles": settings.Roles, "permissions": settings.Permissions, "users": settings.Users, "deviceNames": deviceNames})
	})
	saveGroup := func(c *gin.Context) {
		var input thesis.AssetGroup
		if !accessInput(c, &input) {
			return
		}
		create := c.Request.Method == http.MethodPost
		if !create {
			input.ID = c.Param("id")
		}
		writeAccessResult(c, store.SaveGroup(c.Request.Context(), input, create))
	}
	admin.POST("/groups", saveGroup)
	admin.PUT("/groups/:id", saveGroup)
	admin.DELETE("/groups/:id", func(c *gin.Context) {
		writeAccessResult(c, store.DeleteGroup(c.Request.Context(), c.Param("id")))
	})
	admin.PUT("/devices/:code/group", func(c *gin.Context) {
		var input struct {
			GroupID string `json:"groupId"`
		}
		if !accessInput(c, &input) {
			return
		}
		writeAccessResult(c, store.MoveDevice(c.Request.Context(), c.Param("code"), input.GroupID))
	})

	saveRole := func(c *gin.Context) {
		var input thesis.AccessRole
		if !accessInput(c, &input) {
			return
		}
		create := c.Request.Method == http.MethodPost
		if !create {
			input.ID = c.Param("id")
		}
		writeAccessResult(c, store.SaveRole(c.Request.Context(), input, create))
	}
	admin.POST("/roles", saveRole)
	admin.PUT("/roles/:id", saveRole)
	admin.DELETE("/roles/:id", func(c *gin.Context) {
		writeAccessResult(c, store.DeleteRole(c.Request.Context(), c.Param("id")))
	})

	saveUser := func(c *gin.Context) {
		var input struct {
			thesis.AccessUser
			Password string `json:"password"`
		}
		if !accessInput(c, &input) {
			return
		}
		create := c.Request.Method == http.MethodPost
		if !create {
			input.Username = c.Param("username")
		}
		writeAccessResult(c, store.SaveUser(c.Request.Context(), input.AccessUser, input.Password, create))
	}
	admin.POST("/users", saveUser)
	admin.PUT("/users/:username", saveUser)
	admin.POST("/users/:username/reset-password", func(c *gin.Context) {
		var input struct {
			Password string `json:"password"`
		}
		if !accessInput(c, &input) {
			return
		}
		writeAccessResult(c, store.ResetPassword(c.Request.Context(), c.Param("username"), input.Password))
	})
}

func accessInput(c *gin.Context, input any) bool {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 32768)
	if err := c.ShouldBindJSON(input); err != nil {
		fail(c, http.StatusBadRequest, "配置格式不正确")
		return false
	}
	return true
}

func writeAccessResult(c *gin.Context, err error) {
	switch {
	case err == nil:
		ok(c, gin.H{"saved": true})
	case errors.Is(err, thesis.ErrInvalidAccess):
		fail(c, http.StatusBadRequest, "授权范围、角色或表单字段无效")
	case errors.Is(err, thesis.ErrGroupInUse):
		fail(c, http.StatusConflict, "该分组仍有设备或账号授权，请先解除引用")
	case errors.Is(err, thesis.ErrBuiltInRole):
		fail(c, http.StatusConflict, "内置角色不可删除")
	case errors.Is(err, thesis.ErrDuplicateGrant):
		fail(c, http.StatusConflict, "该账号已有相同的角色和设备范围授权")
	case errors.Is(err, thesis.ErrRoleInUse):
		fail(c, http.StatusConflict, "仍有账号使用此角色，请先移除或更换相关授权")
	case errors.Is(err, thesis.ErrUserNotFound), errors.Is(err, thesis.ErrAccessNotFound):
		fail(c, http.StatusNotFound, "指定的账号、角色或分组不存在")
	case errors.Is(err, thesis.ErrWrongCurrentPassword):
		fail(c, http.StatusBadRequest, "当前密码不正确")
	case errors.Is(err, thesis.ErrPasswordUnchanged):
		fail(c, http.StatusBadRequest, "新密码不能与原密码相同")
	case errors.Is(err, thesis.ErrCredentialChanged):
		fail(c, http.StatusUnauthorized, "登录凭据已更新，请重新登录")
	case errors.Is(err, thesis.ErrAccessConflict):
		fail(c, http.StatusConflict, "编号、账号或授权记录已存在")
	default:
		fail(c, http.StatusServiceUnavailable, "权限数据库暂时不可用")
	}
}

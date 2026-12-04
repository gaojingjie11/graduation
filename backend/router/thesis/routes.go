// Package thesis registers the isolated workshop replay API.
package thesis

import (
	"bytes"
	"context"
	"errors"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/golang-jwt/jwt/v4"
	"golang.org/x/crypto/bcrypt"

	"ruitong-new-service/service/thesis"
)

const issuer = "industrial-thesis"

type account = thesis.User

type sessionClaims struct {
	jwt.RegisteredClaims
	CredentialVersion int64 `json:"credentialVersion"`
}

type passwordChanger interface {
	ChangeTemporaryPassword(context.Context, thesis.User, string) error
}

type personalPasswordUpdater interface {
	UpdatePersonalPassword(context.Context, thesis.User, string, string) (int64, error)
}

type personalNameUpdater interface {
	UpdatePersonalName(context.Context, thesis.User, string) (string, error)
}

type profileReader interface {
	Profile(context.Context, string) (thesis.AccountProfile, error)
}

type accountStore interface {
	Find(context.Context, string) (thesis.User, error)
	ResolveAccess(context.Context, string) (thesis.Access, error)
	RequestableGroups(context.Context) ([]thesis.RequestableGroupRole, error)
}

type api struct {
	vault         vaultReader
	evaluation    string
	dataset       thesis.Dataset
	accounts      accountStore
	key           []byte
	delegationKey []byte
}

// NewEngine builds the replay API using persisted platform accounts.
func NewEngine(accounts accountStore, vault vaultReader) (*gin.Engine, error) {
	delegationKey, err := LoadDelegationKey()
	if err != nil {
		return nil, err
	}
	key, err := loadSigningKey("THESIS_SESSION_KEY", "session.key")
	if err != nil {
		return nil, err
	}
	if bytes.Equal(key, delegationKey) {
		return nil, errors.New("session and delegation signing keys must be distinct")
	}
	return newEngine(accounts, delegationKey, key, vault)
}

func newEngine(accounts accountStore, delegationKey, key []byte, vault vaultReader) (*gin.Engine, error) {
	dataset := thesis.NewDataset()
	a := api{vault: vault, dataset: dataset, accounts: accounts, key: key, delegationKey: delegationKey}
	if lab, ok := vault.(interface{ EvaluationScheme() string }); ok {
		a.evaluation = lab.EvaluationScheme()
	}
	if vault != nil {
		for _, code := range []string{thesis.ReheatFurnace1Code, thesis.InducedDraftFanCode} {
			dataset.History[code] = slices.DeleteFunc(dataset.History[code], func(point thesis.Point) bool {
				return a.isVaultTime(code, point.Time)
			})
		}
		for index := range dataset.Alerts {
			alert := &dataset.Alerts[index]
			if a.isVaultTime(alert.DeviceCode, alert.OccurredAt) {
				alert.Value = 0
			}
		}
	}
	engine := gin.New()
	if err := engine.SetTrustedProxies(nil); err != nil {
		return nil, err
	}
	engine.Use(gin.Recovery())
	routes := engine.Group("/api/thesis")
	routes.Use(func(c *gin.Context) { c.Header("Cache-Control", "no-store") })
	routes.GET("/healthz", func(c *gin.Context) { ok(c, gin.H{"status": "up"}) })
	routes.POST("/login", a.login)
	routes.POST("/agent/delegate", a.requireSession, requirePersonalPassword, requirePermission(thesis.UseAnalysis), a.exchangeDelegation)
	authenticated := routes.Group("", rejectDelegation, a.requireSession)
	authenticated.GET("/session", a.session)
	authenticated.PUT("/session/password", a.changePassword)
	secure := authenticated.Group("", requirePersonalPassword)
	secure.GET("/profile", a.profile)
	secure.PUT("/profile/name", a.updatePersonalName)
	secure.GET("/audit-bench/results", requirePermission(thesis.ManageAccess), auditBenchResults)
	secure.GET("/audit-bench/results/:kind/:format", requirePermission(thesis.ManageAccess), auditBenchDownload)
	secure.GET("/audit-bench/audits", requirePermission(thesis.ManageAccess), a.auditLedger)
	secure.GET("/audit-bench/audits/export", requirePermission(thesis.ManageAccess), a.exportAudit)
	secure.GET("/security", requirePermission(thesis.ManageAccess), a.security)
	secure.POST("/security/scenarios/:id", requirePermission(thesis.ManageAccess), a.securitySandbox)
	secure.GET("/profile/avatar", a.profileAvatar)
	secure.PUT("/profile/avatar", a.updateProfileAvatar)
	secure.PUT("/session/personal-password", a.updatePersonalPassword)
	secure.GET("/overview", requirePermission(thesis.ReadAssets), a.overview)
	secure.GET("/devices", requirePermission(thesis.ReadAssets), a.devices)
	secure.GET("/devices/:code/history", a.history)
	secure.GET("/knowledge/search", func(c *gin.Context) { a.knowledgeSearch(c, "human") })
	secure.GET("/alerts", requirePermission(thesis.ReadAlarms), a.alerts)
	secure.GET("/alerts/:id", requirePermission(thesis.ReadAlarms), a.alert)
	agent := routes.Group("/agent", a.requireDelegation)
	agent.GET("/overview", agentRole("data"), a.agentOverview)
	agent.GET("/catalog", agentRole("coordinator", "data"), a.agentCatalog)
	agent.GET("/devices/:code/history", agentRole("data"), func(c *gin.Context) { a.writeHistory(c, true) })
	agent.GET("/diagnose/:code", agentRole("data"), a.diagnose)
	agent.GET("/knowledge-access", agentRole("maintenance"), a.knowledgeAccess)
	agent.GET("/knowledge/search", agentRole("maintenance"), func(c *gin.Context) { a.knowledgeSearch(c, "maintenance") })
	if a.evaluation == "" {
		registerActions(secure, agent, &a)
		registerAccessAdministration(secure, accounts, a.dataset.Devices)
	}
	return engine, nil
}

func (a *api) login(c *gin.Context) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 4096)
	var input struct {
		Username string `json:"username" binding:"required"`
		Password string `json:"password" binding:"required"`
	}
	if err := c.ShouldBindJSON(&input); err != nil {
		fail(c, http.StatusBadRequest, "请输入账号和密码")
		return
	}
	user, err := a.accounts.Find(c.Request.Context(), input.Username)
	if err != nil && !errors.Is(err, thesis.ErrUserNotFound) {
		fail(c, http.StatusServiceUnavailable, "账号数据库暂时不可用")
		return
	}
	if err != nil || bcrypt.CompareHashAndPassword(user.PasswordHash, []byte(input.Password)) != nil {
		fail(c, http.StatusUnauthorized, "账号或密码错误")
		return
	}
	token, err := a.signToken(user.Username, user.CredentialVersion)
	if err != nil {
		fail(c, http.StatusInternalServerError, "无法创建登录会话")
		return
	}
	ok(c, gin.H{"token": token})
}

func (a *api) signToken(username string, credentialVersion int64) (string, error) {
	return jwt.NewWithClaims(jwt.SigningMethodHS256, sessionClaims{
		RegisteredClaims: jwt.RegisteredClaims{
			Issuer: issuer, Subject: username,
			ExpiresAt: jwt.NewNumericDate(time.Now().Add(8 * time.Hour)),
		},
		CredentialVersion: credentialVersion,
	}).SignedString(a.key)
}

func (a *api) requireSession(c *gin.Context) {
	token, found := strings.CutPrefix(c.GetHeader("Authorization"), "Bearer ")
	if found && token != "" {
		claims := &sessionClaims{}
		parsed, err := jwt.ParseWithClaims(token, claims, func(*jwt.Token) (any, error) {
			return a.key, nil
		}, jwt.WithValidMethods([]string{jwt.SigningMethodHS256.Alg()}))
		if err == nil && parsed.Valid && claims.ExpiresAt != nil && len(claims.Audience) == 0 && claims.VerifyIssuer(issuer, true) {
			user, lookupErr := a.accounts.Find(c.Request.Context(), claims.Subject)
			if lookupErr == nil {
				if claims.CredentialVersion != user.CredentialVersion {
					c.Abort()
					fail(c, http.StatusUnauthorized, "登录凭据已更新，请重新登录")
					return
				}
				c.Set("account", user)
				if user.MustChangePassword {
					c.Set("access", thesis.Access{Permissions: []string{}})
					return
				}
				access, err := a.accounts.ResolveAccess(c.Request.Context(), user.Username)
				if err != nil {
					c.Abort()
					fail(c, http.StatusServiceUnavailable, "权限数据库暂时不可用")
					return
				}
				c.Set("access", access)
				return
			}
			if !errors.Is(lookupErr, thesis.ErrUserNotFound) {
				c.Abort()
				fail(c, http.StatusServiceUnavailable, "账号数据库暂时不可用")
				return
			}
		}
	}
	c.Abort()
	fail(c, http.StatusUnauthorized, "请先登录或重新登录")
}

func requirePersonalPassword(c *gin.Context) {
	if currentAccount(c).MustChangePassword {
		c.Abort()
		fail(c, http.StatusForbidden, "请先更换临时密码")
	}
}

func (a *api) session(c *gin.Context) {
	user := currentAccount(c)
	access := currentAccess(c)
	scope := ""
	if slices.Contains(access.Permissions, thesis.UseAnalysis) {
		scope = access.AgentScope()
	}
	legacy := ""
	if scope != "" && access.CanReadLegacyAgent() {
		legacy = access.LegacyAgentScope()
	}
	ok(c, gin.H{"username": user.Username, "name": user.Name, "mustChangePassword": user.MustChangePassword,
		"permissions": access.Permissions, "accessRevision": access.Revision, "agentScope": scope,
		"legacyTaskScope": legacy, "legacyAgentScope": legacy != "" && legacy == user.LegacyAgentScope})
}

func (a *api) changePassword(c *gin.Context) {
	store, exists := a.accounts.(passwordChanger)
	if !exists {
		fail(c, http.StatusServiceUnavailable, "账号数据库暂时不可用")
		return
	}
	var input struct {
		Password string `json:"password" binding:"required"`
	}
	if accessInput(c, &input) {
		writeAccessResult(c, store.ChangeTemporaryPassword(c.Request.Context(), currentAccount(c), input.Password))
	}
}

func (a *api) updatePersonalName(c *gin.Context) {
	store, exists := a.accounts.(personalNameUpdater)
	if !exists {
		fail(c, http.StatusServiceUnavailable, "账号数据库暂时不可用")
		return
	}
	var input struct {
		Name string `json:"name" binding:"required"`
	}
	if !accessInput(c, &input) {
		return
	}
	updated, err := store.UpdatePersonalName(c.Request.Context(), currentAccount(c), input.Name)
	if err != nil {
		writeAccessResult(c, err)
		return
	}
	ok(c, gin.H{"name": updated})
}

func (a *api) updatePersonalPassword(c *gin.Context) {
	store, exists := a.accounts.(personalPasswordUpdater)
	if !exists {
		fail(c, http.StatusServiceUnavailable, "账号数据库暂时不可用")
		return
	}
	var input struct {
		CurrentPassword string `json:"currentPassword" binding:"required"`
		NewPassword     string `json:"newPassword" binding:"required"`
	}
	if !accessInput(c, &input) {
		return
	}
	user := currentAccount(c)
	nextVersion, err := store.UpdatePersonalPassword(c.Request.Context(), user, input.CurrentPassword, input.NewPassword)
	if err != nil {
		writeAccessResult(c, err)
		return
	}
	token, err := a.signToken(user.Username, nextVersion)
	if err != nil {
		fail(c, http.StatusInternalServerError, "无法签发新会话凭据")
		return
	}
	ok(c, gin.H{"token": token})
}

func (a *api) profile(c *gin.Context) {
	user := currentAccount(c)
	access := currentAccess(c)
	deviceNames := make(map[string]string, len(a.dataset.Devices))
	for _, d := range a.dataset.Devices {
		deviceNames[d.Code] = d.Name
	}
	var catalog []thesis.AccessPermission
	grants := []thesis.ProfileGrant{}
	if store, exists := a.accounts.(profileReader); exists {
		details, err := store.Profile(c.Request.Context(), user.Username)
		if err != nil {
			fail(c, http.StatusServiceUnavailable, "权限数据库暂时不可用")
			return
		}
		catalog = details.Permissions
		grants = details.Grants
		for i := range grants {
			if grants[i].DeviceCode != "" {
				grants[i].DeviceName = deviceNames[grants[i].DeviceCode]
			}
		}
	}
	ok(c, gin.H{
		"username":             user.Username,
		"name":                 user.Name,
		"createdAt":            user.CreatedAt,
		"permissions":          access.Permissions,
		"permissionCatalog":    catalog,
		"grants":               grants,
		"devices":              a.visibleDevices(access, false),
		"totalPlatformDevices": len(a.dataset.Devices),
	})
}

func (a *api) overview(c *gin.Context) {
	a.writeOverview(c, false)
}

func (a *api) writeOverview(c *gin.Context, agent bool) {
	access := currentAccess(c)
	devices := a.visibleDevices(access, agent)
	alerts := a.visibleAlerts(access, agent)
	normal := 0
	sampleCount := 0
	for _, device := range devices {
		if access.Allows(device.Code, thesis.ReadTelemetry) {
			sampleCount += len(a.dataset.History[device.Code])
			if a.vault != nil && device.Code == thesis.ReheatFurnace1Code {
				sampleCount += 288
			}
		}
		if device.Status == "normal" {
			normal++
		}
	}
	ok(c, gin.H{
		"workshop": thesis.Workshop, "start": a.dataset.Start, "end": a.dataset.End,
		"sampleMinutes": int(thesis.SampleInterval.Minutes()), "sampleCount": sampleCount,
		"deviceCount": len(devices), "normalCount": normal, "alertCount": len(alerts),
		"devices": devices, "alerts": a.publicAlerts(alerts),
	})
}

func (a *api) devices(c *gin.Context) {
	ok(c, a.visibleDevices(currentAccess(c), false))
}

func (a *api) history(c *gin.Context) {
	a.writeHistory(c, false)
}

func (a *api) writeHistory(c *gin.Context, agent bool) {
	code := c.Param("code")
	// Keep older replay links usable after the equipment is relabeled.
	switch code {
	case "KILN-01":
		code = thesis.ReheatFurnace1Code
	case "KILN-02":
		code = thesis.ReheatFurnace2Code
	case "FAN-01":
		code = thesis.InducedDraftFanCode
	}
	if _, exists := a.dataset.History[code]; !exists {
		fail(c, http.StatusNotFound, "未找到设备")
		return
	}
	start, end, valid := a.historyBounds(c)
	if !valid {
		return
	}
	if !currentAccess(c).AllowsTelemetry(code, agent) && (a.vault == nil || !a.isVaultWindow(code, start, end)) {
		fail(c, http.StatusForbidden, "当前账号无权读取该设备")
		return
	}
	points, err := a.historyPoints(c, code, start, end)
	if err != nil {
		vaultError(c, err)
		return
	}

	ok(c, points)
}

func (a *api) alerts(c *gin.Context) {
	alerts := a.visibleAlerts(currentAccess(c), false)
	ids := make([]string, len(alerts))
	for i := range alerts {
		ids[i] = alerts[i].ID
	}
	states, valid := a.dispositions(c, ids)
	if !valid {
		return
	}
	for i := range alerts {
		applyDisposition(&alerts[i], states[alerts[i].ID])
	}
	ok(c, a.publicAlerts(alerts))
}

func applyDisposition(alert *thesis.Alert, state thesis.AlertDisposition) {
	alert.DispositionStatus = "unacknowledged"
	if state.Status != "" {
		alert.DispositionStatus, alert.DispositionNote, alert.WorkorderID = state.Status, state.Note, state.WorkorderID
	}
}

func (a *api) alert(c *gin.Context) {
	for _, alert := range a.dataset.Alerts {
		if alert.ID != c.Param("id") {
			continue
		}
		if !currentAccess(c).Allows(alert.DeviceCode, thesis.ReadAlarms) {
			fail(c, http.StatusForbidden, "当前账号无权读取该告警")
			return
		}
		states, valid := a.dispositions(c, []string{alert.ID})
		if !valid {
			return
		}
		applyDisposition(&alert, states[alert.ID])
		ok(c, a.publicAlert(alert))
		return
	}
	fail(c, http.StatusNotFound, "未找到告警")
}

func (a *api) visibleDevices(access thesis.Access, agent bool) []thesis.Device {
	devices := make([]thesis.Device, 0, len(a.dataset.Devices))
	for _, device := range a.dataset.Devices {
		if access.Allows(device.Code, thesis.ReadAssets) && (!agent || access.Allows(device.Code, thesis.UseAnalysis)) {
			scope := access.Devices[device.Code]
			device.Group = &scope.Group
			device.Permissions = scope.Permissions
			devices = append(devices, device)
		}
	}
	return devices
}

func (a *api) visibleAlerts(access thesis.Access, agent bool) []thesis.Alert {
	alerts := make([]thesis.Alert, 0, len(a.dataset.Alerts))
	for _, alert := range a.dataset.Alerts {
		if access.Allows(alert.DeviceCode, thesis.ReadAlarms) && (!agent || access.Allows(alert.DeviceCode, thesis.UseAnalysis)) {
			alerts = append(alerts, alert)
		}
	}
	return alerts
}

func currentAccess(c *gin.Context) thesis.Access {
	return c.MustGet("access").(thesis.Access)
}

func requirePermission(permission string) gin.HandlerFunc {
	return func(c *gin.Context) {
		if !slices.Contains(currentAccess(c).Permissions, permission) {
			c.Abort()
			fail(c, http.StatusForbidden, "当前账号没有此功能权限")
		}
	}
}

func currentAccount(c *gin.Context) account {
	return c.MustGet("account").(account)
}

func ok(c *gin.Context, data any) {
	c.JSON(http.StatusOK, gin.H{"code": http.StatusOK, "message": "成功", "data": data})
}

func fail(c *gin.Context, code int, message string) {
	c.JSON(code, gin.H{"code": code, "message": message, "data": nil})
}

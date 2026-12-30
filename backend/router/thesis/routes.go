// Package thesis registers the isolated workshop replay API.
package thesis

import (
	"bytes"
	"context"
	"errors"
	"net/http"
	"slices"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/golang-jwt/jwt/v4"
	"golang.org/x/crypto/bcrypt"

	"ruitong-new-service/service/thesis"
)

const issuer = "industrial-thesis"

type account = thesis.User

type sessionClaims struct {
	jwt.RegisteredClaims
	CredentialVersion int64  `json:"credentialVersion"`
	TokenType         string `json:"typ,omitempty"`
	RefreshNonce      string `json:"rtid,omitempty"`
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
	live           *thesis.LiveSampling
	mail           *thesis.AlertEmail
	mobileSMS      *thesis.MobileSMS
	sessionStore   loginSessionStore
	telemetryCache *thesis.LiveReadCache
	vault          vaultReader
	evaluation     string
	dataset        thesis.Dataset
	accounts       accountStore
	key            []byte
	delegationKey  []byte
}

// EngineServices are the optional runtime services used by the live platform.
type EngineServices struct {
	Sampling       *thesis.LiveSampling
	Mail           *thesis.AlertEmail
	MobileSMS      *thesis.MobileSMS
	Sessions       *thesis.LoginSessions
	sessionStore   loginSessionStore
	TelemetryCache *thesis.LiveReadCache
}

// NewEngine builds the replay API using persisted platform accounts.
func NewEngine(accounts accountStore, vault vaultReader, services ...EngineServices) (*gin.Engine, error) {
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
	return newEngine(accounts, delegationKey, key, vault, services...)
}

func newEngine(accounts accountStore, delegationKey, key []byte, vault vaultReader, services ...EngineServices) (*gin.Engine, error) {
	dataset := thesis.NewDataset()
	a := api{vault: vault, dataset: dataset, accounts: accounts, key: key, delegationKey: delegationKey}
	if len(services) != 0 {
		a.live, a.mail = services[0].Sampling, services[0].Mail
		if services[0].sessionStore != nil {
			a.sessionStore = services[0].sessionStore
		} else if services[0].Sessions != nil {
			a.sessionStore = services[0].Sessions
		}
		a.telemetryCache = services[0].TelemetryCache
		a.mobileSMS = services[0].MobileSMS
	}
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
	routes.POST("/session/refresh", a.refreshSession)
	routes.DELETE("/session", rejectDelegation, a.logout)
	if a.evaluation == "" {
		routes.POST("/login/sms/code", a.sendLoginSMS)
		routes.POST("/login/sms", a.loginSMS)
		routes.POST("/registration", a.registerAccount)
	}
	routes.POST("/agent/delegate", a.requireSession, requirePermission(thesis.UseAnalysis), a.exchangeDelegation)
	secure := routes.Group("", rejectDelegation, a.requireSession)
	secure.GET("/session", a.session)
	secure.GET("/profile", a.profile)
	if a.evaluation == "" {
		secure.POST("/profile/mobile/code", a.sendBindingSMS)
		secure.PUT("/profile/mobile", a.bindMobile)
	}
	secure.PUT("/profile/name", a.updatePersonalName)
	a.registerAlertEmail(secure)
	secure.GET("/audit-bench/results", requireCapability(thesis.ViewAudit, thesis.ManageAccess), auditBenchResults)
	secure.GET("/audit-bench/results/:kind/:format", requireCapability(thesis.ExportAudit, thesis.ManageAccess), auditBenchDownload)
	secure.GET("/audit-bench/audits", requireCapability(thesis.ViewAudit, thesis.ManageAccess), a.auditLedger)
	secure.GET("/audit-bench/audits/export", requireCapability(thesis.ExportAudit, thesis.ManageAccess), a.exportAudit)
	secure.GET("/security", requireCapability(thesis.ViewSecurity, thesis.ManageAccess), a.security)
	secure.POST("/security/scenarios/:id", requireCapability(thesis.RunSandbox, thesis.ManageAccess), a.securitySandbox)
	secure.GET("/profile/avatar", a.profileAvatar)
	secure.PUT("/profile/avatar", a.updateProfileAvatar)
	secure.PUT("/session/personal-password", a.updatePersonalPassword)
	secure.GET("/line-preview", requirePermission(thesis.ViewLinePreview), a.linePreview)
	secure.GET("/overview", requirePermission(thesis.ReadAssets), a.overview)
	secure.GET("/devices", requirePermission(thesis.ReadAssets), a.devices)
	secure.GET("/devices/:code/history", a.history)
	secure.GET("/devices/:code/recent", a.recentTelemetry)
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
		if a.live != nil {
			secure.GET("/live-sampling", requirePermission(thesis.ManageAccess), a.liveSamplingStatus)
			secure.PUT("/live-sampling", requirePermission(thesis.ManageAccess), a.controlLiveSampling)
		}
		registerActions(secure, agent, &a)
		registerAccessAdministration(secure, accounts, a.dataset.Devices)
		secure.POST("/access/preview", requirePermission(thesis.ManageAccess), a.previewAccess)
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
	issued, err := a.issueDualSession(c.Request.Context(), user.Username, user.CredentialVersion, detectClientType(c))
	if err != nil {
		fail(c, http.StatusServiceUnavailable, "暂时无法创建登录会话")
		return
	}
	a.writeIssuedSession(c, issued)
}

func (a *api) requireSession(c *gin.Context) {
	token, found := strings.CutPrefix(c.GetHeader("Authorization"), "Bearer ")
	if found && token != "" {
		if claims, valid := a.parseSessionJWT(token, tokenTypeAccess); valid {
			user, lookupErr := a.accounts.Find(c.Request.Context(), claims.Subject)
			if lookupErr == nil {
				if claims.CredentialVersion != user.CredentialVersion {
					c.Abort()
					fail(c, http.StatusUnauthorized, "登录凭据已更新，请重新登录")
					return
				}
				if !a.requireActiveLogin(c, claims) {
					return
				}
				c.Set("sessionClaims", claims)
				c.Set("account", user)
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

func (a *api) session(c *gin.Context) {
	user := currentAccount(c)
	access := currentAccess(c)
	scope := ""
	legacy := ""
	if slices.Contains(access.Permissions, thesis.UseAnalysis) {
		scope = access.AgentScope()
		if access.CanReadLegacyAgent() {
			legacy = access.LegacyAgentScope()
		}
	} else if slices.Contains(access.Permissions, thesis.UseGeneralChat) {
		scope = thesis.GeneralChatScope
	}
	ok(c, gin.H{"username": user.Username, "name": user.Name,
		"permissions": access.Permissions, "accessRevision": access.Revision, "agentScope": scope, "granularAccess": access.Granular,
		"legacyTaskScope": legacy, "legacyAgentScope": legacy != "" && legacy == user.LegacyAgentScope})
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
	issued, err := a.issueDualSession(c.Request.Context(), user.Username, nextVersion, detectClientType(c))
	if err != nil {
		fail(c, http.StatusUnauthorized, "密码已更新，请用新密码重新登录")
		return
	}
	a.writeIssuedSession(c, issued)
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
	var mobileMasked string
	var mobileVerified bool
	if store, exists := a.accounts.(profileReader); exists {
		details, err := store.Profile(c.Request.Context(), user.Username)
		if err != nil {
			fail(c, http.StatusServiceUnavailable, "权限数据库暂时不可用")
			return
		}
		catalog = details.Permissions
		grants = details.Grants
		mobileMasked, mobileVerified = details.MobileMasked, details.MobileVerified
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
		"mobileMasked":         mobileMasked,
		"mobileVerified":       mobileVerified,
		"permissions":          access.Permissions,
		"permissionCatalog":    catalog,
		"grants":               grants,
		"devices":              a.visibleDevices(access, false),
		"totalPlatformDevices": len(a.dataset.Devices),
	})
}

// linePreview exposes only the static model catalog. It cannot return live
// readings, sensor definitions, alarm state, timestamps, or device capabilities.
func (a *api) linePreview(c *gin.Context) {
	devices := make([]gin.H, 0, len(a.dataset.Devices))
	for _, device := range a.dataset.Devices {
		devices = append(devices, gin.H{"code": device.Code, "name": device.Name, "type": device.Type, "area": device.Area})
	}
	ok(c, gin.H{"workshop": thesis.Workshop, "devices": devices})
}

func (a *api) overview(c *gin.Context) {
	capability, legacy := thesis.ViewOverview, thesis.ReadAssets
	switch c.Query("surface") {
	case "", "overview":
	case "board":
		capability = thesis.ViewBoard
	case "devices":
		capability = thesis.ViewAssets
	case "trends":
		capability, legacy = thesis.ViewTrends, thesis.ReadTelemetry
	case "replay":
		capability, legacy = thesis.ViewReplay, thesis.ReadTelemetry
	default:
		fail(c, http.StatusBadRequest, "未知的设备视图")
		return
	}
	access := currentAccess(c)
	if !access.Has(capability, legacy) {
		fail(c, http.StatusForbidden, "当前账号无权打开此视图")
		return
	}
	a.writeOverview(c, access.WithCapability(capability, legacy), false)
}

func (a *api) writeOverview(c *gin.Context, access thesis.Access, agent bool) {
	board := !agent && c.Query("surface") == "board"
	devices := a.visibleDevices(access, agent)
	alerts := a.visibleAlerts(access, agent)
	ids := make([]string, len(alerts))
	for i, alert := range alerts {
		ids[i] = alert.ID
	}
	states, valid := a.dispositions(c, ids)
	if !valid {
		return
	}
	for i := range alerts {
		applyDisposition(&alerts[i], states[alerts[i].ID])
	}
	latestUnavailable := false
	if board {
		alerts = slices.DeleteFunc(alerts, func(alert thesis.Alert) bool {
			return alert.DispositionStatus == "resolved"
		})
		var err error
		latestUnavailable, err = a.restoreBoardReadings(c, access, devices)
		if err != nil {
			vaultError(c, err)
			return
		}
	}
	_, end, cadence := a.availableSampling()
	normal := 0
	sampleCount, liveBatches := 0, 0
	if a.live != nil {
		liveBatches = a.live.Snapshot().Batches
	}
	for _, device := range devices {
		if access.Allows(device.Code, thesis.ReadTelemetry) {
			sampleCount += len(a.dataset.History[device.Code]) + liveBatches
			if a.vault != nil && device.Code == thesis.ReheatFurnace1Code {
				sampleCount += 288
			}
		}
		if device.Status == "normal" {
			normal++
		}
	}
	body := gin.H{
		"workshop": thesis.Workshop, "start": a.dataset.Start, "end": end,
		"sampleMinutes": cadence, "sampleCount": sampleCount,
		"deviceCount": len(devices), "normalCount": normal, "alertCount": len(alerts),
		"devices": devices, "alerts": a.publicAlerts(alerts), "replayEnd": a.dataset.End,
	}
	if latestUnavailable {
		body["latestReadUnavailable"] = true
	}
	if a.live != nil {
		first, last := a.live.Bounds()
		if !last.IsZero() {
			body["liveStart"], body["liveEnd"] = first, last
		}
	}
	ok(c, body)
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
	for _, alert := range a.allAlerts() {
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
	var latest []thesis.Device
	if a.live != nil {
		latest = a.live.Snapshot().Devices
	}
	for _, device := range a.dataset.Devices {
		if access.Allows(device.Code, thesis.ReadAssets) && (!agent || access.Allows(device.Code, thesis.UseAnalysis)) {
			scope := access.Devices[device.Code]
			device.Group = &scope.Group
			device.Permissions = scope.Permissions
			if access.Granular && !access.Allows(device.Code, thesis.ViewOverview) && !access.Allows(device.Code, thesis.ViewBoard) &&
				!access.Allows(device.Code, thesis.ViewAssets) && !access.Allows(device.Code, thesis.ReadTelemetry) {
				device.Latest = map[string]float64{}
			}
			for _, update := range latest {
				if update.Code == device.Code {
					device.Status, device.UpdatedAt, device.Latest = update.Status, update.UpdatedAt, map[string]float64{}
					if access.AllowsTelemetry(device.Code, agent) && update.Latest != nil {
						device.Latest = update.Latest
					}
					break
				}
			}
			devices = append(devices, device)
		}
	}
	return devices
}

func (a *api) visibleAlerts(access thesis.Access, agent bool) []thesis.Alert {
	all := a.allAlerts()
	alerts := make([]thesis.Alert, 0, len(all))
	for _, alert := range all {
		if access.Allows(alert.DeviceCode, thesis.ReadAlarms) && (!agent || access.Allows(alert.DeviceCode, thesis.UseAnalysis)) {
			alerts = append(alerts, alert)
		}
	}
	return alerts
}

func currentAccess(c *gin.Context) thesis.Access {
	return c.MustGet("access").(thesis.Access)
}

func requireCapability(capability, legacy string) gin.HandlerFunc {
	return func(c *gin.Context) {
		if !currentAccess(c).Has(capability, legacy) {
			fail(c, http.StatusForbidden, "当前账号无权访问")
			c.Abort()
			return
		}
		c.Next()
	}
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

// Package thesis registers the isolated workshop replay API.
package thesis

import (
	"context"
	"crypto/rand"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/golang-jwt/jwt/v4"
	"golang.org/x/crypto/bcrypt"

	"ruitong-new-service/service/thesis"
)

const (
	issuer       = "industrial-thesis"
	operatorRole = "operator"
	viewerRole   = "viewer"
)

type account = thesis.User

type accountStore interface {
	Find(context.Context, string) (thesis.User, error)
}

type api struct {
	dataset  thesis.Dataset
	accounts accountStore
	key      []byte
}

// NewEngine builds the replay API using persisted platform accounts.
func NewEngine(accounts accountStore) (*gin.Engine, error) {
	key := make([]byte, 32)
	if _, err := rand.Read(key); err != nil {
		return nil, err
	}
	a := api{dataset: thesis.NewDataset(), accounts: accounts, key: key}
	engine := gin.New()
	if err := engine.SetTrustedProxies(nil); err != nil {
		return nil, err
	}
	engine.Use(gin.Recovery())
	routes := engine.Group("/api/thesis")
	routes.Use(func(c *gin.Context) { c.Header("Cache-Control", "no-store") })
	routes.GET("/healthz", func(c *gin.Context) { ok(c, gin.H{"status": "up"}) })
	routes.POST("/login", a.login)
	secure := routes.Group("", a.requireSession)
	secure.GET("/session", a.session)
	secure.GET("/overview", a.overview)
	secure.GET("/devices", a.devices)
	secure.GET("/devices/:code/history", a.history)
	secure.GET("/alerts", a.alerts)
	secure.GET("/alerts/:id", a.alert)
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
	token, err := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.RegisteredClaims{
		Issuer: issuer, Subject: input.Username,
		ExpiresAt: jwt.NewNumericDate(time.Now().Add(8 * time.Hour)),
	}).SignedString(a.key)
	if err != nil {
		fail(c, http.StatusInternalServerError, "无法创建登录会话")
		return
	}
	ok(c, gin.H{"token": token})
}

func (a *api) requireSession(c *gin.Context) {
	token, found := strings.CutPrefix(c.GetHeader("Authorization"), "Bearer ")
	if found && token != "" {
		claims := &jwt.RegisteredClaims{}
		parsed, err := jwt.ParseWithClaims(token, claims, func(*jwt.Token) (any, error) {
			return a.key, nil
		}, jwt.WithValidMethods([]string{jwt.SigningMethodHS256.Alg()}))
		if err == nil && parsed.Valid && claims.ExpiresAt != nil && claims.VerifyIssuer(issuer, true) {
			user, lookupErr := a.accounts.Find(c.Request.Context(), claims.Subject)
			if lookupErr == nil {
				c.Set("account", user)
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
	ok(c, gin.H{"username": user.Username, "role": user.Role, "name": user.Name})
}

func (a *api) overview(c *gin.Context) {
	user := currentAccount(c)
	devices := a.visibleDevices(user)
	alerts := a.visibleAlerts(user)
	normal := 0
	sampleCount := 0
	for _, device := range devices {
		sampleCount += len(a.dataset.History[device.Code])
		if device.Status == "normal" {
			normal++
		}
	}
	ok(c, gin.H{
		"workshop": thesis.Workshop, "start": a.dataset.Start, "end": a.dataset.End,
		"sampleMinutes": int(thesis.SampleInterval.Minutes()), "sampleCount": sampleCount,
		"deviceCount": len(devices), "normalCount": normal, "alertCount": len(alerts),
		"devices": devices, "alerts": alerts,
	})
}

func (a *api) devices(c *gin.Context) {
	ok(c, a.visibleDevices(currentAccount(c)))
}

func (a *api) history(c *gin.Context) {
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
	if !canView(currentAccount(c), code) {
		fail(c, http.StatusForbidden, "当前账号无权读取该设备")
		return
	}
	start, end := a.dataset.Start, a.dataset.End
	for _, bound := range []struct {
		name string
		dest *time.Time
	}{
		{name: "from", dest: &start}, {name: "to", dest: &end},
	} {
		if raw := c.Query(bound.name); raw != "" {
			value, err := time.Parse(time.RFC3339, raw)
			if err != nil {
				fail(c, http.StatusBadRequest, "时间参数必须使用 RFC3339 格式")
				return
			}
			*bound.dest = value
		}
	}
	if start.After(end) {
		fail(c, http.StatusBadRequest, "起始时间必须早于或等于结束时间")
		return
	}
	points := make([]thesis.Point, 0)
	for _, point := range a.dataset.History[code] {
		if !point.Time.Before(start) && !point.Time.After(end) {
			points = append(points, point)
		}
	}
	ok(c, points)
}

func (a *api) alerts(c *gin.Context) {
	ok(c, a.visibleAlerts(currentAccount(c)))
}

func (a *api) alert(c *gin.Context) {
	for _, alert := range a.dataset.Alerts {
		if alert.ID != c.Param("id") {
			continue
		}
		if !canView(currentAccount(c), alert.DeviceCode) {
			fail(c, http.StatusForbidden, "当前账号无权读取该告警")
			return
		}
		ok(c, alert)
		return
	}
	fail(c, http.StatusNotFound, "未找到告警")
}

func (a *api) visibleDevices(user account) []thesis.Device {
	devices := make([]thesis.Device, 0, len(a.dataset.Devices))
	for _, device := range a.dataset.Devices {
		if canView(user, device.Code) {
			devices = append(devices, device)
		}
	}
	return devices
}

func (a *api) visibleAlerts(user account) []thesis.Alert {
	alerts := make([]thesis.Alert, 0, len(a.dataset.Alerts))
	for _, alert := range a.dataset.Alerts {
		if canView(user, alert.DeviceCode) {
			alerts = append(alerts, alert)
		}
	}
	return alerts
}

func canView(user account, code string) bool {
	return user.Role == operatorRole || (user.Role == viewerRole && code == thesis.ReheatFurnace2Code)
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

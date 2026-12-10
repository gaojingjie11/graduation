package thesis

import (
	"errors"
	"net/http"

	"github.com/gin-gonic/gin"

	"ruitong-new-service/service/thesis"
)

func (a *api) registerAlertEmail(routes *gin.RouterGroup) {
	routes.GET("/profile/alert-email", func(c *gin.Context) {
		if a.mail == nil {
			ok(c, thesis.AlertEmailSettings{})
			return
		}
		settings, err := a.mail.Settings(c.Request.Context(), currentAccount(c).Username)
		if err != nil {
			writeEmailResult(c, err)
			return
		}
		ok(c, settings)
	})
	configured := routes.Group("/profile/alert-email", func(c *gin.Context) {
		if a.mail == nil {
			c.Abort()
			writeEmailResult(c, thesis.ErrEmailUnavailable)
		}
	})
	configured.POST("/verification", func(c *gin.Context) {
		var input struct {
			Email string `json:"email" binding:"required"`
		}
		if accessInput(c, &input) {
			writeEmailResult(c, a.mail.BeginBinding(c.Request.Context(), currentAccount(c).Username, input.Email))
		}
	})
	configured.POST("/confirm", func(c *gin.Context) {
		var input struct {
			Code string `json:"code" binding:"required"`
		}
		if accessInput(c, &input) {
			writeEmailResult(c, a.mail.ConfirmBinding(c.Request.Context(), currentAccount(c).Username, input.Code))
		}
	})
	configured.PUT("", func(c *gin.Context) {
		var input struct {
			Enabled *bool `json:"enabled" binding:"required"`
		}
		if accessInput(c, &input) {
			writeEmailResult(c, a.mail.SetEnabled(c.Request.Context(), currentAccount(c).Username, *input.Enabled))
		}
	})
	configured.DELETE("", func(c *gin.Context) {
		writeEmailResult(c, a.mail.Unbind(c.Request.Context(), currentAccount(c).Username))
	})
}

func writeEmailResult(c *gin.Context, err error) {
	switch {
	case err == nil:
		ok(c, gin.H{"saved": true})
	case errors.Is(err, thesis.ErrEmailAddress):
		fail(c, http.StatusBadRequest, "请输入有效的邮箱地址")
	case errors.Is(err, thesis.ErrEmailCooldown):
		fail(c, http.StatusTooManyRequests, "发送过于频繁，请稍后再获取验证码")
	case errors.Is(err, thesis.ErrEmailCode):
		fail(c, http.StatusBadRequest, "验证码无效、已过期或尝试次数已用完")
	case errors.Is(err, thesis.ErrEmailUnbound):
		fail(c, http.StatusConflict, "请先验证邮箱")
	default:
		fail(c, http.StatusServiceUnavailable, "邮件服务暂不可用")
	}
}

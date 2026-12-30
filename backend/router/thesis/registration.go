package thesis

import (
	"context"
	"errors"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
	"ruitong-new-service/service/thesis"
)

func LoadRegistrationCodeKey() ([]byte, error) {
	return loadSigningKey("THESIS_REGISTRATION_CODE_KEY", "registration-code.key")
}

func (a *api) registerAccount(c *gin.Context) {
	store, available := a.accounts.(interface {
		Register(context.Context, thesis.RegistrationInput) error
	})
	if !available {
		fail(c, http.StatusServiceUnavailable, "暂时无法创建账号")
		return
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 4096)
	var input thesis.RegistrationInput
	if err := c.ShouldBindJSON(&input); err != nil {
		fail(c, http.StatusBadRequest, "请填写完整的注册信息")
		return
	}
	input.Mobile = strings.TrimSpace(input.Mobile)
	input.Username = strings.TrimSpace(input.Username)
	switch err := store.Register(c.Request.Context(), input); {
	case err == nil:
		ok(c, gin.H{"username": input.Username})
	case errors.Is(err, thesis.ErrInvalidAccess):
		fail(c, http.StatusBadRequest, "请检查账号、姓名、密码或手机号格式")
	case errors.Is(err, thesis.ErrRegistrationTaken):
		fail(c, http.StatusConflict, "账号或已验证手机号已被使用")
	default:
		fail(c, http.StatusServiceUnavailable, "暂时无法创建账号，请稍后再试")
	}
}

func mobileError(c *gin.Context, err error) {
	switch {
	case errors.Is(err, thesis.ErrInvalidAccess):
		fail(c, http.StatusBadRequest, "请检查账号、手机号或验证码格式")
	case errors.Is(err, thesis.ErrSMSAccountMissing):
		fail(c, http.StatusBadRequest, "账号不存在或手机号未关联账号，请先注册或用密码登录后绑定")
	case errors.Is(err, thesis.ErrMobileMissing):
		fail(c, http.StatusBadRequest, "该账号尚未绑定手机号，请使用密码登录后绑定")
	case errors.Is(err, thesis.ErrMobileUnverified):
		fail(c, http.StatusBadRequest, "手机号尚未验证，请使用密码登录后验证")
	case errors.Is(err, thesis.ErrMobileTaken):
		fail(c, http.StatusConflict, "该手机号已绑定其他用户")
	case errors.Is(err, thesis.ErrSMSRate):
		fail(c, http.StatusTooManyRequests, "发送次数已达上限，请稍后再试")
	case errors.Is(err, thesis.ErrSMSCode):
		fail(c, http.StatusBadRequest, "验证码不正确或已失效")
	case errors.Is(err, thesis.ErrCredentialChanged):
		fail(c, http.StatusConflict, "账号凭据已变化，请重新登录后操作")
	default:
		fail(c, http.StatusServiceUnavailable, "短信服务暂时不可用，请稍后重试")
	}
}

type mobileRequest struct {
	Account string `json:"account"`
	Mobile  string `json:"mobile"`
	Code    string `json:"code"`
}

func (a *api) readMobileRequest(c *gin.Context) (mobileRequest, bool) {
	if a.mobileSMS == nil {
		fail(c, http.StatusServiceUnavailable, "短信服务暂未配置，请联系管理员")
		return mobileRequest{}, false
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 1024)
	var input mobileRequest
	if c.ShouldBindJSON(&input) != nil {
		fail(c, http.StatusBadRequest, "请填写有效信息")
		return input, false
	}
	input.Account = strings.TrimSpace(input.Account)
	input.Mobile = strings.TrimSpace(input.Mobile)
	input.Code = strings.TrimSpace(input.Code)
	return input, true
}

func (a *api) sendLoginSMS(c *gin.Context) {
	input, valid := a.readMobileRequest(c)
	if !valid {
		return
	}
	masked, err := a.mobileSMS.SendLoginCode(c.Request.Context(), input.Account)
	if err != nil {
		mobileError(c, err)
		return
	}
	ok(c, gin.H{"mobileMasked": masked, "retryAfterSeconds": int(thesis.SMSCooldown.Seconds())})
}

func (a *api) loginSMS(c *gin.Context) {
	input, valid := a.readMobileRequest(c)
	if !valid {
		return
	}
	username, version, err := a.mobileSMS.Login(c.Request.Context(), input.Account, input.Code)
	if err != nil {
		mobileError(c, err)
		return
	}
	issued, err := a.issueDualSession(c.Request.Context(), username, version, detectClientType(c))
	if err != nil {
		mobileError(c, err)
		return
	}
	a.writeIssuedSession(c, issued)
}

func (a *api) sendBindingSMS(c *gin.Context) {
	input, valid := a.readMobileRequest(c)
	if !valid {
		return
	}
	if err := a.mobileSMS.SendBindingCode(c.Request.Context(), currentAccount(c), input.Mobile); err != nil {
		mobileError(c, err)
		return
	}
	ok(c, gin.H{"retryAfterSeconds": int(thesis.SMSCooldown.Seconds())})
}

func (a *api) bindMobile(c *gin.Context) {
	input, valid := a.readMobileRequest(c)
	if !valid {
		return
	}
	user := currentAccount(c)
	version, err := a.mobileSMS.Bind(c.Request.Context(), user, input.Mobile, input.Code)
	if err != nil {
		mobileError(c, err)
		return
	}
	issued, err := a.issueDualSession(c.Request.Context(), user.Username, version, detectClientType(c))
	if err != nil {
		fail(c, http.StatusServiceUnavailable, "手机号已验证，请重新登录")
		return
	}
	a.writeIssuedSession(c, issued)
}

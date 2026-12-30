package thesis

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/golang-jwt/jwt/v4"

	"ruitong-new-service/service/thesis"
)

const (
	refreshCookieName = "thesis_rt"
	refreshCookiePath = "/api/thesis/session"
	tokenTypeAccess   = "access"
	tokenTypeRefresh  = "refresh"
	clientHeader      = "X-Client-Type"
)

type loginSessionStore interface {
	Register(ctx context.Context, user string, version int64, id, refreshHash, client string, ttl time.Duration) error
	Rotate(ctx context.Context, user string, version int64, id, presentedHash, nextHash string, grace, ttl time.Duration) (thesis.RefreshOutcome, error)
	Active(ctx context.Context, user string, version int64, id string) (bool, error)
	Revoke(ctx context.Context, user string, version int64, id string) error
}

type issuedSession struct {
	AccessToken      string
	RefreshToken     string
	SessionID        string
	AccessExpiresIn  int
	RefreshExpiresIn int
	Client           string
}

func randomTokenID(bytesLen int) (string, error) {
	nonce := make([]byte, bytesLen)
	if _, err := rand.Read(nonce); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(nonce), nil
}

func detectClientType(c *gin.Context) string {
	switch strings.ToLower(strings.TrimSpace(c.GetHeader(clientHeader))) {
	case "mobile":
		return "mobile"
	case "web":
		return "web"
	default:
		return "legacy"
	}
}

func isHTTPSRequest(c *gin.Context) bool {
	if c.Request.TLS != nil {
		return true
	}
	proto := strings.TrimSpace(strings.Split(c.GetHeader("X-Forwarded-Proto"), ",")[0])
	return strings.EqualFold(proto, "https")
}

func setRefreshCookie(c *gin.Context, token string, maxAge int) {
	c.SetSameSite(http.SameSiteLaxMode)
	c.SetCookie(refreshCookieName, token, maxAge, refreshCookiePath, "", isHTTPSRequest(c), true)
}

func clearRefreshCookie(c *gin.Context) {
	c.SetSameSite(http.SameSiteLaxMode)
	c.SetCookie(refreshCookieName, "", -1, refreshCookiePath, "", isHTTPSRequest(c), true)
}

func (a *api) signAccessJWT(username string, version int64, sid string, ttl time.Duration) (string, error) {
	return jwt.NewWithClaims(jwt.SigningMethodHS256, sessionClaims{
		RegisteredClaims: jwt.RegisteredClaims{
			Issuer: issuer, Subject: username, ID: sid,
			ExpiresAt: jwt.NewNumericDate(time.Now().Add(ttl)),
		},
		CredentialVersion: version,
		TokenType:         tokenTypeAccess,
	}).SignedString(a.key)
}

func (a *api) signRefreshJWT(username string, version int64, sid string) (string, error) {
	nonce, err := randomTokenID(24)
	if err != nil {
		return "", err
	}
	return jwt.NewWithClaims(jwt.SigningMethodHS256, sessionClaims{
		RegisteredClaims: jwt.RegisteredClaims{
			Issuer: issuer, Subject: username, ID: sid,
			ExpiresAt: jwt.NewNumericDate(time.Now().Add(thesis.RefreshTokenTTL)),
		},
		CredentialVersion: version,
		TokenType:         tokenTypeRefresh,
		RefreshNonce:      nonce,
	}).SignedString(a.key)
}

func (a *api) parseSessionJWT(raw string, expectedType string) (*sessionClaims, bool) {
	if raw == "" {
		return nil, false
	}
	claims := &sessionClaims{}
	parsed, err := jwt.ParseWithClaims(raw, claims, func(*jwt.Token) (any, error) {
		return a.key, nil
	}, jwt.WithValidMethods([]string{jwt.SigningMethodHS256.Alg()}))
	if err != nil || !parsed.Valid || claims.ExpiresAt == nil || len(claims.Audience) != 0 || !claims.VerifyIssuer(issuer, true) {
		return nil, false
	}
	switch expectedType {
	case tokenTypeAccess:
		if claims.TokenType != "" && claims.TokenType != tokenTypeAccess {
			return nil, false
		}
	case tokenTypeRefresh:
		if claims.TokenType != tokenTypeRefresh || claims.ID == "" {
			return nil, false
		}
	}
	return claims, true
}

func (a *api) signToken(username string, version int64) (string, error) {
	issued, err := a.issueDualSession(context.Background(), username, version, "legacy")
	if err != nil {
		return "", err
	}
	return issued.AccessToken, nil
}

func (a *api) issueSession(ctx context.Context, username string, version int64) (string, error) {
	issued, err := a.issueDualSession(ctx, username, version, "legacy")
	if err != nil {
		return "", err
	}
	return issued.AccessToken, nil
}

func (a *api) issueDualSession(ctx context.Context, username string, version int64, client string) (issuedSession, error) {
	sid, err := randomTokenID(24)
	if err != nil {
		return issuedSession{}, err
	}
	// Dual-token clients use short 30m access tokens backed by a 7d sliding refresh token.
	// Legacy clients (e.g. older Android APK without X-Client-Type) retain the 8h access TTL.
	accessTTL := thesis.AccessTokenTTL
	if client == "legacy" {
		accessTTL = thesis.LoginSessionTTL
	}
	accessToken, err := a.signAccessJWT(username, version, sid, accessTTL)
	if err != nil {
		return issuedSession{}, err
	}
	refreshToken, err := a.signRefreshJWT(username, version, sid)
	if err != nil {
		return issuedSession{}, err
	}
	if a.sessionStore != nil {
		if err := a.sessionStore.Register(ctx, username, version, sid, sha256Text(refreshToken), client, thesis.RefreshTokenTTL); err != nil {
			return issuedSession{}, err
		}
	}
	return issuedSession{
		AccessToken:      accessToken,
		RefreshToken:     refreshToken,
		SessionID:        sid,
		AccessExpiresIn:  int(accessTTL.Seconds()),
		RefreshExpiresIn: int(thesis.RefreshTokenTTL.Seconds()),
		Client:           client,
	}, nil
}

func (a *api) writeIssuedSession(c *gin.Context, issued issuedSession) {
	payload := gin.H{
		"token":     issued.AccessToken,
		"expiresIn": issued.AccessExpiresIn,
	}
	if issued.Client == "mobile" {
		payload["refreshToken"] = issued.RefreshToken
		payload["refreshExpiresIn"] = issued.RefreshExpiresIn
	} else {
		setRefreshCookie(c, issued.RefreshToken, issued.RefreshExpiresIn)
	}
	ok(c, payload)
}

func (a *api) requireActiveLogin(c *gin.Context, claims *sessionClaims) bool {
	if a.sessionStore == nil {
		return true
	}
	active, err := a.sessionStore.Active(c.Request.Context(), claims.Subject, claims.CredentialVersion, claims.ID)
	if err != nil {
		c.Abort()
		fail(c, http.StatusServiceUnavailable, "登录会话暂时无法校验")
		return false
	}
	if !active {
		c.Abort()
		fail(c, http.StatusUnauthorized, "此登录会话已结束，请重新登录")
	}
	return active
}

func (a *api) readRefreshToken(c *gin.Context) (token string, viaCookie bool) {
	var body struct {
		RefreshToken string `json:"refreshToken"`
	}
	if c.Request.Body != nil {
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 4096)
		if err := c.ShouldBindJSON(&body); err != nil && !errors.Is(err, io.EOF) {
			// Ignore empty/non-JSON bodies when falling back to cookie.
		}
	}
	if strings.TrimSpace(body.RefreshToken) != "" {
		return strings.TrimSpace(body.RefreshToken), false
	}
	if headerToken := strings.TrimSpace(c.GetHeader("X-Refresh-Token")); headerToken != "" {
		return headerToken, false
	}
	cookie, err := c.Cookie(refreshCookieName)
	if err != nil || strings.TrimSpace(cookie) == "" {
		return "", false
	}
	return strings.TrimSpace(cookie), true
}

func (a *api) refreshSession(c *gin.Context) {
	client := detectClientType(c)
	rawToken, viaCookie := a.readRefreshToken(c)
	if viaCookie && strings.EqualFold(c.GetHeader("Sec-Fetch-Site"), "cross-site") {
		fail(c, http.StatusForbidden, "跨站刷新请求已被拒绝")
		return
	}
	if rawToken == "" {
		if viaCookie || client != "mobile" {
			clearRefreshCookie(c)
		}
		fail(c, http.StatusUnauthorized, "登录状态已失效，请重新登录")
		return
	}
	claims, valid := a.parseSessionJWT(rawToken, tokenTypeRefresh)
	if !valid {
		if viaCookie || client != "mobile" {
			clearRefreshCookie(c)
		}
		fail(c, http.StatusUnauthorized, "登录状态已失效，请重新登录")
		return
	}
	user, err := a.accounts.Find(c.Request.Context(), claims.Subject)
	if err != nil {
		if errors.Is(err, thesis.ErrUserNotFound) {
			if viaCookie || client != "mobile" {
				clearRefreshCookie(c)
			}
			fail(c, http.StatusUnauthorized, "账号不可用，请重新登录")
			return
		}
		fail(c, http.StatusServiceUnavailable, "账号数据库暂时不可用")
		return
	}
	if user.CredentialVersion != claims.CredentialVersion {
		if viaCookie || client != "mobile" {
			clearRefreshCookie(c)
		}
		fail(c, http.StatusUnauthorized, "登录凭据已更新，请重新登录")
		return
	}

	nextRefresh, err := a.signRefreshJWT(user.Username, user.CredentialVersion, claims.ID)
	if err != nil {
		fail(c, http.StatusServiceUnavailable, "暂时无法刷新登录会话")
		return
	}
	outcome := thesis.RefreshRotated
	if a.sessionStore != nil {
		outcome, err = a.sessionStore.Rotate(
			c.Request.Context(), user.Username, user.CredentialVersion, claims.ID,
			sha256Text(rawToken), sha256Text(nextRefresh),
			thesis.RefreshGraceWindow, thesis.RefreshTokenTTL,
		)
		if err != nil {
			fail(c, http.StatusServiceUnavailable, "登录会话暂时无法刷新")
			return
		}
		if outcome == thesis.RefreshMissing || outcome == thesis.RefreshReused {
			if viaCookie || client != "mobile" {
				clearRefreshCookie(c)
			}
			if outcome == thesis.RefreshReused {
				fail(c, http.StatusUnauthorized, "检测到会话凭据异常复用，请重新登录")
				return
			}
			fail(c, http.StatusUnauthorized, "此登录会话已结束，请重新登录")
			return
		}
	}

	// Keep the exact same session ID (claims.ID) so active Agent delegations remain valid.
	accessToken, err := a.signAccessJWT(user.Username, user.CredentialVersion, claims.ID, thesis.AccessTokenTTL)
	if err != nil {
		fail(c, http.StatusServiceUnavailable, "暂时无法签发访问凭据")
		return
	}
	payload := gin.H{
		"token":     accessToken,
		"expiresIn": int(thesis.AccessTokenTTL.Seconds()),
	}
	if outcome == thesis.RefreshRotated {
		if client == "mobile" && !viaCookie {
			payload["refreshToken"] = nextRefresh
			payload["refreshExpiresIn"] = int(thesis.RefreshTokenTTL.Seconds())
		} else {
			setRefreshCookie(c, nextRefresh, int(thesis.RefreshTokenTTL.Seconds()))
		}
	}
	// On RefreshGrace (concurrent tab retry within 15s), return a fresh accessToken
	// without overwriting the newer refresh token already stored by the winning request.
	ok(c, payload)
}

func (a *api) logout(c *gin.Context) {
	var claims *sessionClaims
	if rawAccess, found := strings.CutPrefix(c.GetHeader("Authorization"), "Bearer "); found && rawAccess != "" {
		if parsed, ok := a.parseSessionJWT(rawAccess, tokenTypeAccess); ok {
			claims = parsed
		}
	}
	if claims == nil {
		rawRefresh, viaCookie := a.readRefreshToken(c)
		if viaCookie && strings.EqualFold(c.GetHeader("Sec-Fetch-Site"), "cross-site") {
			fail(c, http.StatusForbidden, "跨站请求已被拒绝")
			return
		}
		if parsed, ok := a.parseSessionJWT(rawRefresh, tokenTypeRefresh); ok {
			claims = parsed
		}
	}
	clearRefreshCookie(c)
	if claims == nil {
		fail(c, http.StatusUnauthorized, "请先登录或重新登录")
		return
	}
	if a.sessionStore != nil {
		if err := a.sessionStore.Revoke(c.Request.Context(), claims.Subject, claims.CredentialVersion, claims.ID); err != nil {
			fail(c, http.StatusServiceUnavailable, "暂时无法结束登录会话")
			return
		}
	}
	ok(c, gin.H{"ended": true})
}

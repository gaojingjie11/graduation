package thesis

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"net/http"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/golang-jwt/jwt/v4"

	"ruitong-new-service/service/thesis"
)

func (a *api) signToken(username string, version int64) (string, error) {
	return a.issueSession(context.Background(), username, version)
}

func (a *api) issueSession(ctx context.Context, username string, version int64) (string, error) {
	var nonce [24]byte
	if _, err := rand.Read(nonce[:]); err != nil {
		return "", err
	}
	id := base64.RawURLEncoding.EncodeToString(nonce[:])
	token, err := jwt.NewWithClaims(jwt.SigningMethodHS256, sessionClaims{
		RegisteredClaims: jwt.RegisteredClaims{
			Issuer: issuer, Subject: username, ID: id,
			ExpiresAt: jwt.NewNumericDate(time.Now().Add(thesis.LoginSessionTTL)),
		},
		CredentialVersion: version,
	}).SignedString(a.key)
	if err != nil {
		return "", err
	}
	if a.sessions != nil {
		if err := a.sessions.Register(ctx, username, version, id); err != nil {
			return "", err
		}
	}
	return token, nil
}

func (a *api) requireActiveLogin(c *gin.Context, claims *sessionClaims) bool {
	if a.sessions == nil {
		return true
	}
	active, err := a.sessions.Active(c.Request.Context(), claims.Subject, claims.CredentialVersion, claims.ID)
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

func (a *api) logout(c *gin.Context) {
	if a.sessions != nil {
		claims := c.MustGet("sessionClaims").(*sessionClaims)
		if err := a.sessions.Revoke(c.Request.Context(), claims.Subject, claims.CredentialVersion, claims.ID); err != nil {
			fail(c, http.StatusServiceUnavailable, "暂时无法结束登录会话")
			return
		}
	}
	ok(c, gin.H{"ended": true})
}

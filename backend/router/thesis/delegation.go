package thesis

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/golang-jwt/jwt/v4"

	"ruitong-new-service/service/thesis"
)

const (
	delegationHeader   = "X-Agent-Delegation"
	delegatedAudience  = "thesis-agent"
	delegationLifetime = 5 * time.Minute
)

var taskIdentifier = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)

type delegationAssertion struct {
	LeaseEpoch  int64  `json:"leaseEpoch,omitempty"`
	Username    string `json:"username"`
	TaskID      string `json:"taskId"`
	Role        string `json:"agentRole"`
	Expires     int64  `json:"exp"`
	SessionHash string `json:"sessionHash"`
}

type delegatedClaims struct {
	sessionClaims
	TaskID        string `json:"taskId"`
	Role          string `json:"agentRole"`
	AssertionHash string `json:"assertionHash"`
	Scope         string `json:"scope"`
}

func sha256Text(value string) string {
	hash := sha256.Sum256([]byte(value))
	return hex.EncodeToString(hash[:])
}

// LoadDelegationKey loads the service-only signing key or creates it once outside the worktree.
func LoadDelegationKey() ([]byte, error) {
	return loadSigningKey("THESIS_DELEGATION_KEY", "delegation.key")
}

// LoadEmailVerificationKey loads the independent, persistent key used to authenticate verification codes.
func LoadEmailVerificationKey() ([]byte, error) {
	return loadSigningKey("THESIS_EMAIL_VERIFICATION_KEY", "email-verification.key")
}

// LoadTelemetryCacheKey loads the independent key used to seal cached telemetry results.
func LoadTelemetryCacheKey() ([]byte, error) {
	return loadSigningKey("THESIS_TELEMETRY_CACHE_KEY", "telemetry-cache.key")
}

func loadSigningKey(envName, filename string) ([]byte, error) {
	if value := os.Getenv(envName); value != "" {
		return decodeSigningKey(value)
	}
	path := os.Getenv(envName + "_FILE")
	if path == "" {
		home, err := os.UserHomeDir()
		if err != nil {
			return nil, err
		}
		path = filepath.Join(home, ".local", "state", "industrial-thesis", filename)
	}
	read := func() ([]byte, error) {
		info, err := os.Lstat(path)
		if err != nil {
			return nil, err
		}
		if !info.Mode().IsRegular() || info.Mode().Perm()&0077 != 0 {
			return nil, errors.New("signing key must be a private regular file")
		}
		raw, err := os.ReadFile(path)
		if err != nil {
			return nil, err
		}
		return decodeSigningKey(strings.TrimSpace(string(raw)))
	}
	if key, err := read(); !errors.Is(err, os.ErrNotExist) {
		return key, err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		return nil, err
	}
	key := make([]byte, 32)
	if _, err := rand.Read(key); err != nil {
		return nil, err
	}
	file, err := os.CreateTemp(filepath.Dir(path), ".signing-key-*")
	if err != nil {
		return nil, err
	}
	defer os.Remove(file.Name())
	_, writeErr := file.WriteString(base64.RawURLEncoding.EncodeToString(key) + "\n")
	closeErr := file.Close()
	if err := errors.Join(writeErr, closeErr); err != nil {
		return nil, err
	}
	if err := os.Link(file.Name(), path); err != nil && !errors.Is(err, os.ErrExist) {
		return nil, err
	}
	return read()
}

func decodeSigningKey(value string) ([]byte, error) {
	key, err := base64.RawURLEncoding.DecodeString(value)
	if err != nil || len(key) != 32 {
		return nil, errors.New("signing key must encode 32 random bytes as unpadded base64url")
	}
	return key, nil
}

func (a *api) assertion(raw string, now time.Time) (delegationAssertion, error) {
	var spec delegationAssertion
	body, signature, ok := strings.Cut(raw, ".")
	if !ok || len(raw) > 2048 {
		return spec, errors.New("invalid assertion format")
	}
	mac := hmac.New(sha256.New, a.delegationKey)
	_, _ = mac.Write([]byte(body))
	sig, err := base64.RawURLEncoding.DecodeString(signature)
	if err != nil || !hmac.Equal(sig, mac.Sum(nil)) {
		return spec, errors.New("invalid assertion signature")
	}
	message, err := base64.RawURLEncoding.DecodeString(body)
	if err != nil || json.Unmarshal(message, &spec) != nil {
		return spec, errors.New("invalid assertion data")
	}
	if spec.LeaseEpoch < 0 || spec.Username == "" || !taskIdentifier.MatchString(spec.TaskID) ||
		!slices.Contains([]string{"coordinator", "data", "maintenance"}, spec.Role) ||
		spec.Expires <= now.Unix() || spec.Expires > now.Add(delegationLifetime).Unix() {
		return spec, errors.New("invalid assertion claims")
	}
	return spec, nil
}

// A delegated JWT remains non-interactive even if its assertion header is removed.
func rejectDelegation(c *gin.Context) {
	if len(c.Request.Header.Values(delegationHeader)) != 0 {
		c.Abort()
		fail(c, http.StatusForbidden, "此接口仅接受用户会话")
	}
}

type activeTaskStore interface {
	AgentTaskActive(context.Context, string, string, string, int64) (bool, error)
}

func (a *api) requireActiveTask(c *gin.Context, spec delegationAssertion, scope string) bool {
	store, ok := a.accounts.(activeTaskStore)
	if !ok {
		fail(c, http.StatusServiceUnavailable, "暂时无法校验委派任务")
		return false
	}
	active, err := store.AgentTaskActive(c.Request.Context(), spec.TaskID, spec.Username, scope, spec.LeaseEpoch)
	if err != nil {
		fail(c, http.StatusServiceUnavailable, "暂时无法校验委派任务")
		return false
	}
	if !active {
		fail(c, http.StatusForbidden, "委派任务已结束或归属不符")
		return false
	}
	return true
}

func (a *api) exchangeDelegation(c *gin.Context) {
	now := time.Now()
	raw := c.GetHeader(delegationHeader)
	spec, err := a.assertion(raw, now)
	user := currentAccount(c)
	if err != nil || spec.Username != user.Username || spec.SessionHash != sha256Text(c.GetHeader("Authorization")) {
		fail(c, http.StatusForbidden, "委派断言无效")
		return
	}
	access := currentAccess(c)
	if !a.requireActiveTask(c, spec, access.AgentScope()) {
		return
	}
	claims := delegatedClaims{
		sessionClaims: sessionClaims{
			RegisteredClaims: jwt.RegisteredClaims{Issuer: issuer, Subject: user.Username,
				ID: c.MustGet("sessionClaims").(*sessionClaims).ID, Audience: jwt.ClaimStrings{delegatedAudience}, ExpiresAt: jwt.NewNumericDate(time.Unix(spec.Expires, 0))},
			CredentialVersion: user.CredentialVersion,
		},
		TaskID: spec.TaskID, Role: spec.Role, AssertionHash: sha256Text(raw), Scope: access.AgentScope(),
	}
	token, err := jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString(a.key)
	if err != nil {
		fail(c, http.StatusInternalServerError, "无法签发委派凭据")
		return
	}
	ok(c, gin.H{"token": token})
}

func (a *api) requireDelegation(c *gin.Context) {
	raw := c.GetHeader(delegationHeader)
	spec, assertionErr := a.assertion(raw, time.Now())
	token, bearer := strings.CutPrefix(c.GetHeader("Authorization"), "Bearer ")
	claims := &delegatedClaims{}
	parsed, err := jwt.ParseWithClaims(token, claims, func(*jwt.Token) (any, error) {
		return a.key, nil
	}, jwt.WithValidMethods([]string{jwt.SigningMethodHS256.Alg()}))
	if !bearer || assertionErr != nil || err != nil || !parsed.Valid ||
		claims.ExpiresAt == nil || !claims.VerifyAudience(delegatedAudience, true) || !claims.VerifyIssuer(issuer, true) ||
		claims.Subject != spec.Username || claims.TaskID != spec.TaskID || claims.Role != spec.Role || claims.AssertionHash != sha256Text(raw) {
		c.Abort()
		fail(c, http.StatusForbidden, "需要有效的智能体委派凭据")
		return
	}
	user, err := a.accounts.Find(c.Request.Context(), claims.Subject)
	if errors.Is(err, thesis.ErrUserNotFound) || (err == nil && user.CredentialVersion != claims.CredentialVersion) {
		c.Abort()
		fail(c, http.StatusUnauthorized, "委派会话已失效")
		return
	}
	if err != nil {
		c.Abort()
		fail(c, http.StatusServiceUnavailable, "账号数据库暂时不可用")
		return
	}
	if !a.requireActiveLogin(c, &claims.sessionClaims) {
		return
	}
	access, err := a.accounts.ResolveAccess(c.Request.Context(), user.Username)
	if err != nil {
		c.Abort()
		fail(c, http.StatusServiceUnavailable, "权限数据库暂时不可用")
		return
	}
	if !slices.Contains(access.Permissions, thesis.UseAnalysis) || access.AgentScope() != claims.Scope {
		c.Abort()
		fail(c, http.StatusForbidden, "委派授权范围已变更")
		return
	}
	if !a.requireActiveTask(c, spec, claims.Scope) {
		c.Abort()
		return
	}
	c.Set("account", user)
	c.Set("access", access)
	c.Set("delegation", spec)
}

func agentRole(roles ...string) gin.HandlerFunc {
	return func(c *gin.Context) {
		spec := c.MustGet("delegation").(delegationAssertion)
		if !slices.Contains(roles, spec.Role) {
			c.Abort()
			fail(c, http.StatusForbidden, fmt.Sprintf("%s 智能体无权调用此接口", spec.Role))
		}
	}
}

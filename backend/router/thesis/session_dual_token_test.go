package thesis

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"golang.org/x/crypto/bcrypt"

	data "ruitong-new-service/service/thesis"
)

type memorySessionEntry struct {
	id         string
	rtHash     string
	prevHash   string
	rotatedAt  time.Time
	expiresAt  time.Time
	lastSeenAt int64
	client     string
}

type memoryLoginSessions struct {
	mu    sync.Mutex
	now   time.Time
	seq   int64
	users map[string]map[string]*memorySessionEntry
}

func newMemoryLoginSessions() *memoryLoginSessions {
	return &memoryLoginSessions{
		now:   time.Now(),
		users: make(map[string]map[string]*memorySessionEntry),
	}
}

func (m *memoryLoginSessions) advance(d time.Duration) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.now = m.now.Add(d)
}

func (m *memoryLoginSessions) scopeKey(user string, version int64) string {
	return fmt.Sprintf("%s:%d", user, version)
}

func (m *memoryLoginSessions) nextSeq() int64 {
	m.seq++
	return m.seq
}

func (m *memoryLoginSessions) Register(_ context.Context, user string, version int64, id, refreshHash, client string, ttl time.Duration) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	scope := m.scopeKey(user, version)
	bucket := m.users[scope]
	if bucket == nil {
		bucket = make(map[string]*memorySessionEntry)
		m.users[scope] = bucket
	}
	for sid, entry := range bucket {
		if !m.now.Before(entry.expiresAt) {
			delete(bucket, sid)
		}
	}
	bucket[id] = &memorySessionEntry{
		id:         id,
		rtHash:     refreshHash,
		rotatedAt:  m.now,
		expiresAt:  m.now.Add(ttl),
		lastSeenAt: m.nextSeq(),
		client:     client,
	}
	for len(bucket) > data.LoginSessionLimit {
		var oldestID string
		var oldestSeq int64
		for sid, entry := range bucket {
			if oldestID == "" || entry.lastSeenAt < oldestSeq {
				oldestID = sid
				oldestSeq = entry.lastSeenAt
			}
		}
		delete(bucket, oldestID)
	}
	return nil
}

func (m *memoryLoginSessions) Rotate(_ context.Context, user string, version int64, id, presentedHash, nextHash string, grace, ttl time.Duration) (data.RefreshOutcome, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	bucket := m.users[m.scopeKey(user, version)]
	if bucket == nil {
		return data.RefreshMissing, nil
	}
	entry, exists := bucket[id]
	if !exists || !m.now.Before(entry.expiresAt) {
		delete(bucket, id)
		return data.RefreshMissing, nil
	}
	if entry.rtHash != "" && entry.rtHash == presentedHash {
		entry.prevHash = entry.rtHash
		entry.rtHash = nextHash
		entry.rotatedAt = m.now
		entry.expiresAt = m.now.Add(ttl)
		entry.lastSeenAt = m.nextSeq()
		return data.RefreshRotated, nil
	}
	if entry.prevHash != "" && entry.prevHash == presentedHash {
		if m.now.Sub(entry.rotatedAt) <= grace {
			entry.expiresAt = m.now.Add(ttl)
			entry.lastSeenAt = m.nextSeq()
			return data.RefreshGrace, nil
		}
		delete(bucket, id)
		return data.RefreshReused, nil
	}
	delete(bucket, id)
	return data.RefreshReused, nil
}

func (m *memoryLoginSessions) Active(_ context.Context, user string, version int64, id string) (bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	bucket := m.users[m.scopeKey(user, version)]
	if bucket == nil {
		return false, nil
	}
	entry, exists := bucket[id]
	if !exists || !m.now.Before(entry.expiresAt) {
		delete(bucket, id)
		return false, nil
	}
	return true, nil
}

func (m *memoryLoginSessions) Revoke(_ context.Context, user string, version int64, id string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if bucket := m.users[m.scopeKey(user, version)]; bucket != nil {
		delete(bucket, id)
	}
	return nil
}

type loginEnvelope struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
	Data    struct {
		Token            string `json:"token"`
		ExpiresIn        int    `json:"expiresIn"`
		RefreshToken     string `json:"refreshToken"`
		RefreshExpiresIn int    `json:"refreshExpiresIn"`
	} `json:"data"`
}

type dualTokenAccounts struct {
	*mutablePasswordAccounts
}

func (dualTokenAccounts) AgentTaskActive(context.Context, string, string, string, int64) (bool, error) {
	return true, nil
}

func newDualTokenTestFixture(t *testing.T) (*gin.Engine, *mutablePasswordAccounts, *memoryLoginSessions, string, string) {
	t.Helper()
	gin.SetMode(gin.TestMode)
	const (
		username = "dual-tester"
		password = "dual-password-123"
	)
	hash, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.MinCost)
	if err != nil {
		t.Fatal(err)
	}
	accounts := &mutablePasswordAccounts{
		user: data.User{
			Username:          username,
			Name:              "双令牌测试员",
			PasswordHash:      hash,
			CredentialVersion: 1,
		},
		access: data.Access{
			Permissions: []string{data.ReadAssets, data.UseAnalysis},
			Revision:    1,
		},
	}
	sessions := newMemoryLoginSessions()
	engine, err := newEngine(dualTokenAccounts{mutablePasswordAccounts: accounts}, testKey, bytes.Repeat([]byte("s"), 32),
		nil, EngineServices{sessionStore: sessions})
	if err != nil {
		t.Fatal(err)
	}
	return engine, accounts, sessions, username, password
}

func performLogin(t *testing.T, engine *gin.Engine, username, password, clientType string, https bool) (*httptest.ResponseRecorder, loginEnvelope, *http.Cookie) {
	t.Helper()
	req := httptest.NewRequest(http.MethodPost, "/api/thesis/login",
		strings.NewReader(fmt.Sprintf(`{"username":%q,"password":%q}`, username, password)))
	req.Header.Set("Content-Type", "application/json")
	if clientType != "" {
		req.Header.Set(clientHeader, clientType)
	}
	if https {
		req.Header.Set("X-Forwarded-Proto", "https")
	}
	res := httptest.NewRecorder()
	engine.ServeHTTP(res, req)
	var env loginEnvelope
	if err := json.Unmarshal(res.Body.Bytes(), &env); err != nil {
		t.Fatalf("unmarshal login response: %v (%s)", err, res.Body.String())
	}
	var rtCookie *http.Cookie
	for _, cookie := range res.Result().Cookies() {
		if cookie.Name == refreshCookieName {
			rtCookie = cookie
		}
	}
	return res, env, rtCookie
}

func TestDualTokenClientModesAndCookieFlags(t *testing.T) {
	engine, _, _, username, password := newDualTokenTestFixture(t)

	// 1. Web client over HTTPS gets 30m access token + HttpOnly Secure SameSite=Lax cookie, no refreshToken in JSON.
	res, webEnv, webCookie := performLogin(t, engine, username, password, "web", true)
	if res.Code != http.StatusOK {
		t.Fatalf("web login status %d: %s", res.Code, res.Body.String())
	}
	if webEnv.Data.ExpiresIn != int(data.AccessTokenTTL.Seconds()) {
		t.Fatalf("web access expiresIn = %d, want %d", webEnv.Data.ExpiresIn, int(data.AccessTokenTTL.Seconds()))
	}
	if webEnv.Data.RefreshToken != "" {
		t.Fatalf("web login must not expose refreshToken in JSON body")
	}
	if webCookie == nil || webCookie.Value == "" {
		t.Fatalf("web login missing %s cookie", refreshCookieName)
	}
	if !webCookie.HttpOnly || !webCookie.Secure || webCookie.SameSite != http.SameSiteLaxMode || webCookie.Path != refreshCookiePath {
		t.Fatalf("unexpected web cookie attributes: %+v", webCookie)
	}

	// 2. Refresh token must be rejected if sent as Bearer token to protected APIs.
	if got := scopedRequest(engine, http.MethodGet, "/session", webCookie.Value, "").Code; got != http.StatusUnauthorized {
		t.Fatalf("refresh token accepted on /session: status %d", got)
	}

	// 3. Mobile client gets 30m access token + 7d refreshToken in JSON, and NO cookie.
	res, mobEnv, mobCookie := performLogin(t, engine, username, password, "mobile", true)
	if res.Code != http.StatusOK {
		t.Fatalf("mobile login status %d", res.Code)
	}
	if mobEnv.Data.ExpiresIn != int(data.AccessTokenTTL.Seconds()) || mobEnv.Data.RefreshToken == "" || mobEnv.Data.RefreshExpiresIn != int(data.RefreshTokenTTL.Seconds()) {
		t.Fatalf("unexpected mobile login envelope: %+v", mobEnv.Data)
	}
	if mobCookie != nil {
		t.Fatalf("mobile login should not set browser cookie")
	}

	// 4. Legacy client (no X-Client-Type) preserves 8h access TTL for backwards compatibility.
	res, legEnv, _ := performLogin(t, engine, username, password, "", false)
	if res.Code != http.StatusOK || legEnv.Data.ExpiresIn != int(data.LoginSessionTTL.Seconds()) {
		t.Fatalf("legacy login status=%d expiresIn=%d", res.Code, legEnv.Data.ExpiresIn)
	}
}

func TestDualTokenRefreshRotationGraceReplayAndDelegationStability(t *testing.T) {
	engine, _, sessions, username, password := newDualTokenTestFixture(t)

	_, env1, rtCookie1 := performLogin(t, engine, username, password, "web", false)
	if rtCookie1 == nil {
		t.Fatal("missing initial refresh cookie")
	}

	// Mint an Agent delegation token BEFORE refresh.
	delegatedToken, assertion := testDelegation(t, engine, env1.Data.Token, username, "coordinator")

	// Cross-site cookie refresh must be rejected with 403.
	csReq := httptest.NewRequest(http.MethodPost, "/api/thesis/session/refresh", nil)
	csReq.Header.Set(clientHeader, "web")
	csReq.Header.Set("Sec-Fetch-Site", "cross-site")
	csReq.AddCookie(rtCookie1)
	csRes := httptest.NewRecorder()
	engine.ServeHTTP(csRes, csReq)
	if csRes.Code != http.StatusForbidden {
		t.Fatalf("cross-site cookie refresh status = %d, want 403", csRes.Code)
	}

	// Normal web refresh rotates the cookie and returns a new access token.
	refReq1 := httptest.NewRequest(http.MethodPost, "/api/thesis/session/refresh", nil)
	refReq1.Header.Set(clientHeader, "web")
	refReq1.AddCookie(rtCookie1)
	refRes1 := httptest.NewRecorder()
	engine.ServeHTTP(refRes1, refReq1)
	if refRes1.Code != http.StatusOK {
		t.Fatalf("refresh 1 failed: %d %s", refRes1.Code, refRes1.Body.String())
	}
	var refEnv1 loginEnvelope
	_ = json.Unmarshal(refRes1.Body.Bytes(), &refEnv1)
	var rtCookie2 *http.Cookie
	for _, c := range refRes1.Result().Cookies() {
		if c.Name == refreshCookieName {
			rtCookie2 = c
		}
	}
	if rtCookie2 == nil || rtCookie2.Value == "" || rtCookie2.Value == rtCookie1.Value {
		t.Fatalf("refresh 1 did not rotate refresh cookie")
	}

	// Delegation minted BEFORE refresh must STILL work after refresh (sid preserved).
	agentRes := scopedRequest(engine, http.MethodGet, "/agent/catalog", delegatedToken, assertion)
	if agentRes.Code != http.StatusOK {
		t.Fatalf("pre-refresh delegation broke after refresh: %d %s", agentRes.Code, agentRes.Body.String())
	}

	// Concurrent tab retry with old cookie within 15s grace succeeds WITHOUT overwriting Set-Cookie.
	sessions.advance(5 * time.Second)
	graceReq := httptest.NewRequest(http.MethodPost, "/api/thesis/session/refresh", nil)
	graceReq.Header.Set(clientHeader, "web")
	graceReq.AddCookie(rtCookie1)
	graceRes := httptest.NewRecorder()
	engine.ServeHTTP(graceRes, graceReq)
	if graceRes.Code != http.StatusOK {
		t.Fatalf("grace window refresh failed: %d %s", graceRes.Code, graceRes.Body.String())
	}
	if len(graceRes.Result().Cookies()) != 0 {
		t.Fatalf("grace window refresh must not emit Set-Cookie (got %d)", len(graceRes.Result().Cookies()))
	}

	// Replay of old cookie AFTER 15s grace window triggers reuse detection and kills the session.
	sessions.advance(20 * time.Second)
	replayReq := httptest.NewRequest(http.MethodPost, "/api/thesis/session/refresh", nil)
	replayReq.Header.Set(clientHeader, "web")
	replayReq.AddCookie(rtCookie1)
	replayRes := httptest.NewRecorder()
	engine.ServeHTTP(replayRes, replayReq)
	if replayRes.Code != http.StatusUnauthorized {
		t.Fatalf("late replay status = %d, want 401", replayRes.Code)
	}

	// Both the newer access token and the newer refresh cookie are now revoked.
	if got := scopedRequest(engine, http.MethodGet, "/session", refEnv1.Data.Token, "").Code; got != http.StatusUnauthorized {
		t.Fatalf("access token still valid after reuse detection: %d", got)
	}
	afterReplayReq := httptest.NewRequest(http.MethodPost, "/api/thesis/session/refresh", nil)
	afterReplayReq.Header.Set(clientHeader, "web")
	afterReplayReq.AddCookie(rtCookie2)
	afterReplayRes := httptest.NewRecorder()
	engine.ServeHTTP(afterReplayRes, afterReplayReq)
	if afterReplayRes.Code != http.StatusUnauthorized {
		t.Fatalf("newer refresh token still valid after reuse detection: %d", afterReplayRes.Code)
	}
}

func TestDualTokenLRUEvictionSlidingTTLAndLogout(t *testing.T) {
	engine, accounts, sessions, username, password := newDualTokenTestFixture(t)

	// Login 3 mobile devices: A, B, C.
	_, devA, _ := performLogin(t, engine, username, password, "mobile", false)
	_, devB, _ := performLogin(t, engine, username, password, "mobile", false)
	_, devC, _ := performLogin(t, engine, username, password, "mobile", false)

	// Advance 6 days and refresh device A -> slides A's TTL and makes A most-recently-active.
	sessions.advance(6 * 24 * time.Hour)
	refA := httptest.NewRequest(http.MethodPost, "/api/thesis/session/refresh",
		strings.NewReader(fmt.Sprintf(`{"refreshToken":%q}`, devA.Data.RefreshToken)))
	refA.Header.Set("Content-Type", "application/json")
	refA.Header.Set(clientHeader, "mobile")
	refARes := httptest.NewRecorder()
	engine.ServeHTTP(refARes, refA)
	if refARes.Code != http.StatusOK {
		t.Fatalf("device A refresh failed: %d %s", refARes.Code, refARes.Body.String())
	}
	var refreshedA loginEnvelope
	_ = json.Unmarshal(refARes.Body.Bytes(), &refreshedA)
	if refreshedA.Data.RefreshToken == "" || refreshedA.Data.RefreshToken == devA.Data.RefreshToken {
		t.Fatalf("mobile refresh did not rotate refreshToken")
	}

	// Login device D -> LRU should evict B (least recently active), keeping A, C, D alive!
	_, devD, _ := performLogin(t, engine, username, password, "mobile", false)

	if got := scopedRequest(engine, http.MethodGet, "/session", devB.Data.Token, "").Code; got != http.StatusUnauthorized {
		t.Fatalf("device B (LRU) should be evicted, got %d", got)
	}
	for label, token := range map[string]string{
		"A": refreshedA.Data.Token,
		"C": devC.Data.Token,
		"D": devD.Data.Token,
	} {
		if got := scopedRequest(engine, http.MethodGet, "/session", token, "").Code; got != http.StatusOK {
			t.Fatalf("device %s should remain active, got %d", label, got)
		}
	}

	// Logout device D via X-Refresh-Token header alone (simulating Android logout with expired access token).
	logoutReq := httptest.NewRequest(http.MethodDelete, "/api/thesis/session", nil)
	logoutReq.Header.Set("X-Refresh-Token", devD.Data.RefreshToken)
	logoutReq.Header.Set(clientHeader, "mobile")
	logoutRes := httptest.NewRecorder()
	engine.ServeHTTP(logoutRes, logoutReq)
	if logoutRes.Code != http.StatusOK {
		t.Fatalf("logout via refresh header failed: %d %s", logoutRes.Code, logoutRes.Body.String())
	}
	if got := scopedRequest(engine, http.MethodGet, "/session", devD.Data.Token, "").Code; got != http.StatusUnauthorized {
		t.Fatalf("device D still active after logout: %d", got)
	}

	// Ancestor refresh token replay (R0 -> R1 -> R2, then replay R0) must revoke the session.
	_, devE, _ := performLogin(t, engine, username, password, "mobile", false)
	rotateMobile := func(rt string) (*httptest.ResponseRecorder, loginEnvelope) {
		req := httptest.NewRequest(http.MethodPost, "/api/thesis/session/refresh",
			strings.NewReader(fmt.Sprintf(`{"refreshToken":%q}`, rt)))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set(clientHeader, "mobile")
		rec := httptest.NewRecorder()
		engine.ServeHTTP(rec, req)
		var env loginEnvelope
		_ = json.Unmarshal(rec.Body.Bytes(), &env)
		return rec, env
	}
	resR1, envR1 := rotateMobile(devE.Data.RefreshToken)
	if resR1.Code != http.StatusOK || envR1.Data.RefreshToken == "" {
		t.Fatalf("R0->R1 failed: %d", resR1.Code)
	}
	resR2, envR2 := rotateMobile(envR1.Data.RefreshToken)
	if resR2.Code != http.StatusOK || envR2.Data.RefreshToken == "" {
		t.Fatalf("R1->R2 failed: %d", resR2.Code)
	}
	// Replay R0 (ancestor 2 rotations behind): must be rejected and kill the session.
	replayR0, _ := rotateMobile(devE.Data.RefreshToken)
	if replayR0.Code != http.StatusUnauthorized {
		t.Fatalf("ancestor R0 replay status = %d, want 401", replayR0.Code)
	}
	if got := scopedRequest(engine, http.MethodGet, "/session", envR2.Data.Token, "").Code; got != http.StatusUnauthorized {
		t.Fatalf("latest access token survived ancestor replay: %d", got)
	}

	// Password change increments CredentialVersion -> invalidates device A's refresh token immediately.
	accounts.user.CredentialVersion++
	staleRefresh := httptest.NewRequest(http.MethodPost, "/api/thesis/session/refresh",
		strings.NewReader(fmt.Sprintf(`{"refreshToken":%q}`, refreshedA.Data.RefreshToken)))
	staleRefresh.Header.Set("Content-Type", "application/json")
	staleRefresh.Header.Set(clientHeader, "mobile")
	staleRes := httptest.NewRecorder()
	engine.ServeHTTP(staleRes, staleRefresh)
	if staleRes.Code != http.StatusUnauthorized {
		t.Fatalf("refresh token survived password change: %d", staleRes.Code)
	}

	// Sanity check: web logout via cookie clears the cookie and revokes the session.
	_, webEnv, webCookie := performLogin(t, engine, username, password, "web", false)
	webLogout := httptest.NewRequest(http.MethodDelete, "/api/thesis/session", nil)
	webLogout.AddCookie(webCookie)
	webLogoutRes := httptest.NewRecorder()
	engine.ServeHTTP(webLogoutRes, webLogout)
	if webLogoutRes.Code != http.StatusOK {
		t.Fatalf("web cookie logout failed: %d", webLogoutRes.Code)
	}
	cleared := slices.ContainsFunc(webLogoutRes.Result().Cookies(), func(c *http.Cookie) bool {
		return c.Name == refreshCookieName && c.MaxAge < 0
	})
	if !cleared {
		t.Fatalf("web logout did not clear %s cookie", refreshCookieName)
	}
	if got := scopedRequest(engine, http.MethodGet, "/session", webEnv.Data.Token, "").Code; got != http.StatusUnauthorized {
		t.Fatalf("web session still active after cookie logout: %d", got)
	}
}

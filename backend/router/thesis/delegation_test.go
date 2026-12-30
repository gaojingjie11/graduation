package thesis

import (
	"bytes"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/golang-jwt/jwt/v4"

	data "ruitong-new-service/service/thesis"
)

var testKey = bytes.Repeat([]byte("t"), 32)

func testEngine(store accountStore) (*gin.Engine, error) {
	return newEngine(store, testKey, bytes.Repeat([]byte("s"), 32), nil)
}

func scopedRequest(engine *gin.Engine, method, path, token, assertion string) *httptest.ResponseRecorder {
	request := httptest.NewRequest(method, "/api/thesis"+path, nil)
	request.Header.Set("Authorization", "Bearer "+token)
	if assertion != "" {
		request.Header.Set(delegationHeader, assertion)
	}
	result := httptest.NewRecorder()
	engine.ServeHTTP(result, request)
	return result
}

func testDelegation(t *testing.T, engine *gin.Engine, userToken, user, role string) (string, string) {
	t.Helper()
	return testDelegationAtEpoch(t, engine, userToken, user, role, 0)
}

func testDelegationAtEpoch(t *testing.T, engine *gin.Engine, userToken, user, role string, epoch int64) (string, string) {
	t.Helper()
	payload, err := json.Marshal(delegationAssertion{LeaseEpoch: epoch, Username: user, Role: role, Expires: time.Now().Add(2 * time.Minute).Unix(),
		TaskID: "26d41bed-3553-42a0-969a-60b2bddc4747", SessionHash: sha256Text("Bearer " + userToken)})
	if err != nil {
		t.Fatal(err)
	}
	body := base64.RawURLEncoding.EncodeToString(payload)
	mac := hmac.New(sha256.New, testKey)
	_, _ = mac.Write([]byte(body))
	assertion := body + "." + base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
	res := scopedRequest(engine, http.MethodPost, "/agent/delegate", userToken, assertion)
	var result struct{ Data struct{ Token string } }
	if err = json.Unmarshal(res.Body.Bytes(), &result); err != nil || res.Code != http.StatusOK || result.Data.Token == "" {
		t.Fatalf("delegation status %d: %s", res.Code, res.Body.String())
	}
	return result.Data.Token, assertion
}

func TestSessionKeySurvivesEngineRestart(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("THESIS_DELEGATION_KEY", base64.RawURLEncoding.EncodeToString(testKey))
	t.Setenv("THESIS_SESSION_KEY", "")
	path := filepath.Join(dir, "session.key")
	t.Setenv("THESIS_SESSION_KEY_FILE", path)
	store := testAccounts{"member": data.User{Username: "member"}}
	_, err := NewEngine(store, nil)
	if err != nil {
		t.Fatal(err)
	}
	key, err := loadSigningKey("THESIS_SESSION_KEY", "session.key")
	if err != nil {
		t.Fatal(err)
	}
	token, err := jwt.NewWithClaims(jwt.SigningMethodHS256, sessionClaims{RegisteredClaims: jwt.RegisteredClaims{
		Subject: "member", Issuer: issuer, ExpiresAt: jwt.NewNumericDate(time.Now().Add(time.Minute)),
	}}).SignedString(key)
	if err != nil {
		t.Fatal(err)
	}
	second, err := NewEngine(store, nil)
	if err != nil {
		t.Fatal(err)
	}
	if got := scopedRequest(second, http.MethodGet, "/session", token, "").Code; got != http.StatusOK {
		t.Fatalf("session after restart: %d", got)
	}
	if err := os.Chmod(path, 0644); err != nil {
		t.Fatal(err)
	}
	if _, err := NewEngine(store, nil); err == nil {
		t.Fatal("accepted world-readable key")
	}
	t.Setenv("THESIS_SESSION_KEY", base64.RawURLEncoding.EncodeToString(testKey))
	if _, err := NewEngine(store, nil); err == nil {
		t.Fatal("accepted shared signing keys")
	}
}

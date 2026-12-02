package thesis

import (
	"bytes"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
)

var testKey = bytes.Repeat([]byte("t"), 32)

func testEngine(store accountStore) (*gin.Engine, error) { return newEngine(store, testKey) }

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
	payload, err := json.Marshal(delegationAssertion{Username: user, Role: role, Expires: time.Now().Add(2 * time.Minute).Unix(),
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

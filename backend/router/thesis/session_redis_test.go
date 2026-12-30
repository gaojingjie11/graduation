package thesis

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"golang.org/x/crypto/bcrypt"

	data "ruitong-new-service/service/thesis"
)

func TestRedisSessionRotationAndLogout(t *testing.T) {
	addr := os.Getenv("THESIS_TEST_REDIS_ADDR")
	if addr == "" {
		t.Skip("set THESIS_TEST_REDIS_ADDR to exercise real Redis session rotation")
	}
	t.Setenv("THESIS_REDIS_ADDR", addr)
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	sessions, err := data.OpenLoginSessions(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer sessions.Close()
	const password = "session-test-password"
	hash, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.MinCost)
	if err != nil {
		t.Fatal(err)
	}
	user := fmt.Sprintf("session-test-%d", time.Now().UnixNano())
	store := &mutablePasswordAccounts{user: data.User{
		Username: user, PasswordHash: hash, CredentialVersion: 1,
	}}
	engine, err := newEngine(store, bytes.Repeat([]byte("d"), 32), bytes.Repeat([]byte("s"), 32),
		nil, EngineServices{Sessions: sessions})
	if err != nil {
		t.Fatal(err)
	}
	var tokens []string
	for range 4 {
		request := httptest.NewRequest(http.MethodPost, "/api/thesis/login",
			strings.NewReader(fmt.Sprintf(`{"username":%q,"password":%q}`, user, password)))
		request.Header.Set("Content-Type", "application/json")
		response := httptest.NewRecorder()
		engine.ServeHTTP(response, request)
		var body struct{ Data struct{ Token string } }
		if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil || response.Code != http.StatusOK || body.Data.Token == "" {
			t.Fatalf("login status %d", response.Code)
		}
		tokens = append(tokens, body.Data.Token)
	}
	if got := scopedRequest(engine, http.MethodGet, "/session", tokens[0], "").Code; got != http.StatusUnauthorized {
		t.Fatalf("first session status %d", got)
	}
	for _, token := range tokens[1:] {
		if got := scopedRequest(engine, http.MethodGet, "/session", token, "").Code; got != http.StatusOK {
			t.Fatalf("retained session status %d", got)
		}
	}
	if got := scopedRequest(engine, http.MethodDelete, "/session", tokens[3], "").Code; got != http.StatusOK {
		t.Fatalf("logout status %d", got)
	}
	if got := scopedRequest(engine, http.MethodGet, "/session", tokens[3], "").Code; got != http.StatusUnauthorized {
		t.Fatalf("revoked session status %d", got)
	}
	if got := scopedRequest(engine, http.MethodGet, "/profile/alert-email", "", "").Code; got != http.StatusUnauthorized {
		t.Fatalf("anonymous email settings status %d", got)
	}
	if got := scopedRequest(engine, http.MethodGet, "/profile/alert-email", tokens[2], "").Code; got != http.StatusOK {
		t.Fatalf("authorized email settings status %d", got)
	}

	// Verify real Redis dual-token refresh rotation + LRU eviction.
	mobileLogin := func() (string, string) {
		req := httptest.NewRequest(http.MethodPost, "/api/thesis/login",
			strings.NewReader(fmt.Sprintf(`{"username":%q,"password":%q}`, user, password)))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set(clientHeader, "mobile")
		rec := httptest.NewRecorder()
		engine.ServeHTTP(rec, req)
		var body loginEnvelope
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil || rec.Code != http.StatusOK || body.Data.RefreshToken == "" {
			t.Fatalf("mobile login status %d: %s", rec.Code, rec.Body.String())
		}
		return body.Data.Token, body.Data.RefreshToken
	}
	tokA, rtA := mobileLogin()
	tokB, _ := mobileLogin()
	tokC, _ := mobileLogin()
	refReq := httptest.NewRequest(http.MethodPost, "/api/thesis/session/refresh",
		strings.NewReader(fmt.Sprintf(`{"refreshToken":%q}`, rtA)))
	refReq.Header.Set("Content-Type", "application/json")
	refReq.Header.Set(clientHeader, "mobile")
	refRec := httptest.NewRecorder()
	engine.ServeHTTP(refRec, refReq)
	if refRec.Code != http.StatusOK {
		t.Fatalf("redis refresh status %d: %s", refRec.Code, refRec.Body.String())
	}
	tokD, _ := mobileLogin()
	if got := scopedRequest(engine, http.MethodGet, "/session", tokB, "").Code; got != http.StatusUnauthorized {
		t.Fatalf("redis LRU should evict B, got %d", got)
	}
	for _, kept := range []string{tokA, tokC, tokD} {
		if got := scopedRequest(engine, http.MethodGet, "/session", kept, "").Code; got != http.StatusOK {
			t.Fatalf("redis LRU should retain refreshed/newer session, got %d", got)
		}
	}
}

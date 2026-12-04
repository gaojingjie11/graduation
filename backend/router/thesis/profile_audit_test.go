package thesis

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/gin-gonic/gin"
	"golang.org/x/crypto/bcrypt"

	data "ruitong-new-service/service/thesis"
)

type profileAuditTestStore struct {
	testAccounts
	audits []data.VaultAuditView
}

func (s *profileAuditTestStore) ResolveAccess(_ context.Context, username string) (data.Access, error) {
	if username == "admin" {
		return data.Access{
			Revision:    1,
			Permissions: []string{data.ManageAccess, data.ReadAssets},
		}, nil
	}
	return s.testAccounts.ResolveAccess(context.Background(), username)
}

func (s *profileAuditTestStore) UpdatePersonalName(_ context.Context, user data.User, name string) (string, error) {
	trimmed := strings.TrimSpace(name)
	if trimmed == "" || utf8.RuneCountInString(trimmed) > 50 {
		return "", data.ErrInvalidAccess
	}
	existing, ok := s.testAccounts[user.Username]
	if !ok {
		return "", data.ErrUserNotFound
	}
	existing.Name = trimmed
	s.testAccounts[user.Username] = existing
	return trimmed, nil
}

func (s *profileAuditTestStore) ListVaultAudits(_ context.Context, _ data.VaultAuditFilter, limit int) ([]data.VaultAuditView, error) {
	if limit > len(s.audits) {
		return s.audits, nil
	}
	return s.audits[:limit], nil
}

func (s *profileAuditTestStore) ListVaultAuditsPage(_ context.Context, _ data.VaultAuditFilter, page, pageSize int) ([]data.VaultAuditView, int64, error) {
	total := int64(len(s.audits))
	start := (page - 1) * pageSize
	if start >= len(s.audits) {
		return []data.VaultAuditView{}, total, nil
	}
	end := min(start+pageSize, len(s.audits))
	return s.audits[start:end], total, nil
}

func TestPersonalNameUpdateAndAuditPagination(t *testing.T) {
	gin.SetMode(gin.TestMode)
	hash, err := bcrypt.GenerateFromPassword([]byte("admin-secret-pw"), bcrypt.MinCost)
	if err != nil {
		t.Fatal(err)
	}
	audits := make([]data.VaultAuditView, 25)
	for i := range audits {
		audits[i] = data.VaultAuditView{
			ID:         int64(25 - i),
			Username:   "admin",
			Name:       "管理员",
			Actor:      "human",
			Scheme:     data.LatticeVaultScheme,
			Decision:   "ALLOW",
			ResourceID: "telemetry:RHF-01:2026-11-08",
			Kind:       "telemetry",
			HandlerMS:  12.5,
			CreatedAt:  time.Date(2026, 12, 4, 12, 0, i, 0, time.UTC),
		}
	}
	store := &profileAuditTestStore{
		testAccounts: testAccounts{
			"admin": data.User{Username: "admin", Name: "管理员", PasswordHash: hash},
		},
		audits: audits,
	}
	engine, err := newEngine(store, []byte("test-delegation-key-32-bytes-long!"), []byte("test-session-key-32-bytes-long!!"), nil)
	if err != nil {
		t.Fatal(err)
	}

	loginRec := httptest.NewRecorder()
	loginReq := httptest.NewRequest(http.MethodPost, "/api/thesis/login", strings.NewReader(`{"username":"admin","password":"admin-secret-pw"}`))
	loginReq.Header.Set("Content-Type", "application/json")
	engine.ServeHTTP(loginRec, loginReq)
	if loginRec.Code != http.StatusOK {
		t.Fatalf("login status = %d", loginRec.Code)
	}
	var loginPayload struct {
		Data struct {
			Token string `json:"token"`
		} `json:"data"`
	}
	if err := json.Unmarshal(loginRec.Body.Bytes(), &loginPayload); err != nil {
		t.Fatal(err)
	}
	authHeader := "Bearer " + loginPayload.Data.Token

	// 1. Update display name succeeds and persists to session.
	nameRec := httptest.NewRecorder()
	nameReq := httptest.NewRequest(http.MethodPut, "/api/thesis/profile/name", strings.NewReader(`{"name":"  高工  "}`))
	nameReq.Header.Set("Authorization", authHeader)
	nameReq.Header.Set("Content-Type", "application/json")
	engine.ServeHTTP(nameRec, nameReq)
	if nameRec.Code != http.StatusOK {
		t.Fatalf("update name status = %d, body = %s", nameRec.Code, nameRec.Body.String())
	}
	if store.testAccounts["admin"].Name != "高工" {
		t.Fatalf("persisted name = %q, want %q", store.testAccounts["admin"].Name, "高工")
	}

	// 2. Blank name is rejected with 400.
	badNameRec := httptest.NewRecorder()
	badNameReq := httptest.NewRequest(http.MethodPut, "/api/thesis/profile/name", strings.NewReader(`{"name":"   "}`))
	badNameReq.Header.Set("Authorization", authHeader)
	badNameReq.Header.Set("Content-Type", "application/json")
	engine.ServeHTTP(badNameRec, badNameReq)
	if badNameRec.Code != http.StatusBadRequest {
		t.Fatalf("blank name status = %d, want 400", badNameRec.Code)
	}

	// 3. Audit pagination returns page 2 of 3 with total=25.
	auditRec := httptest.NewRecorder()
	auditReq := httptest.NewRequest(http.MethodGet, "/api/thesis/audit-bench/audits?page=2&pageSize=10", nil)
	auditReq.Header.Set("Authorization", authHeader)
	engine.ServeHTTP(auditRec, auditReq)
	if auditRec.Code != http.StatusOK {
		t.Fatalf("audit page status = %d, body = %s", auditRec.Code, auditRec.Body.String())
	}
	var auditPayload struct {
		Data struct {
			Entries    []data.VaultAuditView `json:"entries"`
			Total      int64                 `json:"total"`
			Page       int                   `json:"page"`
			PageSize   int                   `json:"pageSize"`
			TotalPages int                   `json:"totalPages"`
			NextBefore int64                 `json:"nextBefore"`
		} `json:"data"`
	}
	if err := json.Unmarshal(auditRec.Body.Bytes(), &auditPayload); err != nil {
		t.Fatal(err)
	}
	if auditPayload.Data.Total != 25 || auditPayload.Data.Page != 2 || auditPayload.Data.PageSize != 10 || auditPayload.Data.TotalPages != 3 {
		t.Fatalf("unexpected pagination meta: %+v", auditPayload.Data)
	}
	if len(auditPayload.Data.Entries) != 10 || auditPayload.Data.Entries[0].ID != 15 || auditPayload.Data.NextBefore != 6 {
		t.Fatalf("unexpected page 2 entries: len=%d first=%d next=%d", len(auditPayload.Data.Entries), auditPayload.Data.Entries[0].ID, auditPayload.Data.NextBefore)
	}

	// 4. Invalid pageSize is rejected with 400.
	badPageRec := httptest.NewRecorder()
	badPageReq := httptest.NewRequest(http.MethodGet, "/api/thesis/audit-bench/audits?page=1&pageSize=999", nil)
	badPageReq.Header.Set("Authorization", authHeader)
	engine.ServeHTTP(badPageRec, badPageReq)
	if badPageRec.Code != http.StatusBadRequest {
		t.Fatalf("invalid pageSize status = %d, want 400", badPageRec.Code)
	}
}

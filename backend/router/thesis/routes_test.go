package thesis

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"golang.org/x/crypto/bcrypt"
	data "ruitong-new-service/service/thesis"
)

func TestReplayCountsRespectAccountPermissions(t *testing.T) {
	gin.SetMode(gin.TestMode)
	users := testAccounts{}
	for _, role := range []string{"operator", "viewer"} {
		hash, err := bcrypt.GenerateFromPassword([]byte("test-"+role+"-password"), bcrypt.MinCost)
		if err != nil {
			t.Fatal(err)
		}
		users[role] = data.User{Username: role, Role: role, Name: role, PasswordHash: hash}
	}
	engine, err := NewEngine(users)
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		account       string
		password      string
		devices       int
		samples       int
		alerts        int
		coolingStatus int
	}{
		{account: "operator", password: "test-operator-password", devices: 8, samples: 16128, alerts: 7, coolingStatus: http.StatusOK},
		{account: "viewer", password: "test-viewer-password", devices: 1, samples: 2016, alerts: 0, coolingStatus: http.StatusForbidden},
	} {
		t.Run(tc.account, func(t *testing.T) {
			login := httptest.NewRecorder()
			body := strings.NewReader(`{"username":"` + tc.account + `","password":"` + tc.password + `"}`)
			request := httptest.NewRequest(http.MethodPost, "/api/thesis/login", body)
			request.Header.Set("Content-Type", "application/json")
			engine.ServeHTTP(login, request)
			if login.Code != http.StatusOK {
				t.Fatalf("login status = %d, want 200", login.Code)
			}
			var session struct {
				Data struct {
					Token string `json:"token"`
				} `json:"data"`
			}
			if err := json.Unmarshal(login.Body.Bytes(), &session); err != nil {
				t.Fatal(err)
			}

			sessionResponse := httptest.NewRecorder()
			sessionRequest := httptest.NewRequest(http.MethodGet, "/api/thesis/session", nil)
			sessionRequest.Header.Set("Authorization", "Bearer "+session.Data.Token)
			engine.ServeHTTP(sessionResponse, sessionRequest)
			var identity struct{ Data struct{ Username string } }
			if err := json.Unmarshal(sessionResponse.Body.Bytes(), &identity); err != nil {
				t.Fatal(err)
			}
			if identity.Data.Username != tc.account {
				t.Fatalf("session username = %q, want %q", identity.Data.Username, tc.account)
			}
			overview := httptest.NewRecorder()
			request = httptest.NewRequest(http.MethodGet, "/api/thesis/overview", nil)
			request.Header.Set("Authorization", "Bearer "+session.Data.Token)
			engine.ServeHTTP(overview, request)
			if overview.Code != http.StatusOK {
				t.Fatalf("overview status = %d, want 200", overview.Code)
			}
			var summary struct {
				Data struct {
					Devices int `json:"deviceCount"`
					Samples int `json:"sampleCount"`
					Alerts  int `json:"alertCount"`
				} `json:"data"`
			}
			if err := json.Unmarshal(overview.Body.Bytes(), &summary); err != nil {
				t.Fatal(err)
			}
			if summary.Data.Devices != tc.devices || summary.Data.Samples != tc.samples || summary.Data.Alerts != tc.alerts {
				t.Fatalf("got summary %+v, want %d devices, %d samples, %d alerts", summary.Data, tc.devices, tc.samples, tc.alerts)
			}
			history := httptest.NewRecorder()
			request = httptest.NewRequest(http.MethodGet, "/api/thesis/devices/CLP-01/history", nil)
			request.Header.Set("Authorization", "Bearer "+session.Data.Token)
			engine.ServeHTTP(history, request)
			if history.Code != tc.coolingStatus {
				t.Fatalf("cooling history status = %d, want %d", history.Code, tc.coolingStatus)
			}
		})
	}
}

type testAccounts map[string]data.User

func (a testAccounts) Find(_ context.Context, username string) (data.User, error) {
	user, found := a[username]
	if !found {
		return data.User{}, data.ErrUserNotFound
	}
	return user, nil
}

func TestLoginRejectsInvalidCredentialsAndDatabaseFailure(t *testing.T) {
	hash, err := bcrypt.GenerateFromPassword([]byte("test-admin-password"), bcrypt.MinCost)
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		name   string
		store  accountStore
		body   string
		status int
	}{
		{name: "wrong password", store: testAccounts{"admin": {Username: "admin", Role: "operator", PasswordHash: hash}}, body: `{"username":"admin","password":"incorrect"}`, status: http.StatusUnauthorized},
		{name: "unknown user", store: testAccounts{}, body: `{"username":"admin","password":"test-admin-password"}`, status: http.StatusUnauthorized},
		{name: "database unavailable", store: failingAccounts{}, body: `{"username":"admin","password":"test-admin-password"}`, status: http.StatusServiceUnavailable},
	} {
		t.Run(tc.name, func(t *testing.T) {
			engine, err := NewEngine(tc.store)
			if err != nil {
				t.Fatal(err)
			}
			request := httptest.NewRequest(http.MethodPost, "/api/thesis/login", strings.NewReader(tc.body))
			request.Header.Set("Content-Type", "application/json")
			response := httptest.NewRecorder()
			engine.ServeHTTP(response, request)
			if response.Code != tc.status {
				t.Fatalf("got status %d, want %d", response.Code, tc.status)
			}
		})
	}
}

type failingAccounts struct{}

func (failingAccounts) Find(context.Context, string) (data.User, error) {
	return data.User{}, errors.New("database unavailable")
}

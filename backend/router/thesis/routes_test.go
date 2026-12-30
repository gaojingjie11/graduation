package thesis

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"slices"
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
		users[role] = data.User{Username: role, Name: role, PasswordHash: hash}
	}
	engine, err := testEngine(users)
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		account       string
		password      string
		devices       int
		samples       int
		alerts        int
		historyStatus int
	}{
		{account: "operator", password: "test-operator-password", devices: 10, samples: 20160, alerts: 7, historyStatus: http.StatusOK},
		{account: "viewer", password: "test-viewer-password", devices: 1, samples: 2016, alerts: 0, historyStatus: http.StatusForbidden},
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
					Devices int           `json:"deviceCount"`
					Samples int           `json:"sampleCount"`
					Alerts  int           `json:"alertCount"`
					Items   []data.Device `json:"devices"`
				} `json:"data"`
			}
			if err := json.Unmarshal(overview.Body.Bytes(), &summary); err != nil {
				t.Fatal(err)
			}
			if summary.Data.Devices != tc.devices || summary.Data.Samples != tc.samples || summary.Data.Alerts != tc.alerts {
				t.Fatalf("got summary %+v, want %d devices, %d samples, %d alerts", summary.Data, tc.devices, tc.samples, tc.alerts)
			}
			for _, device := range summary.Data.Items {
				for _, metric := range device.Metrics {
					if metric.Threshold == nil && metric.Direction != "" {
						t.Errorf("%s/%s: direction without threshold", device.Code, metric.Key)
					}
					if metric.Threshold != nil && metric.Direction != data.AboveThreshold && metric.Direction != data.BelowThreshold {
						t.Errorf("%s/%s: threshold direction = %q, want above or below", device.Code, metric.Key, metric.Direction)
					}
					if device.Code == data.ReheatFurnace2Code && metric.Key == "temperature" && metric.Direction != data.AboveThreshold {
						t.Errorf("%s/temperature: direction = %q, want above even with no historical alarm", device.Code, metric.Direction)
					}
				}
			}
			for _, code := range []string{"CLP-01", "HPP-01", "HYD-01"} {
				history := httptest.NewRecorder()
				request = httptest.NewRequest(http.MethodGet, "/api/thesis/devices/"+code+"/history", nil)
				request.Header.Set("Authorization", "Bearer "+session.Data.Token)
				engine.ServeHTTP(history, request)
				if history.Code != tc.historyStatus {
					t.Errorf("%s history status = %d, want %d", code, history.Code, tc.historyStatus)
				}
			}
		})
	}
}

type testAccounts map[string]data.User

func (testAccounts) AgentTaskActive(context.Context, string, string, string, int64) (bool, error) {
	return true, nil
}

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
		{name: "wrong password", store: testAccounts{"admin": {Username: "admin", PasswordHash: hash}}, body: `{"username":"admin","password":"incorrect"}`, status: http.StatusUnauthorized},
		{name: "unknown user", store: testAccounts{}, body: `{"username":"admin","password":"test-admin-password"}`, status: http.StatusUnauthorized},
		{name: "database unavailable", store: failingAccounts{}, body: `{"username":"admin","password":"test-admin-password"}`, status: http.StatusServiceUnavailable},
	} {
		t.Run(tc.name, func(t *testing.T) {
			engine, err := testEngine(tc.store)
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

func (a testAccounts) ResolveAccess(ctx context.Context, username string) (data.Access, error) {
	_, err := a.Find(ctx, username)
	if err != nil {
		return data.Access{}, err
	}
	permissions := []string{data.ReadAssets, data.ReadTelemetry, data.ReadAlarms, data.UseAnalysis}
	access := data.Access{Permissions: permissions, Devices: make(map[string]data.DeviceAccess)}
	for _, device := range data.NewDataset().Devices {
		if username == "operator" || device.Code == data.ReheatFurnace2Code {
			access.Devices[device.Code] = data.DeviceAccess{Permissions: permissions}
		}
	}
	return access, nil
}

func (failingAccounts) ResolveAccess(context.Context, string) (data.Access, error) {
	return data.Access{}, errors.New("database unavailable")
}

type scopedTestAccounts struct {
	testAccounts
	access data.Access
}

func (a scopedTestAccounts) ResolveAccess(context.Context, string) (data.Access, error) {
	return a.access, nil
}

func TestAgentHistoryRequiresBothPermissionsOnTheSameDevice(t *testing.T) {
	hash, err := bcrypt.GenerateFromPassword([]byte("local-test-password"), bcrypt.MinCost)
	if err != nil {
		t.Fatal(err)
	}
	accounts := scopedTestAccounts{
		testAccounts: testAccounts{"mixed": {Username: "mixed", PasswordHash: hash}},
		access: data.Access{
			Permissions: []string{data.ReadAssets, data.ReadTelemetry, data.UseAnalysis},
			Devices: map[string]data.DeviceAccess{
				"RHF-01": {Permissions: []string{data.ReadAssets, data.ReadTelemetry}},
				"IDF-01": {Permissions: []string{data.ReadAssets, data.ReadTelemetry, data.UseAnalysis}},
				"CLP-01": {Permissions: []string{data.ReadAssets, data.UseAnalysis}},
			},
		},
	}
	engine, err := testEngine(accounts)
	if err != nil {
		t.Fatal(err)
	}
	loginRequest := httptest.NewRequest(http.MethodPost, "/api/thesis/login",
		strings.NewReader(`{"username":"mixed","password":"local-test-password"}`))
	loginRequest.Header.Set("Content-Type", "application/json")
	login := httptest.NewRecorder()
	engine.ServeHTTP(login, loginRequest)
	var response struct{ Data struct{ Token string } }
	if err := json.Unmarshal(login.Body.Bytes(), &response); err != nil || response.Data.Token == "" {
		t.Fatalf("login status %d (%v)", login.Code, err)
	}

	coordinatorToken, coordinatorAssertion := testDelegation(t, engine, response.Data.Token, "mixed", "coordinator")
	dataToken, dataAssertion := testDelegation(t, engine, response.Data.Token, "mixed", "data")
	for _, tc := range []struct {
		path, token, assertion string
		status                 int
	}{
		{"/agent/catalog", coordinatorToken, coordinatorAssertion, http.StatusOK},
		{"/agent/overview", coordinatorToken, coordinatorAssertion, http.StatusForbidden},
		{"/agent/catalog", response.Data.Token, "", http.StatusForbidden},
		{"/agent/devices/IDF-01/history", dataToken, coordinatorAssertion, http.StatusForbidden},
		{"/agent/devices/IDF-01/history", dataToken, dataAssertion + "A", http.StatusForbidden},
		{"/devices", dataToken, "", http.StatusUnauthorized},
		{"/devices", dataToken, dataAssertion, http.StatusForbidden},
	} {
		res := scopedRequest(engine, http.MethodGet, tc.path, tc.token, tc.assertion)
		if res.Code != tc.status {
			t.Errorf("%s got %d, want %d", tc.path, res.Code, tc.status)
		}
	}
	for _, pair := range []struct {
		token, assertion string
		wantOptions      bool
	}{
		{coordinatorToken, coordinatorAssertion, true}, {dataToken, dataAssertion, false},
	} {
		res := scopedRequest(engine, http.MethodGet, "/agent/catalog", pair.token, pair.assertion)
		var body struct {
			Data struct {
				Options []data.RequestableGroupRole `json:"requestableGroupRoles"`
				Devices []struct{ Code string }
			}
		}
		if err := json.Unmarshal(res.Body.Bytes(), &body); err != nil || res.Code != 200 {
			t.Fatal("catalog unavailable", err)
		}
		if pair.wantOptions != (len(body.Data.Options) == 1 && body.Data.Options[0].GroupID == "production") {
			t.Fatal("unexpected requestable groups")
		}
		for _, device := range body.Data.Devices {
			if device.Code == "RHF-01" {
				t.Fatal("request catalog expanded device access")
			}
		}
	}
	diagnostic := scopedRequest(engine, http.MethodGet, "/agent/diagnose/CLP-01", dataToken, dataAssertion)
	if diagnostic.Code != http.StatusOK {
		t.Fatalf("diagnose %d: %s", diagnostic.Code, diagnostic.Body.String())
	}
	var envelope struct{ Data map[string]any }
	if err := json.Unmarshal(diagnostic.Body.Bytes(), &envelope); err != nil {
		t.Fatal(err)
	}
	if envelope.Data["redacted"] != true {
		t.Fatal("expected redacted diagnostic")
	}
	for key, value := range envelope.Data {
		switch value.(type) {
		case float64, []any, map[string]any:
			t.Errorf("unexpected raw field %s", key)
		}
	}
	for _, tc := range []struct {
		path   string
		status int
	}{
		{"/devices/RHF-01/history", http.StatusOK},
		{"/agent/devices/RHF-01/history", http.StatusForbidden},
		{"/agent/devices/IDF-01/history", http.StatusOK},
		{"/agent/devices/CLP-01/history", http.StatusForbidden},
	} {
		r := httptest.NewRequest(http.MethodGet, "/api/thesis"+tc.path, nil)
		r.Header.Set("Authorization", "Bearer "+response.Data.Token)
		if strings.HasPrefix(tc.path, "/agent/") {
			r.Header.Set("Authorization", "Bearer "+dataToken)
			r.Header.Set(delegationHeader, dataAssertion)
		}
		w := httptest.NewRecorder()
		engine.ServeHTTP(w, r)
		if w.Code != tc.status {
			t.Errorf("%s: got %d, want %d", tc.path, w.Code, tc.status)
		}
	}
}

func TestMixedGroupAndSingleDeviceScope(t *testing.T) {
	hash, err := bcrypt.GenerateFromPassword([]byte("test-mixed-scope-password"), bcrypt.MinCost)
	if err != nil {
		t.Fatal(err)
	}
	permissions := []string{data.ReadAssets, data.ReadTelemetry, data.ReadAlarms, data.UseAnalysis}
	accounts := scopedTestAccounts{
		testAccounts: testAccounts{"mixed": {Username: "mixed", PasswordHash: hash}},
		access: data.Access{
			Permissions: permissions,
			Devices: map[string]data.DeviceAccess{
				"IDF-01": {Group: data.AssetGroup{ID: "hsm1-flue"}, Permissions: permissions},
				"IDF-02": {Group: data.AssetGroup{ID: "hsm1-flue"}, Permissions: permissions},
				"RHF-02": {Group: data.AssetGroup{ID: "hsm1-production"}, Permissions: permissions},
			},
		},
	}
	engine, err := testEngine(accounts)
	if err != nil {
		t.Fatal(err)
	}
	login := httptest.NewRequest(http.MethodPost, "/api/thesis/login",
		strings.NewReader(`{"username":"mixed","password":"test-mixed-scope-password"}`))
	login.Header.Set("Content-Type", "application/json")
	response := httptest.NewRecorder()
	engine.ServeHTTP(response, login)
	var session struct{ Data struct{ Token string } }
	if err := json.Unmarshal(response.Body.Bytes(), &session); err != nil || response.Code != http.StatusOK || session.Data.Token == "" {
		t.Fatalf("login failed with %d: %v", response.Code, err)
	}
	humanToken := session.Data.Token
	dataToken, assertion := testDelegation(t, engine, humanToken, "mixed", "data")

	want := []string{"IDF-01", "IDF-02", "RHF-02"}
	for _, tc := range []struct {
		path, token, assertion string
	}{
		{"/overview", humanToken, ""},
		{"/agent/catalog", dataToken, assertion},
	} {
		res := scopedRequest(engine, http.MethodGet, tc.path, tc.token, tc.assertion)
		var body struct {
			Data struct{ Devices []struct{ Code string } }
		}
		if err := json.Unmarshal(res.Body.Bytes(), &body); err != nil || res.Code != http.StatusOK {
			t.Fatalf("%s failed with %d: %v", tc.path, res.Code, err)
		}
		var codes []string
		for _, device := range body.Data.Devices {
			codes = append(codes, device.Code)
		}
		slices.Sort(codes)
		if !slices.Equal(codes, want) {
			t.Errorf("%s devices = %v, want %v", tc.path, codes, want)
		}
	}

	for _, tc := range []struct {
		path, token, assertion string
		status                 int
	}{
		{"/agent/devices/IDF-01/history", dataToken, assertion, http.StatusOK},
		{"/agent/devices/IDF-02/history", dataToken, assertion, http.StatusOK},
		{"/agent/devices/RHF-02/history", dataToken, assertion, http.StatusOK},
		{"/agent/devices/RHF-01/history", dataToken, assertion, http.StatusForbidden},
		{"/agent/devices/CLP-01/history", dataToken, assertion, http.StatusForbidden},
		{"/agent/diagnose/HPP-01", dataToken, assertion, http.StatusForbidden},
		{"/devices/HYD-01/history", humanToken, "", http.StatusForbidden},
		{"/security", humanToken, "", http.StatusForbidden},
		{"/audit-bench/audits", humanToken, "", http.StatusForbidden},
	} {
		res := scopedRequest(engine, http.MethodGet, tc.path, tc.token, tc.assertion)
		if res.Code != tc.status {
			t.Errorf("%s status = %d, want %d", tc.path, res.Code, tc.status)
		}
	}

	attributes := accounts.access.TelemetryAttributes("data")
	if !slices.Contains(attributes, data.TelemetryAttribute("RHF-02")) ||
		slices.Contains(attributes, data.TelemetryAttribute("RHF-01")) ||
		slices.Contains(attributes, data.TelemetryAttribute("HPP-01")) {
		t.Errorf("unexpected telemetry attributes for mixed device scope: %v", attributes)
	}
}

type mutablePasswordAccounts struct {
	user   data.User
	access data.Access
}

func (m *mutablePasswordAccounts) Find(_ context.Context, username string) (data.User, error) {
	if username != m.user.Username {
		return data.User{}, data.ErrUserNotFound
	}
	return m.user, nil
}

func (m *mutablePasswordAccounts) ResolveAccess(context.Context, string) (data.Access, error) {
	return m.access, nil
}

func (m *mutablePasswordAccounts) Profile(context.Context, string) (data.AccountProfile, error) {
	return data.AccountProfile{
		Permissions: []data.AccessPermission{{ID: data.ReadAssets, Name: "设备档案与工况", Scope: "device"}},
		Grants:      []data.ProfileGrant{{ID: "1", RoleID: "viewer", RoleName: "巡检员", DeviceCode: "RHF-02", Permissions: []string{data.ReadAssets}}},
	}, nil
}

func (m *mutablePasswordAccounts) UpdatePersonalPassword(_ context.Context, user data.User, currentPassword, newPassword string) (int64, error) {
	if bcrypt.CompareHashAndPassword(m.user.PasswordHash, []byte(currentPassword)) != nil {
		return 0, data.ErrWrongCurrentPassword
	}
	if currentPassword == newPassword {
		return 0, data.ErrPasswordUnchanged
	}
	if len(newPassword) < 6 || len(newPassword) > 72 {
		return 0, data.ErrInvalidAccess
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(newPassword), bcrypt.MinCost)
	if err != nil {
		return 0, err
	}
	m.user.PasswordHash = hash
	m.user.CredentialVersion = user.CredentialVersion + 1
	return m.user.CredentialVersion, nil
}

func TestPersonalProfileAndPasswordUpdateRevokesOldSession(t *testing.T) {
	hash, err := bcrypt.GenerateFromPassword([]byte("initial-pass-123"), bcrypt.MinCost)
	if err != nil {
		t.Fatal(err)
	}
	store := &mutablePasswordAccounts{
		user: data.User{Username: "operator", Name: "运维员", PasswordHash: hash, CredentialVersion: 1},
		access: data.Access{
			Permissions: []string{data.ReadAssets},
			Devices:     map[string]data.DeviceAccess{"RHF-02": {Permissions: []string{data.ReadAssets}}},
		},
	}
	engine, err := testEngine(store)
	if err != nil {
		t.Fatal(err)
	}

	loginReq := httptest.NewRequest(http.MethodPost, "/api/thesis/login", strings.NewReader(`{"username":"operator","password":"initial-pass-123"}`))
	loginReq.Header.Set("Content-Type", "application/json")
	loginRes := httptest.NewRecorder()
	engine.ServeHTTP(loginRes, loginReq)
	var loginBody struct{ Data struct{ Token string } }
	if err := json.Unmarshal(loginRes.Body.Bytes(), &loginBody); err != nil || loginBody.Data.Token == "" {
		t.Fatalf("login failed: %d %v", loginRes.Code, err)
	}
	oldToken := loginBody.Data.Token

	// GET /profile succeeds
	profReq := httptest.NewRequest(http.MethodGet, "/api/thesis/profile", nil)
	profReq.Header.Set("Authorization", "Bearer "+oldToken)
	profRes := httptest.NewRecorder()
	engine.ServeHTTP(profRes, profReq)
	if profRes.Code != http.StatusOK {
		t.Fatalf("profile status = %d, want 200", profRes.Code)
	}

	// Wrong current password rejected
	badReq := httptest.NewRequest(http.MethodPut, "/api/thesis/session/personal-password",
		strings.NewReader(`{"currentPassword":"wrong-password","newPassword":"updated-pass-456"}`))
	badReq.Header.Set("Authorization", "Bearer "+oldToken)
	badReq.Header.Set("Content-Type", "application/json")
	badRes := httptest.NewRecorder()
	engine.ServeHTTP(badRes, badReq)
	if badRes.Code != http.StatusBadRequest {
		t.Fatalf("wrong password status = %d, want 400", badRes.Code)
	}

	// Valid password update returns new token and revokes oldToken
	okReq := httptest.NewRequest(http.MethodPut, "/api/thesis/session/personal-password",
		strings.NewReader(`{"currentPassword":"initial-pass-123","newPassword":"updated-pass-456"}`))
	okReq.Header.Set("Authorization", "Bearer "+oldToken)
	okReq.Header.Set("Content-Type", "application/json")
	okRes := httptest.NewRecorder()
	engine.ServeHTTP(okRes, okReq)
	var updBody struct{ Data struct{ Token string } }
	if okRes.Code != http.StatusOK || json.Unmarshal(okRes.Body.Bytes(), &updBody) != nil || updBody.Data.Token == "" {
		t.Fatalf("update password failed: %d %s", okRes.Code, okRes.Body.String())
	}

	staleCheck := httptest.NewRequest(http.MethodGet, "/api/thesis/session", nil)
	staleCheck.Header.Set("Authorization", "Bearer "+oldToken)
	staleRes := httptest.NewRecorder()
	engine.ServeHTTP(staleRes, staleCheck)
	if staleRes.Code != http.StatusUnauthorized {
		t.Fatalf("stale token status = %d, want 401", staleRes.Code)
	}

	freshCheck := httptest.NewRequest(http.MethodGet, "/api/thesis/session", nil)
	freshCheck.Header.Set("Authorization", "Bearer "+updBody.Data.Token)
	freshRes := httptest.NewRecorder()
	engine.ServeHTTP(freshRes, freshCheck)
	if freshRes.Code != http.StatusOK {
		t.Fatalf("fresh token status = %d, want 200", freshRes.Code)
	}
}

func (testAccounts) RequestableGroups(context.Context) ([]data.RequestableGroupRole, error) {
	return []data.RequestableGroupRole{{GroupID: "production", GroupName: "生产运行", RoleID: "operator", RoleName: "运维员"}}, nil
}
func (failingAccounts) RequestableGroups(context.Context) ([]data.RequestableGroupRole, error) {
	return nil, errors.New("database unavailable")
}
func (*mutablePasswordAccounts) RequestableGroups(context.Context) ([]data.RequestableGroupRole, error) {
	return nil, nil
}

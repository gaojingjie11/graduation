package thesis

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/spf13/viper"
)

func TestSMSProviderChecksApplicationResponse(t *testing.T) {
	for _, tc := range []struct {
		result  string
		success bool
	}{
		{`{"code":200}`, true}, {`{"code":400}`, false}, {"broken response", false},
	} {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			var payload map[string]string
			if r.Method != http.MethodPost || json.NewDecoder(r.Body).Decode(&payload) != nil ||
				payload["targets"] != "13483000099" || payload["code"] != "012345" {
				t.Error("wrong SMS provider request")
			}
			_, _ = w.Write([]byte(tc.result))
		}))
		err := sendSpugCode(context.Background(), server.Client(), server.URL, "13483000099", "012345")
		server.Close()
		if (err == nil) != tc.success {
			t.Fatalf("expected success %v", tc.success)
		}
	}
}

func TestMobileRegistrationAndLogin(t *testing.T) {
	if os.Getenv("THESIS_TEST_SMS_LOCAL") == "" {
		t.Skip("set THESIS_TEST_SMS_LOCAL for isolated PostgreSQL schema and Redis SMS flow")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 25*time.Second)
	defer cancel()
	cfg := viper.New()
	cfg.SetConfigFile("../../config/accounts.local.yaml")
	if err := cfg.ReadInConfig(); err != nil {
		t.Fatal("local PostgreSQL configuration unavailable")
	}
	dsn := cfg.GetString("postgres.dsn")
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal("could not connect test DB")
	}
	defer pool.Close()
	random := make([]byte, 16)
	if _, err = rand.Read(random); err != nil {
		t.Fatal(err)
	}
	schema := "sms_test_" + hex.EncodeToString(random)
	if _, err = pool.Exec(ctx, "CREATE SCHEMA "+schema); err != nil {
		t.Fatal(err)
	}
	defer func() {
		if _, err := pool.Exec(context.Background(), "DROP SCHEMA "+schema+" CASCADE"); err != nil {
			t.Error(err)
		}
	}()
	config, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		t.Fatal("invalid PostgreSQL configuration")
	}
	config.ConnConfig.RuntimeParams["search_path"] = schema
	testPool, err := pgxpool.NewWithConfig(ctx, config)
	if err != nil {
		t.Fatal(err)
	}
	accounts := &Accounts{pool: testPool}
	defer accounts.Close()
	if err := accounts.InitializeAccess(ctx, NewDataset().Devices); err != nil {
		t.Fatal(err)
	}
	sessions, err := OpenLoginSessions(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer sessions.Close()
	mobile1, mobile2 := "13483000091", "13483000092"
	sent := map[string]string{}
	sms := &MobileSMS{accounts: accounts, redis: sessions.client, codeKey: bytes.Repeat(random, 2), send: func(_ context.Context, mobile, code string) error {
		sent[mobile] = code
		return nil
	}}
	for _, input := range []RegistrationInput{
		{Username: "sms_first", Name: "测试一", Password: "test-password", Mobile: mobile1},
		{Username: "sms_second", Name: "测试二", Password: "test-password"},
	} {
		if err := accounts.Register(ctx, input); err != nil {
			t.Fatal(err)
		}
	}
	for account, want := range map[string]error{"sms_first": ErrMobileUnverified, "sms_second": ErrMobileMissing, "13483000099": ErrSMSAccountMissing} {
		if _, err := sms.SendLoginCode(ctx, account); !errors.Is(err, want) {
			t.Fatalf("%s: %v", account, err)
		}
	}
	var count int
	if err := testPool.QueryRow(ctx, "SELECT count(*) FROM users").Scan(&count); err != nil || count != 2 {
		t.Fatalf("unexpected account count %d", count)
	}
	access, err := accounts.ResolveAccess(ctx, "sms_first")
	if err != nil || access.Allows("RHF-01", ReadTelemetry) {
		t.Fatal("registered user has device access")
	}
	for _, permission := range []string{ViewLinePreview, UseGeneralChat, RequestOwnAccess, RequestAccess, UseOperations} {
		if !access.Has(permission, "") {
			t.Fatalf("new account lacks %s", permission)
		}
	}
	for _, permission := range []string{ReadAssets, ReadTelemetry, UseAnalysis, ReadAlarms, ManageWorkorders, ManageAccess} {
		if access.Has(permission, "") {
			t.Fatalf("unexpected data access %s", permission)
		}
	}
	profile, err := accounts.Profile(ctx, "sms_first")
	if err != nil || len(profile.Grants) != 1 || profile.Grants[0].RoleID != basicRole {
		t.Fatalf("default role not assigned: %v", err)
	}
	if err := accounts.SaveRole(ctx, AccessRole{ID: basicRole, Name: "修改", Scope: "platform", Permissions: []string{ManageAccess}}, false); !errors.Is(err, ErrInvalidAccess) {
		t.Fatalf("base role must be locked: %v", err)
	}
	if err := accounts.DeleteRole(ctx, basicRole); !errors.Is(err, ErrBuiltInRole) {
		t.Fatalf("base role deletion: %v", err)
	}
	u, err := accounts.Find(ctx, "sms_first")
	if err != nil {
		t.Fatal(err)
	}
	if err := sms.SendBindingCode(ctx, u, mobile1); err != nil {
		t.Fatal(err)
	}
	if err := sms.SendBindingCode(ctx, u, mobile1); !errors.Is(err, ErrSMSRate) {
		t.Fatalf("cooldown %v", err)
	}
	bindCode := sent[mobile1]
	if _, _, err := sms.Login(ctx, "sms_first", bindCode); !errors.Is(err, ErrMobileUnverified) {
		t.Fatalf("unverified login %v", err)
	}
	if _, err := sms.Bind(ctx, u, mobile1, bindCode); err != nil {
		t.Fatal(err)
	}
	if _, err := sms.Bind(ctx, u, mobile1, bindCode); !errors.Is(err, ErrSMSCode) {
		t.Fatalf("replayed binding %v", err)
	}
	u, err = accounts.Find(ctx, "sms_first")
	if err != nil {
		t.Fatal(err)
	}
	other, err := accounts.Find(ctx, "sms_second")
	if err != nil {
		t.Fatal(err)
	}
	if err := sms.SendBindingCode(ctx, other, mobile1); !errors.Is(err, ErrMobileTaken) {
		t.Fatalf("duplicate binding %v", err)
	}
	if err := accounts.Register(ctx, RegistrationInput{Username: "sms_third", Name: "测试", Password: "test-password", Mobile: mobile1}); !errors.Is(err, ErrRegistrationTaken) {
		t.Fatalf("duplicate registration %v", err)
	}
	// Advance the cooldown of this isolated challenge, keeping global budget and login distinct.
	if err := sessions.client.Del(ctx, "thesis:sms:cooldown:"+sms.digest("mobile", mobile1, "")).Err(); err != nil {
		t.Fatal(err)
	}
	if _, err := sms.SendLoginCode(ctx, mobile1); err != nil {
		t.Fatal(err)
	}
	loginCode := sent[mobile1]
	if user, version, err := sms.Login(ctx, mobile1, loginCode); err != nil || user != u.Username || version != u.CredentialVersion {
		t.Fatalf("SMS login: %v", err)
	}
	if _, _, err := sms.Login(ctx, mobile1, loginCode); !errors.Is(err, ErrSMSCode) {
		t.Fatalf("replay login %v", err)
	}
	if err := sms.SendBindingCode(ctx, u, mobile2); err != nil {
		t.Fatal(err)
	}
	if _, err := sms.Bind(ctx, u, mobile2, sent[mobile2]); err != nil {
		t.Fatal(err)
	}
	if _, err := sms.SendLoginCode(ctx, mobile1); !errors.Is(err, ErrSMSAccountMissing) {
		t.Fatalf("old phone %v", err)
	}
	if _, err := sms.SendLoginCode(ctx, "sms_first"); !errors.Is(err, ErrSMSRate) {
		t.Fatalf("new phone resolved: %v", err)
	}
}

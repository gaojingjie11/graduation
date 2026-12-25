package thesis

import (
	"bytes"
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5/pgxpool"

	data "ruitong-new-service/service/thesis"
)

func TestRecentCacheRequiresAuditAndCurrentRevision(t *testing.T) {
	dsn, redis := os.Getenv("THESIS_TEST_RECENT_DSN"), os.Getenv("THESIS_TEST_LIVE_CACHE_ADDR")
	if dsn == "" || redis == "" {
		t.Skip("set THESIS_TEST_RECENT_DSN to an isolated database and THESIS_TEST_LIVE_CACHE_ADDR to a test Redis instance")
	}
	t.Setenv("THESIS_TELEMETRY_CACHE_ADDR", redis)
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	accounts, err := data.OpenAccounts(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(accounts.Close)
	if err := accounts.InitializeAccess(ctx, data.NewDataset().Devices); err != nil {
		t.Fatal(err)
	}
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	cache, err := data.NewLiveReadCache(bytes.Repeat([]byte("c"), 32))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = cache.Close() })
	a := &api{accounts: accounts, telemetryCache: cache}

	var revision int64
	if err := pool.QueryRow(ctx, "SELECT revision FROM access_state WHERE singleton").Scan(&revision); err != nil {
		t.Fatal(err)
	}
	request, _ := gin.CreateTestContext(httptest.NewRecorder())
	request.Request = httptest.NewRequest(http.MethodGet, "/", nil).WithContext(ctx)
	request.Set("account", data.User{Username: "cache-test"})
	request.Set("access", data.Access{Revision: revision})
	if _, _, err := a.vaultRequest(request); !errors.Is(err, data.ErrVaultPolicy) {
		t.Fatalf("no telemetry grant: expected policy denial, got %v", err)
	}

	const code = "RHF-01"
	request.Set("access", data.Access{
		Revision: revision,
		Devices: map[string]data.DeviceAccess{
			code: {Permissions: []string{data.ReadAssets, data.ReadTelemetry}},
		},
	})
	identity, record, err := a.vaultRequest(request)
	if err != nil {
		t.Fatal(err)
	}
	to := time.Now().UTC().Truncate(data.LiveSampleInterval)
	from := to.Add(-time.Hour)
	cache.StoreRecent(ctx, identity, code, from, to, []data.Point{{Time: to, Values: map[string]float64{"temperature": 1170}}})
	points, hit, err := a.auditedRecent(ctx, identity, record, code, from, to)
	if !hit || err != nil || len(points) != 1 || points[0].Values["temperature"] != 1170 {
		t.Fatalf("authorized cache hit = %v, %v, %v", points, hit, err)
	}

	if _, err := pool.Exec(ctx, "UPDATE access_state SET revision=revision+1 WHERE singleton"); err != nil {
		t.Fatal(err)
	}
	points, hit, err = a.auditedRecent(ctx, identity, record, code, from, to)
	if !hit || !errors.Is(err, data.ErrVaultRevision) || len(points) != 0 {
		t.Fatalf("stale cache hit = %v, %v, %v", points, hit, err)
	}
	var allowed, denied int
	if err := pool.QueryRow(ctx, `SELECT count(*) FILTER (WHERE decision='ALLOW'), count(*) FILTER (WHERE decision='DENY_POLICY')
		FROM access_audit_logs WHERE username=$1 AND resource_type='telemetry_recent_cache' AND abe_algo_ms=0 AND aes_dec_ms=0`,
		identity.Username).Scan(&allowed, &denied); err != nil || allowed != 1 || denied != 1 {
		t.Fatalf("cache audit entries: allowed %d, denied %d, error %v", allowed, denied, err)
	}

	points, hit, err = a.auditedRecent(ctx, identity, func(data.VaultRef, data.VaultTiming, error) error { return errAudit }, code, from, to)
	if !hit || !errors.Is(err, errAudit) || len(points) != 0 {
		t.Fatalf("cache hit with audit unavailable = %v, %v, %v", points, hit, err)
	}
}

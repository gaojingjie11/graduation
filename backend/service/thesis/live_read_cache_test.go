package thesis

import (
	"bytes"
	"context"
	"fmt"
	"os"
	"testing"
	"time"
)

func TestLiveReadCacheBindsAuthorizationAndTime(t *testing.T) {
	addr := os.Getenv("THESIS_TEST_LIVE_CACHE_ADDR")
	if addr == "" {
		t.Skip("set THESIS_TEST_LIVE_CACHE_ADDR to a local telemetry cache")
	}
	t.Setenv("THESIS_TELEMETRY_CACHE_ADDR", addr)
	cache, err := NewLiveReadCache(bytes.Repeat([]byte("p"), 32))
	if err != nil {
		t.Fatal(err)
	}
	defer cache.Close()
	ctx, stop := context.WithTimeout(context.Background(), 5*time.Second)
	defer stop()
	if err := cache.client.Ping(ctx).Err(); err != nil {
		t.Fatal(err)
	}
	identity := VaultIdentity{Username: fmt.Sprintf("test-%d", time.Now().UnixNano()), Actor: "human", Revision: 10}
	to := time.Now().UTC().Truncate(LiveSampleInterval)
	from := to.Add(-time.Hour)
	points := []Point{{Time: to, Values: map[string]float64{"pressure": 20.1}}}
	cache.StoreRecent(ctx, identity, "HPP-01", from, to, points)
	key := recentReadKey(identity, "HPP-01", from, to)
	defer cache.client.Del(ctx, key)
	got, hit, err := cache.Recent(ctx, identity, "HPP-01", from, to)
	if err != nil || !hit || len(got) != 1 || got[0].Values["pressure"] != 20.1 {
		t.Fatalf("cache did not return authorized points: hit=%v err=%v", hit, err)
	}
	wire, err := cache.client.Get(ctx, key).Bytes()
	if err != nil || bytes.Contains(wire, []byte("pressure")) {
		t.Fatal("raw metric appeared in the cache")
	}

	identity.Revision++
	staleKey := recentReadKey(identity, "HPP-01", from, to)
	if err := cache.client.Set(ctx, staleKey, wire, time.Minute).Err(); err != nil {
		t.Fatal(err)
	}
	defer cache.client.Del(ctx, staleKey)
	if _, hit, err := cache.Recent(ctx, identity, "HPP-01", from, to); err != nil || hit {
		t.Fatalf("reused cached data under another revision: hit=%v err=%v", hit, err)
	}
}

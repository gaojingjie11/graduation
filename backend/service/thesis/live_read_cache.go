package thesis

import (
	"context"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"time"

	"github.com/redis/go-redis/v9"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

const liveCacheTTL = 20 * time.Minute

// LiveReadCache stores short-lived telemetry separately from the login session registry.
type LiveReadCache struct {
	client *redis.Client
	sealer cipher.AEAD
}

// NewLiveReadCache returns an optional read cache. A cache outage never blocks ingestion.
func NewLiveReadCache(key []byte) (*LiveReadCache, error) {
	sealer, err := vaultAEAD(key)
	if err != nil {
		return nil, err
	}
	addr := os.Getenv("THESIS_TELEMETRY_CACHE_ADDR")
	if addr == "" {
		addr = "127.0.0.1:6383"
	}
	return &LiveReadCache{
		client: redis.NewClient(&redis.Options{
			Addr: addr, Password: os.Getenv("THESIS_TELEMETRY_CACHE_PASSWORD"),
			DialTimeout: 250 * time.Millisecond, ReadTimeout: 250 * time.Millisecond,
			WriteTimeout: 250 * time.Millisecond, MaxRetries: 1, PoolSize: 12,
			ConnMaxIdleTime: 5 * time.Minute, ContextTimeoutEnabled: true,
		}),
		sealer: sealer,
	}, nil
}

// Close releases the cache connections.
func (c *LiveReadCache) Close() error { return c.client.Close() }

func recentReadKey(identity VaultIdentity, code string, from, to time.Time) string {
	return fmt.Sprintf("thesis:recent:v1:%x", sha256.Sum256(fmt.Appendf(nil, "%q|%q|%d|%q|%d|%d",
		identity.Username, identity.Actor, identity.Revision, code, from.UnixMilli(), to.UnixMilli())))
}

// Recent reads a previously authorized range. An unavailable cache is distinct from a cache miss.
func (c *LiveReadCache) Recent(ctx context.Context, identity VaultIdentity, code string, from, to time.Time) ([]Point, bool, error) {
	if c == nil {
		return nil, false, ErrVaultStorage
	}
	key := recentReadKey(identity, code, from, to)
	ctx, cancel := context.WithTimeout(ctx, 300*time.Millisecond)
	defer cancel()
	sealed, err := c.client.Get(ctx, key).Bytes()
	if errors.Is(err, redis.Nil) {
		return nil, false, nil
	}
	if err != nil {
		return nil, false, err
	}
	size := c.sealer.NonceSize()
	if len(sealed) < size+c.sealer.Overhead() || len(sealed) > 128*1024 {
		return nil, false, nil
	}
	raw, err := c.sealer.Open(nil, sealed[:size], sealed[size:], []byte(key))
	if err != nil {
		return nil, false, nil
	}
	defer clear(raw)
	var points []Point
	if err := json.Unmarshal(raw, &points); err != nil || len(points) == 0 {
		return nil, false, nil
	}
	return points, true, nil
}

// StoreRecent caches an authorized, audited result sealed to its subject, revision and time range.
func (c *LiveReadCache) StoreRecent(ctx context.Context, identity VaultIdentity, code string, from, to time.Time, points []Point) {
	if c == nil || len(points) == 0 {
		return
	}
	raw, err := json.Marshal(points)
	if err != nil {
		return
	}
	defer clear(raw)
	nonce := make([]byte, c.sealer.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return
	}
	key := recentReadKey(identity, code, from, to)
	sealed := c.sealer.Seal(append([]byte(nil), nonce...), nonce, raw, []byte(key))
	write, cancel := context.WithTimeout(ctx, 300*time.Millisecond)
	defer cancel()
	_ = c.client.Set(write, key, sealed, liveCacheTTL).Err()
}

const latestProjectionID = "current"

type latestLiveRow struct {
	ID    string    `bson:"_id"`
	Batch liveBatch `bson:"batch"`
}

func latestLiveKey(at time.Time) string { return fmt.Sprintf("thesis:latest:v1:%d", at.UnixMilli()) }

func (v *Vault) latestLive() *mongo.Collection { return v.db.Collection("live_telemetry_latest") }

func (s *LiveSampling) publishLatest(ctx context.Context, batch liveBatch) error {
	batch.Alerts = nil
	row := latestLiveRow{ID: latestProjectionID, Batch: batch}
	_, err := s.vault.latestLive().ReplaceOne(ctx,
		bson.M{"_id": latestProjectionID, "batch._id": bson.M{"$lte": batch.At}}, row, options.Replace().SetUpsert(true))
	if err != nil && !mongo.IsDuplicateKeyError(err) {
		return err
	}
	if s.cache != nil {
		raw, err := bson.Marshal(batch)
		if err != nil {
			return err
		}
		write, cancel := context.WithTimeout(ctx, 300*time.Millisecond)
		defer cancel()
		_ = s.cache.client.Set(write, latestLiveKey(batch.At), raw, liveCacheTTL).Err()
	}
	return nil
}

// RestoreLatest rebuilds the compact latest projection from already committed ciphertext.
func (s *LiveSampling) RestoreLatest(ctx context.Context) error {
	_, last := s.Bounds()
	if last.IsZero() {
		return nil
	}
	var batch liveBatch
	if err := s.vault.liveBatches().FindOne(ctx, bson.M{"_id": last}).Decode(&batch); err != nil {
		return err
	}
	return s.publishLatest(ctx, batch)
}

// LatestReading decapsulates only the requested device's last committed point.
func (s *LiveSampling) LatestReading(ctx context.Context, code string, at time.Time, identity VaultIdentity,
	record func(VaultRef, VaultTiming, error) error) ([]Point, error) {
	start := time.Now()
	var batch liveBatch
	if s.cache != nil {
		read, cancel := context.WithTimeout(ctx, 300*time.Millisecond)
		raw, err := s.cache.client.Get(read, latestLiveKey(at)).Bytes()
		cancel()
		if err == nil && len(raw) < 128*1024 {
			if err := bson.Unmarshal(raw, &batch); err != nil {
				batch = liveBatch{}
			}
		}
	}
	if !batch.At.Equal(at) {
		var row latestLiveRow
		err := s.vault.latestLive().FindOne(ctx, bson.M{"_id": latestProjectionID, "batch._id": at}).Decode(&row)
		if err == nil {
			batch = row.Batch
		} else if !errors.Is(err, mongo.ErrNoDocuments) {
			return nil, ErrVaultStorage
		} else if err := s.vault.liveBatches().FindOne(ctx, bson.M{"_id": at}).Decode(&batch); err != nil {
			return nil, ErrVaultStorage
		}
	}
	if !batch.At.Equal(at) {
		return nil, ErrVaultAuth
	}
	for _, item := range batch.Readings {
		if item.Code != code {
			continue
		}
		ref := liveRef(code, item.Segment)
		batchRead := millis(start)
		points, timing, err := s.vault.readLiveSegment(ctx, ref, code, []livePoint{{at: at, sealed: item.Sealed}}, identity)
		timing.Storage += batchRead
		if auditErr := record(ref, timing, err); auditErr != nil {
			return nil, auditErr
		}
		return points, err
	}
	return nil, ErrVaultAuth
}

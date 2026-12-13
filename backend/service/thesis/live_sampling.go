package thesis

import (
	"context"
	"errors"
	"log"
	"slices"
	"sync"
	"time"

	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

type LiveSnapshot struct {
	FirstAt, LastAt time.Time
	Batches         int
	Devices         []Device
	Alerts          []Alert
}

type LiveSamplingStatus struct {
	Enabled bool       "json:\"enabled\""
	LastAt  *time.Time "json:\"lastAt,omitempty\""
	Error   string     "json:\"error,omitempty\""
}

// LiveSampling owns the simulator and the in-memory keys of its active segments.
type LiveSampling struct {
	vault   *Vault
	devices []Device
	cache   *LiveReadCache

	// Serialize sampling and controls, including access to the active segment keys.
	writeMu  sync.Mutex
	day      string
	segments map[string]liveSegment

	// Readers use the last committed snapshot while a writer performs I/O.
	stateMu   sync.RWMutex
	enabled   bool
	lastError string
	snapshot  LiveSnapshot
}

func NewLiveSampling(ctx context.Context, vault *Vault, devices []Device, cache ...*LiveReadCache) (*LiveSampling, error) {
	snapshot, err := vault.liveMetadata(ctx)
	if err != nil {
		return nil, err
	}
	var settings struct{ Enabled bool }
	err = vault.db.Collection("live_sampling_settings").FindOne(ctx, bson.M{"_id": "sampling"}).Decode(&settings)
	if err != nil && !errors.Is(err, mongo.ErrNoDocuments) {
		return nil, ErrVaultStorage
	}
	sampling := &LiveSampling{vault: vault, devices: devices, snapshot: snapshot, enabled: settings.Enabled}
	if len(cache) != 0 {
		sampling.cache = cache[0]
	}
	return sampling, nil
}

func (s *LiveSampling) currentSnapshot() LiveSnapshot {
	s.stateMu.RLock()
	defer s.stateMu.RUnlock()
	return s.snapshot
}

func (s *LiveSampling) Snapshot() LiveSnapshot {
	result := s.currentSnapshot()
	result.Devices = slices.Clone(result.Devices)
	result.Alerts = slices.Clone(result.Alerts)
	return result
}

// Bounds returns the available durable simulated interval without copying the snapshot.
func (s *LiveSampling) Bounds() (first, last time.Time) {
	snapshot := s.currentSnapshot()
	return snapshot.FirstAt, snapshot.LastAt
}

func (s *LiveSampling) statusLocked() LiveSamplingStatus {
	status := LiveSamplingStatus{Enabled: s.enabled, Error: s.lastError}
	if !s.snapshot.LastAt.IsZero() {
		last := s.snapshot.LastAt
		status.LastAt = &last
	}
	return status
}

func (s *LiveSampling) Status() LiveSamplingStatus {
	s.stateMu.RLock()
	defer s.stateMu.RUnlock()
	return s.statusLocked()
}

func (s *LiveSampling) setSamplingError(message string) LiveSamplingStatus {
	s.stateMu.Lock()
	defer s.stateMu.Unlock()
	s.lastError = message
	return s.statusLocked()
}

func (s *LiveSampling) SetEnabled(ctx context.Context, enabled bool) (LiveSamplingStatus, error) {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	status := s.Status()
	if err := ctx.Err(); err != nil || enabled == status.Enabled {
		return status, err
	}
	if enabled {
		if err := s.sample(ctx, time.Now()); err != nil {
			return s.setSamplingError("本轮密文写入失败，采样保持暂停"), err
		}
	}
	if _, err := s.vault.db.Collection("live_sampling_settings").UpdateByID(ctx, "sampling",
		bson.M{"$set": bson.M{"enabled": enabled}}, options.Update().SetUpsert(true)); err != nil {
		return s.setSamplingError("采样开关状态未能保存"), ErrVaultStorage
	}
	if !enabled {
		s.segments = nil
	}
	s.stateMu.Lock()
	defer s.stateMu.Unlock()
	s.enabled, s.lastError = enabled, ""
	return s.statusLocked(), nil
}

// Run retries failed writes without inventing samples for paused periods.
func (s *LiveSampling) Run(ctx context.Context) {
	ticker := time.NewTicker(5 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case now := <-ticker.C:
			s.sampleTick(ctx, now)
		}
	}
}

func (s *LiveSampling) sampleTick(ctx context.Context, now time.Time) {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	if ctx.Err() != nil || !s.Status().Enabled {
		return
	}
	writeCtx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	if err := s.sample(writeCtx, now); err != nil {
		s.setSamplingError("本轮密文写入失败，正在等待重试")
	} else {
		s.setSamplingError("")
	}
}

// sample is called with writeMu held. Published snapshots are immutable.
func (s *LiveSampling) sample(ctx context.Context, stamp time.Time) error {
	snapshot := s.currentSnapshot()
	at := stamp.UTC().Truncate(LiveSampleInterval)
	if !at.After(snapshot.LastAt) {
		return nil
	}
	day := at.In(liveZone).Format("2006-01-02")
	if day != s.day || s.segments == nil {
		s.day, s.segments = day, make(map[string]liveSegment, len(s.devices))
	}
	seen := make(map[string]bool)
	for _, alert := range snapshot.Alerts {
		if alert.OccurredAt.In(liveZone).Format("2006-01-02") == day {
			seen[alert.ID] = true
		}
	}
	devices, alerts := makeLiveSample(s.devices, at, seen)
	batch := liveBatch{At: at, Alerts: alerts, Readings: make([]liveReading, 0, len(devices))}
	for _, device := range devices {
		segment, exists := s.segments[device.Code]
		if !exists {
			var err error
			segment, err = s.vault.newLiveSegment(ctx, device.Code, day)
			if err != nil {
				return err
			}
			s.segments[device.Code] = segment
		}
		reading, err := segment.seal(device)
		if err != nil {
			return err
		}
		batch.Readings = append(batch.Readings, reading)
	}
	receivedAt := time.Now().UTC()
	for i := range batch.Alerts {
		batch.Alerts[i].ReceivedAt = receivedAt
	}
	if _, err := s.vault.liveBatches().InsertOne(ctx, batch); err != nil {
		if mongo.IsDuplicateKeyError(err) {
			existing, readErr := s.vault.liveMetadata(ctx)
			if readErr == nil {
				s.publishSnapshot(existing)
			}
			return readErr
		}
		return ErrVaultStorage
	}
	if snapshot.FirstAt.IsZero() {
		snapshot.FirstAt = at
	}
	snapshot.LastAt, snapshot.Devices = at, devices
	snapshot.Batches++
	if len(alerts) != 0 {
		snapshot.Alerts = append(alerts, snapshot.Alerts...)
	}
	s.publishSnapshot(snapshot)
	if err := s.publishLatest(ctx, batch); err != nil {
		log.Print("publish latest telemetry projection failed")
	}
	return nil
}

func (s *LiveSampling) publishSnapshot(snapshot LiveSnapshot) {
	s.stateMu.Lock()
	defer s.stateMu.Unlock()
	s.snapshot = snapshot
}

func (s *LiveSampling) History(ctx context.Context, code string, from, to time.Time, identity VaultIdentity,
	record func(VaultRef, VaultTiming, error) error) ([]Point, error) {
	return s.vault.LiveHistory(ctx, code, from, to, identity, record)
}

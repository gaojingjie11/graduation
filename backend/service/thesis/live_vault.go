package thesis

import (
	"context"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

const liveSegmentKind = "telemetry_live_segment"

type liveReading struct {
	Code    string "bson:\"code\""
	Segment string "bson:\"segment\""
	Sealed  []byte "bson:\"sealed\""
	Status  string "bson:\"status\""
}

type liveBatch struct {
	At       time.Time     "bson:\"_id\""
	Readings []liveReading "bson:\"readings\""
	Alerts   []Alert       "bson:\"alerts\""
}

type liveSegment struct {
	Header vaultRecord
	Cipher cipher.AEAD
}

func liveRef(code, segment string) VaultRef {
	return VaultRef{segment, liveSegmentKind, "(actor:human OR actor:data) AND " + TelemetryAttribute(code)}
}

func (v *Vault) liveBatches() *mongo.Collection {
	return v.db.Collection("live_telemetry_batches")
}

func (v *Vault) liveSegments() *mongo.Collection {
	return v.db.Collection("live_telemetry_segments")
}

func (v *Vault) newLiveSegment(ctx context.Context, code, day string) (liveSegment, error) {
	profile, err := v.crypto(ctx, "/crypto/profile", nil, 0)
	if err != nil {
		return liveSegment{}, err
	}
	if profile.ParamsID == "" {
		return liveSegment{}, ErrVaultCrypto
	}
	dek := make([]byte, 32)
	if _, err := rand.Read(dek); err != nil {
		return liveSegment{}, err
	}
	defer clear(dek)
	randomID := make([]byte, 12)
	if _, err := rand.Read(randomID); err != nil {
		return liveSegment{}, err
	}
	id := fmt.Sprintf("live:%s:%s:%x", code, day, randomID)
	ref := liveRef(code, id)
	wrapped, err := v.crypto(ctx, "/crypto/encaps", map[string]any{"paramsId": profile.ParamsID, "policy": ref.Policy, "dek": dek}, 0)
	if err != nil {
		return liveSegment{}, err
	}
	if len(wrapped.Payload) == 0 || len(wrapped.Payload) > vaultMaxPayload {
		return liveSegment{}, ErrVaultCrypto
	}
	gcm, err := vaultAEAD(dek)
	if err != nil {
		return liveSegment{}, err
	}
	header := vaultRecord{ID: ref.ID, Kind: ref.Kind, Policy: ref.Policy, ParamsID: profile.ParamsID, Wrapped: wrapped.Payload}
	if _, err := v.liveSegments().InsertOne(ctx, header); err != nil {
		return liveSegment{}, ErrVaultStorage
	}
	return liveSegment{Header: header, Cipher: gcm}, nil
}

func liveAAD(header vaultRecord, code string, at time.Time) []byte {
	digest := sha256.Sum256(header.aad())
	return fmt.Appendf(nil, "industrial-thesis/live/v1|%s|%s|%x", code, at.UTC().Format(time.RFC3339), digest)
}

func (s liveSegment) seal(device Device) (liveReading, error) {
	raw, err := json.Marshal(device.Latest)
	if err != nil {
		return liveReading{}, err
	}
	defer clear(raw)
	nonce := make([]byte, s.Cipher.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return liveReading{}, err
	}
	sealed := s.Cipher.Seal(append([]byte(nil), nonce...), nonce, raw, liveAAD(s.Header, device.Code, device.UpdatedAt))
	return liveReading{Code: device.Code, Segment: s.Header.ID, Sealed: sealed, Status: device.Status}, nil
}

func (v *Vault) liveMetadata(ctx context.Context) (LiveSnapshot, error) {
	var result LiveSnapshot
	projection := bson.M{"_id": 1, "readings.code": 1, "readings.status": 1}
	var first, last liveBatch
	for _, query := range []struct {
		order int
		batch *liveBatch
	}{{1, &first}, {-1, &last}} {
		err := v.liveBatches().FindOne(ctx, bson.M{}, options.FindOne().SetSort(bson.D{{Key: "_id", Value: query.order}}).
			SetProjection(projection)).Decode(query.batch)
		if errors.Is(err, mongo.ErrNoDocuments) {
			return result, nil
		}
		if err != nil {
			return result, ErrVaultStorage
		}
	}
	result.FirstAt, result.LastAt = first.At, last.At
	batches, err := v.liveBatches().CountDocuments(ctx, bson.M{})
	if err != nil {
		return result, ErrVaultStorage
	}
	result.Batches = int(batches)
	for _, reading := range last.Readings {
		result.Devices = append(result.Devices, Device{Code: reading.Code, Status: reading.Status, UpdatedAt: last.At})
	}
	cursor, err := v.liveBatches().Find(ctx, bson.M{"alerts.0": bson.M{"$exists": true}}, options.Find().
		SetProjection(bson.M{"alerts": 1}).SetSort(bson.D{{Key: "_id", Value: -1}}))
	if err != nil {
		return result, ErrVaultStorage
	}
	defer cursor.Close(ctx)
	for cursor.Next(ctx) {
		var batch liveBatch
		if err := cursor.Decode(&batch); err != nil {
			return result, ErrVaultStorage
		}
		result.Alerts = append(result.Alerts, batch.Alerts...)
	}
	if cursor.Err() != nil {
		return result, ErrVaultStorage
	}
	return result, nil
}

type livePoint struct {
	at     time.Time
	sealed []byte
}

// LiveHistory reads ciphertexts by timestamp and opens each touched segment once.
func (v *Vault) LiveHistory(ctx context.Context, code string, from, to time.Time, identity VaultIdentity,
	record func(VaultRef, VaultTiming, error) error) ([]Point, error) {
	start := time.Now()
	cursor, err := v.liveBatches().Find(ctx, bson.M{"_id": bson.M{"$gte": from, "$lte": to}},
		options.Find().SetProjection(bson.M{"_id": 1, "readings": bson.M{"$elemMatch": bson.M{"code": code}}}).
			SetSort(bson.D{{Key: "_id", Value: 1}}))
	if err != nil {
		return nil, ErrVaultStorage
	}
	defer cursor.Close(ctx)
	bySegment := map[string][]livePoint{}
	var segments []string
	for cursor.Next(ctx) {
		var batch liveBatch
		if err := cursor.Decode(&batch); err != nil || len(batch.Readings) != 1 {
			return nil, ErrVaultAuth
		}
		item := batch.Readings[0]
		if _, exists := bySegment[item.Segment]; !exists {
			segments = append(segments, item.Segment)
		}
		bySegment[item.Segment] = append(bySegment[item.Segment], livePoint{batch.At, item.Sealed})
	}
	if cursor.Err() != nil {
		return nil, ErrVaultStorage
	}

	// Charge the shared range read once. Each segment already measures its own header lookup.
	rangeRead := millis(start)
	var points []Point
	for _, id := range segments {
		ref := liveRef(code, id)
		decoded, timing, err := v.readLiveSegment(ctx, ref, code, bySegment[id], identity)
		timing.Storage += rangeRead
		rangeRead = 0
		if auditErr := record(ref, timing, err); auditErr != nil {
			return nil, auditErr
		}
		if err != nil {
			return nil, err
		}
		points = append(points, decoded...)
	}
	return points, nil
}

func (v *Vault) readLiveSegment(ctx context.Context, ref VaultRef, code string, rows []livePoint,
	identity VaultIdentity) ([]Point, VaultTiming, error) {
	var timing VaultTiming
	var header vaultRecord
	start := time.Now()
	err := v.liveSegments().FindOne(ctx, bson.M{"_id": ref.ID}).Decode(&header)
	timing.Storage = millis(start)
	if err != nil {
		return nil, timing, ErrVaultStorage
	}
	if header.ID != ref.ID || header.Kind != ref.Kind || header.Policy != ref.Policy || header.ParamsID == "" ||
		len(header.Wrapped) == 0 || len(header.Wrapped) > vaultMaxPayload {
		return nil, timing, ErrVaultAuth
	}
	reply, err := v.unwrap(ctx, header, identity, &timing)
	if err != nil {
		return nil, timing, err
	}
	gcm, err := vaultAEAD(reply.DEK)
	clear(reply.DEK)
	if err != nil {
		return nil, timing, err
	}
	points := make([]Point, 0, len(rows))
	for _, row := range rows {
		if !row.at.Equal(row.at.Truncate(LiveSampleInterval)) || len(row.sealed) < gcm.NonceSize()+gcm.Overhead() ||
			len(row.sealed) > vaultMaxPayload {
			return nil, timing, ErrVaultAuth
		}
		aad := liveAAD(header, code, row.at)
		start = time.Now()
		raw, err := gcm.Open(nil, row.sealed[:gcm.NonceSize()], row.sealed[gcm.NonceSize():], aad)
		timing.AES += millis(start)
		if err != nil {
			return nil, timing, ErrVaultAuth
		}
		var values map[string]float64
		err = json.Unmarshal(raw, &values)
		clear(raw)
		if err != nil || len(values) == 0 {
			return nil, timing, ErrVaultAuth
		}
		points = append(points, Point{Time: row.at, Values: values, SampleMinutes: int(LiveSampleInterval.Minutes())})
	}
	return points, timing, nil
}

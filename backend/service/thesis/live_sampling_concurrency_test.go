package thesis

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"sync/atomic"
	"testing"
	"time"

	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

func TestLiveSamplingKeepsCommittedSnapshotReadableDuringWrite(t *testing.T) {
	uri := os.Getenv("THESIS_TEST_SAMPLING_MONGO")
	if uri == "" {
		t.Skip("set THESIS_TEST_SAMPLING_MONGO to an isolated MongoDB instance")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 12*time.Second)
	defer cancel()
	client, err := mongo.Connect(ctx, options.Client().ApplyURI(uri))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = client.Disconnect(context.Background()) })

	entered, release := make(chan struct{}), make(chan struct{})
	var blockProfile, failEncryption atomic.Bool
	crypto := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/crypto/profile":
			if blockProfile.Swap(false) {
				close(entered)
				select {
				case <-release:
				case <-r.Context().Done():
					return
				}
			}
			_, _ = io.WriteString(w, `{"paramsId":"test-profile"}`)
		case "/crypto/encaps":
			if failEncryption.Load() {
				w.WriteHeader(http.StatusServiceUnavailable)
				return
			}
			_, _ = io.WriteString(w, `{"payload":"dGVzdA=="}`)
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer crypto.Close()
	defer func() {
		select {
		case <-release:
		default:
			close(release)
		}
	}()
	name := fmt.Sprintf("sampling_lock_test_%d", time.Now().UnixNano())
	vault := &Vault{db: client.Database(name), cryptoURL: crypto.URL, http: crypto.Client()}
	t.Cleanup(func() {
		cleanup, stop := context.WithTimeout(context.Background(), 5*time.Second)
		defer stop()
		if err := vault.db.Drop(cleanup); err != nil {
			t.Error("drop temporary sampling database:", err)
		}
	})
	if _, err := vault.db.Collection("live_sampling_settings").InsertOne(ctx, bson.M{"_id": "sampling", "enabled": true}); err != nil {
		t.Fatal(err)
	}
	sampling, err := NewLiveSampling(ctx, vault, NewDataset().Devices[:1])
	if err != nil {
		t.Fatal(err)
	}
	before := time.Date(2026, 12, 7, 23, 50, 0, 0, liveZone)
	next := before.Add(LiveSampleInterval)
	sampling.sampleTick(ctx, before)
	if snapshot := sampling.Snapshot(); snapshot.Batches != 1 || !snapshot.LastAt.Equal(before) {
		t.Fatalf("seed sample did not commit: batches=%d, last=%s, error=%s", snapshot.Batches, snapshot.LastAt, sampling.Status().Error)
	}

	blockProfile.Store(true)
	done := make(chan struct{})
	go func() { defer close(done); sampling.sampleTick(ctx, next) }()
	select {
	case <-entered:
	case <-ctx.Done():
		t.Fatal("new day did not begin data-key encryption")
	}
	type readerResult struct {
		snapshot LiveSnapshot
		status   LiveSamplingStatus
	}
	read := make(chan readerResult, 1)
	go func() { read <- readerResult{sampling.Snapshot(), sampling.Status()} }()
	select {
	case current := <-read:
		if current.snapshot.Batches != 1 || !current.snapshot.LastAt.Equal(before) ||
			current.status.LastAt == nil || !current.status.LastAt.Equal(before) {
			t.Fatalf("reader did not see the last committed batch: %+v", current)
		}
	case <-time.After(time.Second):
		t.Fatal("snapshot reader blocked while the data key was being encrypted")
	}

	duplicate := make(chan struct{})
	go func() { defer close(duplicate); sampling.sampleTick(ctx, next) }()
	close(release)
	for _, ch := range []chan struct{}{done, duplicate} {
		select {
		case <-ch:
		case <-ctx.Done():
			t.Fatal("sampling did not finish")
		}
	}

	failed := next.AddDate(0, 0, 1)
	failEncryption.Store(true)
	sampling.sampleTick(ctx, failed)
	if snapshot := sampling.Snapshot(); snapshot.Batches != 2 || !snapshot.LastAt.Equal(next) || sampling.Status().Error == "" {
		t.Fatalf("failed write changed the committed snapshot: batches=%d, last=%s", snapshot.Batches, snapshot.LastAt)
	}
	failEncryption.Store(false)
	sampling.sampleTick(ctx, failed)
	if snapshot := sampling.Snapshot(); snapshot.Batches != 3 || !snapshot.LastAt.Equal(failed) || sampling.Status().Error != "" {
		t.Fatalf("retry did not commit exactly one batch: batches=%d, last=%s", snapshot.Batches, snapshot.LastAt)
	}
	status, err := sampling.SetEnabled(ctx, false)
	if err != nil || status.Enabled {
		t.Fatalf("pause did not persist: status=%+v, error=%v", status, err)
	}
	sampling.sampleTick(ctx, failed.Add(LiveSampleInterval))
	if snapshot := sampling.Snapshot(); snapshot.Batches != 3 || !snapshot.LastAt.Equal(failed) {
		t.Fatalf("sampler wrote after pausing: batches=%d, last=%s", snapshot.Batches, snapshot.LastAt)
	}
}

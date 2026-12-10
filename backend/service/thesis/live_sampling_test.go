package thesis

import (
	"context"
	"errors"
	"fmt"
	"os"
	"strconv"
	"testing"
	"time"

	"go.mongodb.org/mongo-driver/bson"
)

func TestLiveSamplingIncidentLimitAndEvidence(t *testing.T) {
	devices := NewDataset().Devices
	at := time.Date(2026, 12, 7, 0, 0, 0, 0, liveZone)
	alertDays := 0
	for day := 0; day < 14; day++ {
		seen := make(map[string]bool)
		bySeverity := make(map[string]int)
		normal := 0
		for slot := 0; slot < 144; slot++ {
			stamp := at.AddDate(0, 0, day).Add(time.Duration(slot) * LiveSampleInterval)
			latest, alerts := makeLiveSample(devices, stamp, seen)
			if len(latest) != len(devices) {
				t.Fatalf("sample length = %d, want %d", len(latest), len(devices))
			}
			for _, device := range latest {
				if device.Status == "normal" {
					normal++
				}
				for _, alert := range alerts {
					if device.Code != alert.DeviceCode {
						continue
					}
					if seen[alert.ID] || !breachesThreshold(alert, device.Latest[alert.Metric]) || alert.Value != 0 {
						t.Fatalf("alert did not match a new sampled breach: %+v", alert)
					}
					seen[alert.ID] = true
					bySeverity[alert.Severity]++
				}
			}
		}
		if normal == 0 || bySeverity["critical"] != 1 || bySeverity["warning"] > 1 {
			t.Fatalf("daily simulated outcomes = %d normal, %v alerts", normal, bySeverity)
		}
		if bySeverity["warning"] > 0 {
			alertDays++
		}
	}
	if alertDays == 0 || alertDays == 14 {
		t.Fatalf("expected both single-incident and two-incident days, got %d two-incident days", alertDays)
	}
}

func TestLiveVaultIntegration(t *testing.T) {
	revisionText := os.Getenv("THESIS_TEST_LIVE_REVISION")
	if revisionText == "" {
		t.Skip("set THESIS_TEST_LIVE_REVISION to the current local access revision")
	}
	revision, err := strconv.ParseInt(revisionText, 10, 64)
	if err != nil || revision < 1 {
		t.Fatal("invalid integration revision")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 25*time.Second)
	defer cancel()
	vault, err := OpenVault(ctx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = vault.Close(context.Background()) })
	name := fmt.Sprintf("industrial_live_test_%d", time.Now().UnixNano())
	vault.db = vault.client.Database(name)
	t.Cleanup(func() {
		cleanup, stop := context.WithTimeout(context.Background(), 5*time.Second)
		defer stop()
		if err := vault.db.Drop(cleanup); err != nil {
			t.Error("drop temporary sampling database:", err)
		}
	})
	s, err := NewLiveSampling(ctx, vault, NewDataset().Devices)
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now().In(liveZone)
	from := time.Date(now.Year(), now.Month(), now.Day(), 23, 50, 0, 0, liveZone).AddDate(0, 0, -11)
	if s.Status().Enabled {
		t.Fatal("new simulator must be paused")
	}
	stamps := []time.Time{from, from, from.Add(LiveSampleInterval), from.Add(2 * LiveSampleInterval)}
	for day := 2; day < 10; day++ {
		stamps = append(stamps, from.AddDate(0, 0, day))
	}
	for _, at := range stamps {
		if err := s.sample(ctx, at); err != nil {
			t.Fatal("sample:", err)
		}
	}
	if count, err := vault.liveBatches().CountDocuments(ctx, bson.M{}); err != nil || count != 11 {
		t.Fatalf("batches = %d, err %v", count, err)
	}
	code := hydraulicStationCode
	testID := fmt.Sprintf("sandbox-live-%d", time.Now().UnixNano())
	identity := VaultIdentity{Username: testID, Actor: "data", Revision: revision,
		Attributes: []string{"actor:data", TelemetryAttribute(hydraulicStationCode), TelemetryAttribute(draftFan2Code)}}
	audited := 0
	record := func(_ VaultRef, _ VaultTiming, err error) error {
		audited++
		return nil
	}
	points, err := s.History(ctx, code, from, from.Add(2*LiveSampleInterval), identity, record)
	if err != nil || len(points) != 3 || audited != 2 {
		t.Fatalf("points %d, day segments %d, error %v", len(points), audited, err)
	}
	if points[0].SampleMinutes != 10 || points[0].Values["pressure"] == 0 {
		t.Fatal("missing authenticated live pressure")
	}
	audited = 0
	points, err = s.History(ctx, code, from, from.AddDate(0, 0, 9), identity, record)
	if err != nil || len(points) != 11 || audited != 10 {
		t.Fatalf("ten day window: points %d, day segments %d, error %v", len(points), audited, err)
	}
	peer, err := s.History(ctx, draftFan2Code, from, from.AddDate(0, 0, 9), identity, record)
	if err != nil || len(peer) != len(points) {
		t.Fatalf("peer points %d, error %v", len(peer), err)
	}
	for i, sample := range points {
		if !sample.Time.Equal(peer[i].Time) {
			t.Fatal("peer timestamps do not align")
		}
	}
	_, err = s.History(ctx, coolingPumpCode, from, from, identity, record)
	if !errors.Is(err, ErrVaultPolicy) {
		t.Fatalf("unexpected result for unauthorized device: %v", err)
	}
	started, err := s.SetEnabled(ctx, true)
	if err != nil || !started.Enabled || started.LastAt == nil {
		t.Fatalf("start = %+v, error %v", started, err)
	}
	stopped, err := s.SetEnabled(ctx, false)
	if err != nil || stopped.Enabled || stopped.LastAt == nil || !started.LastAt.Equal(*stopped.LastAt) {
		t.Fatalf("pause = %+v, error %v", stopped, err)
	}
	if count, err := vault.liveBatches().CountDocuments(ctx, bson.M{}); err != nil || count != 12 {
		t.Fatalf("start should add one batch and pause none: count %d, error %v", count, err)
	}
	restarted, err := NewLiveSampling(ctx, vault, NewDataset().Devices)
	if err != nil {
		t.Fatal(err)
	}
	_, latest := restarted.Bounds()
	if _, err := vault.latestLive().UpdateByID(ctx, latestProjectionID, bson.M{"$set": bson.M{"sampledAt": latest}}); err != nil {
		t.Fatal(err)
	}
	if err := restarted.RestoreLatest(ctx); err != nil {
		t.Fatal(err)
	}
	if err := restarted.publishLatest(ctx, liveBatch{At: from}); err != nil {
		t.Fatal(err)
	}
	var latestFields bson.M
	if err := vault.latestLive().FindOne(ctx, bson.M{"_id": latestProjectionID, "batch._id": latest}).Decode(&latestFields); err != nil {
		t.Fatalf("latest snapshot was replaced by an older sample: %v", err)
	}
	if _, exists := latestFields["sampledAt"]; exists {
		t.Fatal("latest snapshot still stores the duplicate time")
	}
	audited = 0
	points, err = restarted.LatestReading(ctx, code, latest, identity, record)
	if err != nil || len(points) != 1 || audited != 1 || !points[0].Time.Equal(latest) || points[0].Values["pressure"] == 0 {
		t.Fatalf("latest fallback: points %d, audits %d, error %v", len(points), audited, err)
	}
	if _, err := restarted.LatestReading(ctx, coolingPumpCode, latest, identity, record); !errors.Is(err, ErrVaultPolicy) {
		t.Fatalf("latest fallback allowed an unauthorized device: %v", err)
	}
}

func TestPreviewRoleAndDeviceScopes(t *testing.T) {
	settings := AccessSettings{Revision: 9,
		Groups: []AssetGroup{{ID: "production"}, {ID: "flue"}},
		Devices: []GroupMember{{Code: ReheatFurnace1Code, GroupID: "production"},
			{Code: InducedDraftFanCode, GroupID: "flue"}, {Code: draftFan2Code, GroupID: "flue"}},
		Roles: []AccessRole{
			{ID: "operator", Scope: "device", Permissions: []string{ViewTrends, UseAnalysis}},
			{ID: "viewer", Scope: "device", Permissions: []string{ViewAssets, ReadKnowledgeL2, UseAnalysis}},
			{ID: "auditor", Scope: "platform", Permissions: []string{ViewAudit}},
		},
	}
	access, err := PreviewAccess(settings, []RoleGrant{
		{RoleID: "operator", DeviceCode: ReheatFurnace1Code}, {RoleID: "viewer", GroupID: "flue"}, {RoleID: "auditor"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if !access.AllowsTelemetry(ReheatFurnace1Code, true) || access.AllowsTelemetry(InducedDraftFanCode, true) ||
		access.Has(ViewReplay, ReadTelemetry) || !access.Has(ViewAudit, ManageAccess) || access.Has(ViewSecurity, ManageAccess) {
		t.Fatalf("granular capabilities were mixed: %+v", access)
	}
	levels := KnowledgeLevels(access, InducedDraftFanCode)
	if len(levels) != 1 || levels[0] != 2 {
		t.Fatalf("explicit L2 grant yielded %v", levels)
	}
	if _, err := PreviewAccess(settings, []RoleGrant{{RoleID: "auditor", GroupID: "flue"}}); !errors.Is(err, ErrInvalidAccess) {
		t.Fatalf("scoped platform grant must be denied: %v", err)
	}
}

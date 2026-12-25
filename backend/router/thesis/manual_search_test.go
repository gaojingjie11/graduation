package thesis

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"

	"golang.org/x/crypto/bcrypt"
	data "ruitong-new-service/service/thesis"
)

type manualTestVault struct {
	entries    []data.ManualEntry
	bodies     map[string][]byte
	identities []data.VaultIdentity
	fail       bool
}

func (v *manualTestVault) ManualCatalog(data.Dataset) ([]data.ManualEntry, error) {
	if v.fail {
		return nil, data.ErrVaultStorage
	}
	return v.entries, nil
}
func (v *manualTestVault) Read(_ context.Context, ref data.VaultRef, id data.VaultIdentity) ([]byte, data.VaultTiming, error) {
	v.identities = append(v.identities, id)
	return bytes.Clone(v.bodies[ref.ID]), data.VaultTiming{}, nil
}
func (v *manualTestVault) add(level int, numeric bool, devices ...string) {
	c := data.ManualChunk{ManualScope: data.ManualScope{ID: fmt.Sprintf("doc#%d", len(v.entries)+1), Level: level, Devices: devices, Telemetry: numeric}, Title: "title", Content: "private text", Source: "test"}
	body, _ := json.Marshal(c)
	entry := data.ManualEntry{ManualScope: c.ManualScope, Digest: fmt.Sprintf("%x", sha256.Sum256(body))}
	v.entries = append(v.entries, entry)
	v.bodies[entry.Ref().ID] = body
}

type manualTestAccounts struct {
	scopedTestAccounts
	auditError error
}

func (a *manualTestAccounts) RecordVaultAudit(context.Context, data.VaultAudit) error {
	return a.auditError
}

func TestManualSearchDelegationAndGates(t *testing.T) {
	hash, err := bcrypt.GenerateFromPassword([]byte("test-password"), bcrypt.MinCost)
	if err != nil {
		t.Fatal(err)
	}
	perms := []string{data.ReadAssets, data.UseAnalysis, data.ReadKnowledge, data.ReadKnowledgeL3}
	store := &manualTestAccounts{scopedTestAccounts: scopedTestAccounts{
		testAccounts: testAccounts{"mixed": {Username: "mixed", PasswordHash: hash}},
		access: data.Access{Revision: 42, Permissions: perms, Devices: map[string]data.DeviceAccess{
			"IDF-01": {Permissions: perms}, "RHF-01": {Permissions: append(slices.Clone(perms), data.ReadTelemetry)},
		}}}}
	vault := &manualTestVault{bodies: map[string][]byte{}}
	vault.add(1, false)
	vault.add(2, false, "IDF-01")
	vault.add(3, true, "RHF-01", "IDF-01")
	vault.add(3, false, "IDF-01")
	engine, err := newEngine(store, testKey, bytes.Repeat([]byte("s"), 32), vault)
	if err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest(http.MethodPost, "/api/thesis/login", strings.NewReader(`{"username":"mixed","password":"test-password"}`))
	req.Header.Set("Content-Type", "application/json")
	login := httptest.NewRecorder()
	engine.ServeHTTP(login, req)
	var session struct{ Data struct{ Token string } }
	if json.Unmarshal(login.Body.Bytes(), &session) != nil || session.Data.Token == "" {
		t.Fatalf("login %d", login.Code)
	}
	token := session.Data.Token
	path := "/knowledge/search?focus=现场SOP&devices=IDF-01,RHF-01"
	check := func(path, token, assertion string, status int) {
		t.Helper()
		res := scopedRequest(engine, http.MethodGet, path, token, assertion)
		if res.Code != status {
			t.Fatalf("expected %d got %d", status, res.Code)
		}
		if status != 200 {
			if strings.Contains(res.Body.String(), "private text") {
				t.Fatal("leaked text")
			}
			return
		}
		var out struct {
			Data struct {
				Chunks                                         []data.ManualChunk
				LockedHighClearanceCount, LockedTelemetryCount int
			}
		}
		if json.Unmarshal(res.Body.Bytes(), &out) != nil || len(out.Data.Chunks) != 2 || out.Data.Chunks[0].ID != "doc#1" || out.Data.Chunks[1].ID != "doc#4" || out.Data.LockedHighClearanceCount != 1 || out.Data.LockedTelemetryCount != 1 {
			t.Fatal("wrong scope")
		}
	}
	check(path, "", "", 401)
	check("/knowledge/search?devices=IDF-01", token, "", 400)
	check(path+",FM-01", token, "", 403)
	check(path, token, "", 200)
	for _, actor := range []string{"data", "coordinator", "maintenance"} {
		bearer, assertion := testDelegation(t, engine, token, "mixed", actor)
		status := 403
		if actor == "maintenance" {
			status = 200
		}
		check("/agent"+path, bearer, assertion, status)
	}
	if len(vault.identities) != 4 {
		t.Fatal("unexpected reads")
	}
	for i, id := range vault.identities {
		if id.Actor != []string{"human", "maintenance"}[i/2] || id.Purpose != []string{"l1", "l3"}[i%2] || id.Revision != 42 || slices.Contains(id.Attributes, data.TelemetryAttribute("RHF-01")) {
			t.Fatal("wrong identity")
		}
	}
	vault.fail = true
	check(path, token, "", 503)
	vault.fail = false
	store.auditError = data.ErrVaultRevision
	check(path, token, "", 403)
	store.auditError = nil
	bearer, assertion := testDelegation(t, engine, token, "mixed", "maintenance")
	scoped := "/agent" + path + "&scope="
	check(scoped+"invalid", bearer, assertion, 400)
	check("/agent"+path+",FM-01&scope=equipment", bearer, assertion, 403)
	check(path+"&scope=equipment", token, "", 400)
	// RHF-01 has no readable dedicated chapter yet. Retain the general one.
	check(scoped+"equipment", bearer, assertion, 200)
	vault.add(1, false, "RHF-01")
	vault.add(1, false, "RHF-01", "IDF-01")
	for _, tc := range []struct {
		scope string
		reads int
	}{{"equipment", 3}, {"individual", 2}} {
		vault.identities = nil
		res := scopedRequest(engine, http.MethodGet, scoped+tc.scope, bearer, assertion)
		if res.Code != http.StatusOK || len(vault.identities) != tc.reads ||
			strings.Contains(res.Body.String(), `"id":"doc#1"`) ||
			!strings.Contains(res.Body.String(), `"lockedTelemetryCount":1`) ||
			!strings.Contains(res.Body.String(), `"lockedHighClearanceCount":1`) {
			t.Fatalf("scope %q: status %d, reads %d", tc.scope, res.Code, len(vault.identities))
		}
	}
	check(path+"&scope=general", token, "", 400)
	vault.identities = nil
	check("/agent"+path+",FM-01&scope=general", bearer, assertion, 403)
	if len(vault.identities) != 0 {
		t.Fatal("unauthorized general search decrypted chapters")
	}
	res := scopedRequest(engine, http.MethodGet, scoped+"general", bearer, assertion)
	if res.Code != 200 || len(vault.identities) != 1 || !strings.Contains(res.Body.String(), `"id":"doc#1"`) {
		t.Fatal("expected only general chapter")
	}
	store.auditError = data.ErrVaultRevision
	check(scoped+"general", bearer, assertion, 403)
	store.auditError = nil
	vault.bodies[vault.entries[3].Ref().ID] = []byte("bad")
	check(path, token, "", 502)
}

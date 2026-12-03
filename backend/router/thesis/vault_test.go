package thesis

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"testing"

	data "ruitong-new-service/service/thesis"
)

type testVault struct {
	err  error
	read int
}

func (v *testVault) Read(_ context.Context, _ data.VaultRef, _ data.VaultIdentity) ([]byte, data.VaultTiming, error) {
	v.read++
	points := make([]data.Point, 0, 288)
	for _, point := range data.NewDataset().History["RHF-01"] {
		if data.IsVaultTime("RHF-01", point.Time) {
			points = append(points, point)
		}
	}
	payload, err := json.Marshal(points)
	if err != nil {
		return nil, data.VaultTiming{}, err
	}
	return payload, data.VaultTiming{Storage: 1, ABEAlgo: 2, ABERPC: 3, AES: 0.04}, v.err
}

type auditAccounts struct {
	testAccounts
	fail   bool
	audits []data.VaultAudit
}

func (a *auditAccounts) RecordVaultAudit(_ context.Context, event data.VaultAudit) error {
	if a.fail {
		return errors.New("audit db unavailable")
	}
	a.audits = append(a.audits, event)
	return nil
}

func TestVaultHistoryFailsClosedWithoutStorageCryptoOrAudit(t *testing.T) {
	accounts := &auditAccounts{testAccounts: testAccounts{"operator": {Username: "operator"}}}
	vault := &testVault{}
	key := bytes.Repeat([]byte("s"), 32)
	engine, err := newEngine(accounts, testKey, key, vault)
	if err != nil {
		t.Fatal(err)
	}
	token, err := (&api{key: key}).signToken("operator", 0)
	if err != nil {
		t.Fatal(err)
	}
	query := url.Values{"from": {data.VaultStart.Format("2006-01-02T15:04:05Z07:00")},
		"to": {data.VaultEnd.Add(-data.SampleInterval).Format("2006-01-02T15:04:05Z07:00")}}
	path := "/devices/RHF-01/history?" + query.Encode()
	for _, tc := range []struct {
		err       error
		failAudit bool
		status    int
	}{
		{nil, false, http.StatusOK},
		{data.ErrVaultPolicy, false, http.StatusForbidden},
		{data.ErrVaultCrypto, false, http.StatusServiceUnavailable},
		{data.ErrVaultStorage, false, http.StatusServiceUnavailable},
		{data.ErrVaultAuth, false, http.StatusBadGateway},
		{nil, true, http.StatusServiceUnavailable},
	} {
		accounts.fail = tc.failAudit
		vault.err = tc.err
		res := scopedRequest(engine, http.MethodGet, path, token, "")
		var response struct{ Data []data.Point }
		if err := json.Unmarshal(res.Body.Bytes(), &response); err != nil {
			t.Fatal(err)
		}
		if res.Code != tc.status || ((res.Code == 200) != (len(response.Data) == 288)) ||
			(res.Code != 200 && len(response.Data) != 0) {
			t.Fatalf("result %d with %d points, expected %d", res.Code, len(response.Data), tc.status)
		}
		if res.Result().Header.Get("X-Thesis-Vault-Timing") == "" {
			t.Fatal("missing vault timing")
		}
	}
	if len(accounts.audits) != 5 || vault.read != 6 {
		t.Fatal("unexpected audit/read count")
	}
}

package thesis

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"slices"
	"time"
)

type VaultIdentity struct {
	Purpose    string
	Username   string
	Actor      string
	Revision   int64
	Attributes []string
}

type IssuedVaultKey struct {
	Purpose    string   `json:"purpose,omitempty"`
	KeyID      string   `json:"keyId"`
	ParamsID   string   `json:"paramsId"`
	SubjectID  string   `json:"subjectId"`
	Revision   int64    `json:"revision"`
	Attributes []string `json:"attributes"`
	KeyBytes   int64    `json:"skBytes"`
	VectorHash string   `json:"oHash"`
	ExtractMS  float64  `json:"extractMs"`
}

var errVaultKeyMissing = errors.New("KEY_NOT_ISSUED")

func (v *Vault) unwrap(ctx context.Context, env vaultRecord, identity VaultIdentity, timing *VaultTiming) (cryptoResult, error) {
	subject := fmt.Sprintf("%x", sha256.Sum256([]byte(identity.Username+"#"+identity.Actor)))
	keyID := fmt.Sprintf("%x", sha256.Sum256(fmt.Appendf(nil, "industrial-key-v1\n%s\n%s\n%d", env.ParamsID, subject, identity.Revision)))
	if identity.Purpose != "" {
		keyID = fmt.Sprintf("%x", sha256.Sum256(fmt.Appendf(nil, "industrial-key-v2\n%s\n%s\n%d\n%s", env.ParamsID, subject, identity.Revision, identity.Purpose)))
	}
	valid := func(key IssuedVaultKey) bool {
		return key.KeyID == keyID && key.ParamsID == env.ParamsID && key.SubjectID == subject && key.Revision == identity.Revision && key.KeyBytes > 0 && len(key.VectorHash) == 64 &&
			key.Purpose == identity.Purpose && (identity.Purpose == "" || slices.Equal(key.Attributes, identity.Attributes))
	}
	timing.KeyID = keyID
	input := map[string]any{"paramsId": env.ParamsID, "keyId": keyID, "payload": map[string]any{
		"policy": env.Policy, "ciphertext": env.Wrapped,
	}}
	decap := func() (cryptoResult, error) {
		start := time.Now()
		reply, err := v.crypto(ctx, "/crypto/decaps", input, identity.Revision)
		elapsed := millis(start)
		if identity.Purpose != "" && err == nil && reply.KeyID == "" {
			clear(reply.DEK)
			return cryptoResult{}, ErrVaultCrypto
		}
		if reply.KeyID != "" {
			key := reply.IssuedVaultKey
			if !valid(key) {
				clear(reply.DEK)
				return cryptoResult{}, ErrVaultCrypto
			}
			timing.Issued = &key
		}
		algorithm := max(0, min(elapsed, reply.ABEAlgo))
		timing.ABEAlgo += algorithm
		timing.ABERPC += elapsed - algorithm
		return reply, err
	}
	result, err := decap()
	if !errors.Is(err, errVaultKeyMissing) {
		return result, err
	}

	start := time.Now()
	issue := map[string]any{
		"paramsId": env.ParamsID, "subjectId": subject, "revision": identity.Revision, "attributes": identity.Attributes,
	}
	if identity.Purpose != "" {
		issue["purpose"] = identity.Purpose
	}
	issued, err := v.crypto(ctx, "/crypto/extract", issue, 0)
	timing.KeyIssue = millis(start)
	if err != nil {
		return cryptoResult{}, err
	}
	key := issued.IssuedVaultKey
	if !valid(key) {
		return cryptoResult{}, ErrVaultCrypto
	}
	timing.Issued = &key
	result, err = decap()
	if errors.Is(err, errVaultKeyMissing) {
		err = ErrVaultCrypto
	}
	return result, err
}

package thesis

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"errors"
	"fmt"
	"path/filepath"
	"strings"
)

// ConfigureEvaluation opts a dedicated loopback gateway into the benchmark corpus.
func (v *Vault) ConfigureEvaluation(ctx context.Context, scheme, state string, reader, signer int) error {
	if (scheme != LatticeVaultScheme && scheme != PairingVaultScheme) || !filepath.IsAbs(state) ||
		reader < 1024 || reader > 65535 || signer < 1024 || signer > 65535 || reader == signer ||
		reader == 8094 || reader == 8095 || signer == 8094 || signer == 8095 {
		return errors.New("invalid evaluation configuration")
	}
	first, err := readVaultPrivate(filepath.Join(state, "rpc.token"))
	if err != nil {
		return err
	}
	second, err := readVaultPrivate(filepath.Join(state, "signer.token"))
	if err != nil {
		return err
	}
	token, signToken := strings.TrimSpace(string(first)), strings.TrimSpace(string(second))
	if len(token) != 64 || len(signToken) != 64 || token == signToken {
		return errors.New("evaluation credentials must be distinct")
	}
	v.cryptoURL = fmt.Sprintf("http://127.0.0.1:%d", reader)
	v.signerURL = fmt.Sprintf("http://127.0.0.1:%d", signer)
	v.token, v.signerToken = token, signToken
	profile, err := v.crypto(ctx, "/crypto/profile", nil, 0)
	if err != nil || profile.ParamsID == "" {
		return ErrVaultCrypto
	}
	v.evalScheme, v.evalParams = scheme, profile.ParamsID
	return nil
}

// EvaluationScheme is empty on the main gateway and set on isolated evaluation gateways.
func (v *Vault) EvaluationScheme() string { return v.evalScheme }

func (v *Vault) recordID(ref VaultRef) string {
	if v.evalScheme == "" {
		return ref.ID
	}
	return "sandbox_evaluation/" + v.evalScheme + "/" + v.evalParams + "/" + ref.ID
}

func (v *Vault) authenticateWrap(record vaultRecord) []byte {
	tag := hmac.New(sha256.New, []byte(v.token))
	tag.Write(record.aad())
	return tag.Sum(nil)
}

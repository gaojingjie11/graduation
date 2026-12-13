package thesis

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"
)

const (
	// LatticeVaultScheme identifies the online RCR-CP-ABE engine.
	LatticeVaultScheme = "lattice_rcr_cpabe"
	// PairingVaultScheme identifies the historical BSW07 comparison engine.
	PairingVaultScheme = "pairing_bsw07"
)

// VaultParameters describes the running public parameter profile.
type VaultParameters struct {
	N            int     `json:"n"`
	Q            int     `json:"q"`
	SubjectMode  string  `json:"subjectMode"`
	NoiseSigma   float64 `json:"noiseSigma"`
	UniverseSize int     `json:"universeSize"`
}

// VaultMatrix identifies the leaf labels and rows generated for a protected resource.
type VaultMatrix struct {
	Labels []string `json:"labels"`
	Rows   [][]int  `json:"rows"`
}

// VaultPolicyView is a resource policy and its computed reconstruction matrix.
type VaultPolicyView struct {
	ResourceID string      `json:"resourceId"`
	Title      string      `json:"title"`
	Expression string      `json:"expression"`
	Matrix     VaultMatrix `json:"matrix"`
}

// VaultSecurityView reports the real profile, policies and recent issuance metadata.
type VaultSecurityView struct {
	ParamsID   string             `json:"paramsId"`
	Scheme     string             `json:"scheme"`
	Parameters VaultParameters    `json:"parameters"`
	Policies   []VaultPolicyView  `json:"policies"`
	Keys       []VaultSubjectView `json:"keys"`
}

// VaultSubjectView exposes issuance metadata without secret-key material.
type VaultSubjectView struct {
	KeyID      string    `json:"keyId"`
	ParamsID   string    `json:"paramsId"`
	Username   string    `json:"username"`
	Name       string    `json:"name"`
	Actor      string    `json:"actor"`
	Revision   int64     `json:"revision"`
	Attributes []string  `json:"attributes"`
	KeyBytes   int64     `json:"keyBytes"`
	VectorHash string    `json:"vectorHash"`
	ExtractMS  float64   `json:"extractMs"`
	Scheme     string    `json:"scheme"`
	Sandbox    bool      `json:"isSandbox"`
	IssuedAt   time.Time `json:"issuedAt"`
}

// VaultSandboxSubject describes one isolated subject credential in a sandbox verification.
type VaultSandboxSubject struct {
	Label         string   `json:"label"`
	Attributes    []string `json:"attributes"`
	OHash         string   `json:"oHash"`
	PolicyMatched bool     `json:"policyMatched"`
	Decrypted     bool     `json:"decrypted"`
}

// VaultCollusionCheck records the cryptographic spliced-key collusion verification in Scenario D.
type VaultCollusionCheck struct {
	UnionAttributes        []string `json:"unionAttributes"`
	UnionMatched           bool     `json:"unionMatched"`
	DistinctVectors        bool     `json:"distinctVectors"`
	SplicedDecapsAttempted bool     `json:"splicedDecapsAttempted"`
	GCMAuthPassed          bool     `json:"gcmAuthPassed"`
	ControlPassed          bool     `json:"controlPassed"`
	LeakedBytes            int      `json:"leakedBytes"`
}

// VaultSandboxResult contains the fixed-case verification result and no secrets.
type VaultSandboxResult struct {
	Case           string                `json:"case"`
	Policy         string                `json:"policy"`
	Decision       string                `json:"decision"`
	Verified       bool                  `json:"verified"`
	Attempts       int                   `json:"attempts"`
	ElapsedMS      float64               `json:"elapsedMs"`
	Timing         VaultTiming           `json:"timing,omitempty"`
	Subjects       []VaultSandboxSubject `json:"subjects,omitempty"`
	CollusionCheck *VaultCollusionCheck  `json:"collusionCheck,omitempty"`
}

// SecurityView retrieves public metadata and computes policy matrices in the active engine.
func (v *Vault) SecurityView(ctx context.Context) (VaultSecurityView, error) {
	profile, err := v.crypto(ctx, "/crypto/profile", nil, 0)
	if err != nil {
		return VaultSecurityView{}, err
	}
	if profile.ParamsID == "" || profile.Parameters == nil {
		return VaultSecurityView{}, ErrVaultCrypto
	}
	sample := TelemetryVaultRef()
	policies := []VaultPolicyView{{ResourceID: sample.ID, Title: "1 号加热炉 · 单日历史采样", Expression: sample.Policy}}
	if v.evalScheme != "" {
		for _, chapter := range VaultChapters {
			ref := chapter.Ref()
			policies = append(policies, VaultPolicyView{ResourceID: ref.ID, Title: chapter.Title, Expression: ref.Policy})
		}
	} else {
		entries, err := v.ManualCatalog(NewDataset())
		if err != nil {
			return VaultSecurityView{}, err
		}
		for _, entry := range entries {
			ref := entry.Ref()
			policies = append(policies, VaultPolicyView{ResourceID: ref.ID, Title: entry.DisplayLabel(), Expression: ref.Policy})
		}
	}
	// The crypto endpoint accepts up to 24 policies per request.
	for start := 0; start < len(policies); start += 24 {
		batch := policies[start:min(start+24, len(policies))]
		expressions := make([]string, len(batch))
		for i, p := range batch {
			expressions[i] = p.Expression
		}
		matrices, err := v.crypto(ctx, "/crypto/security/policies", map[string]any{"paramsId": profile.ParamsID, "policies": expressions}, 0)
		if err != nil || len(matrices.Matrices) != len(batch) {
			return VaultSecurityView{}, ErrVaultCrypto
		}
		for i, matrix := range matrices.Matrices {
			batch[i].Matrix = matrix
		}
	}
	return VaultSecurityView{ParamsID: profile.ParamsID, Scheme: LatticeVaultScheme, Parameters: *profile.Parameters, Policies: policies}, nil
}

// RecentVaultSubjectKeys returns the newest 50 issuances, with sandbox records marked.
func (a *Accounts) RecentVaultSubjectKeys(ctx context.Context) ([]VaultSubjectView, error) {
	rows, err := a.pool.Query(ctx, `SELECT key_id,params_id,k.username,COALESCE(u.name,k.username),agent_role,access_revision,attributes,
		sk_bytes,o_hash,extract_ms,scheme,is_sandbox,issued_at FROM abe_subject_keys k
		LEFT JOIN users u ON u.username=k.username
		ORDER BY issued_at DESC,key_id DESC LIMIT 50`)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (VaultSubjectView, error) {
		var key VaultSubjectView
		err := row.Scan(&key.KeyID, &key.ParamsID, &key.Username, &key.Name, &key.Actor, &key.Revision, &key.Attributes,
			&key.KeyBytes, &key.VectorHash, &key.ExtractMS, &key.Scheme, &key.Sandbox, &key.IssuedAt)
		return key, err
	})
}

// RunVaultSandbox invokes a fixed test using an ephemeral key authority.
func (v *Vault) RunVaultSandbox(ctx context.Context, scenario string) (VaultSandboxResult, error) {
	reply, err := v.crypto(ctx, "/crypto/security/sandbox", map[string]string{"scenario": scenario}, 0)
	if err != nil {
		return VaultSandboxResult{}, err
	}
	result := reply.Sandbox
	if !result.Verified || result.Case != scenario || result.Policy == "" {
		return VaultSandboxResult{}, ErrVaultCrypto
	}
	return result, nil
}

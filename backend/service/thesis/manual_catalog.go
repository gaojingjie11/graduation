package thesis

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
)

// ManualScope is the only per-chapter information the gateway needs before
// decryption. Titles, search aliases and text stay in the encrypted object.
type ManualScope struct {
	ID        string   `json:"id"`
	Level     int      `json:"level"`
	Devices   []string `json:"devices"`
	Telemetry bool     `json:"telemetry"`
}

type ManualChunk struct {
	ManualScope
	Title   string   `json:"title"`
	Source  string   `json:"source"`
	Content string   `json:"content"`
	Aliases []string `json:"aliases"`
}

type ManualEntry struct {
	ManualScope
	Digest string `json:"digest"`
}

var manualID = regexp.MustCompile(`^[a-z0-9-]{1,96}#[1-9][0-9]*$`)
var manualDigest = regexp.MustCompile(`^[0-9a-f]{64}$`)

func (e ManualEntry) Ref() VaultRef {
	leaves := []string{"(actor:human OR actor:maintenance)"}
	for _, code := range e.Devices {
		leaves = append(leaves, manualAttribute(e.Level, code, e.Telemetry))
	}
	if len(e.Devices) == 0 {
		leaves = append(leaves, generalManual)
	}
	return VaultRef{"knowledge:" + e.ID + "@" + e.Digest, fmt.Sprintf("knowledge_l%d", e.Level), strings.Join(leaves, " AND ")}
}

func (e ManualEntry) Decode(raw []byte) (ManualChunk, error) {
	var chunk ManualChunk
	if fmt.Sprintf("%x", sha256.Sum256(raw)) != e.Digest || json.Unmarshal(raw, &chunk) != nil ||
		chunk.ID != e.ID || chunk.Level != e.Level || chunk.Telemetry != e.Telemetry || !slices.Equal(chunk.Devices, e.Devices) {
		return ManualChunk{}, ErrVaultAuth
	}
	return chunk, nil
}

func validateManuals(entries []ManualEntry, data Dataset) error {
	if len(entries) == 0 || len(entries) > 4096 {
		return ErrVaultAuth
	}
	seen := make(map[string]bool)
	for _, e := range entries {
		if !manualID.MatchString(e.ID) || seen[e.ID] || !manualDigest.MatchString(e.Digest) || e.Level < 1 || e.Level > 3 ||
			e.Devices == nil || (len(e.Devices) == 0 && (e.Telemetry || e.Level != 1)) {
			return ErrVaultAuth
		}
		seen[e.ID] = true
		for i, code := range e.Devices {
			if _, ok := data.History[code]; !ok || slices.Contains(e.Devices[:i], code) {
				return ErrVaultAuth
			}
		}
	}
	return nil
}

func (v *Vault) ManualCatalog(data Dataset) ([]ManualEntry, error) {
	raw, err := readVaultPrivate(v.catalogPath)
	if err != nil {
		return nil, ErrVaultStorage
	}
	var entries []ManualEntry
	if json.Unmarshal(raw, &entries) != nil || validateManuals(entries, data) != nil {
		return nil, ErrVaultAuth
	}
	return entries, nil
}

// PublishManuals validates the entire input before writing immutable objects.
// Only switch the private catalog after all writes and read-backs succeed.
func (v *Vault) PublishManuals(ctx context.Context, input io.Reader) (int, error) {
	if v.evalScheme != "" || v.catalogPath == "" {
		return 0, ErrVaultPolicy
	}
	const limit = 16 << 20
	raw, err := io.ReadAll(io.LimitReader(input, limit+1))
	if err != nil || len(raw) > limit {
		return 0, ErrVaultStorage
	}
	var chunks []ManualChunk
	d := json.NewDecoder(bytes.NewReader(raw))
	d.DisallowUnknownFields()
	if d.Decode(&chunks) != nil || d.Decode(new(any)) != io.EOF {
		return 0, ErrVaultAuth
	}
	entries := make([]ManualEntry, len(chunks))
	bodies := make([][]byte, len(chunks))
	for i, c := range chunks {
		if strings.TrimSpace(c.Title) == "" || strings.TrimSpace(c.Content) == "" || strings.TrimSpace(c.Source) == "" || c.Aliases == nil {
			return 0, ErrVaultAuth
		}
		body, err := json.Marshal(c)
		if err != nil || len(body)+28 > vaultMaxPayload {
			return 0, ErrVaultAuth
		}
		entries[i] = ManualEntry{c.ManualScope, fmt.Sprintf("%x", sha256.Sum256(body))}
		bodies[i] = body
	}
	if err := validateManuals(entries, NewDataset()); err != nil {
		return 0, err
	}
	profile, err := v.crypto(ctx, "/crypto/profile", nil, 0)
	if err != nil || profile.ParamsID == "" {
		return 0, ErrVaultCrypto
	}
	for i, e := range entries {
		ref := e.Ref()
		if err := v.seedOne(ctx, ref, profile.ParamsID, bodies[i]); err != nil {
			return 0, fmt.Errorf("publish %s: %w", e.ID, err)
		}
		if _, err := v.load(ctx, ref); err != nil {
			return 0, err
		}
	}
	f, err := os.CreateTemp(filepath.Dir(v.catalogPath), ".manual-*")
	if err != nil {
		return 0, err
	}
	defer os.Remove(f.Name())
	if err = json.NewEncoder(f).Encode(entries); err == nil {
		err = f.Sync()
	}
	closeErr := f.Close()
	if err != nil || closeErr != nil {
		return 0, ErrVaultStorage
	}
	if err = ctx.Err(); err != nil {
		return 0, err
	}
	if err = os.Rename(f.Name(), v.catalogPath); err != nil {
		return 0, err
	}
	return len(entries), nil
}

// DisplayLabel identifies a policy without decrypting chapter titles.
func (e ManualEntry) DisplayLabel() string {
	scope := strings.Join(e.Devices, " / ")
	if scope == "" {
		scope = "通用"
	}
	return fmt.Sprintf("%s · %s · %s", []string{"", "基础操作", "故障排查", "内部工艺"}[e.Level], scope, e.ID)
}

func (e ManualEntry) MissingDevices(access Access) []string {
	var missing []string
	for _, code := range e.Devices {
		if !slices.Contains(KnowledgeLevels(access, code), e.Level) || (e.Telemetry && !access.Allows(code, ReadTelemetry)) {
			missing = append(missing, code)
		}
	}
	return missing
}

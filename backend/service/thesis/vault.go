package thesis

import (
	"bytes"
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/minio/minio-go/v7"
	"github.com/minio/minio-go/v7/pkg/credentials"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

const (
	VaultDay        = "2026-11-08"
	vaultBucket     = "industrial-docs"
	vaultMaxPayload = 2 << 20
)

var (
	ErrVaultPolicy   = errors.New("DENY_POLICY")
	ErrVaultRevision = errors.New("DENY_SCOPE_CHANGED")
	ErrVaultAuth     = errors.New("DENY_GCM_AUTH")
	ErrVaultCrypto   = errors.New("DENY_CRYPTO_UNAVAILABLE")
	ErrVaultStorage  = errors.New("DENY_STORAGE_UNAVAILABLE")
)

var VaultStart = time.Date(2026, 11, 8, 0, 0, 0, 0, time.FixedZone("UTC+8", 8*3600))
var VaultEnd = VaultStart.Add(24 * time.Hour)

type VaultTiming struct {
	Storage  float64         `json:"storageMs"`
	ABEAlgo  float64         `json:"abeAlgoMs"`
	ABERPC   float64         `json:"abeRpcMs"`
	AES      float64         `json:"aesDecMs"`
	KeyIssue float64         `json:"keyIssueMs"`
	KeyID    string          `json:"-"`
	Issued   *IssuedVaultKey `json:"-"`
}

func (t *VaultTiming) Add(other VaultTiming) {
	t.Storage += other.Storage
	t.ABEAlgo += other.ABEAlgo
	t.ABERPC += other.ABERPC
	t.AES += other.AES
	t.KeyIssue += other.KeyIssue
}

type VaultRef struct {
	ID     string
	Kind   string
	Policy string
}

func TelemetryVaultRef() VaultRef { return TelemetryRefFor(ReheatFurnace1Code) }

// TelemetryRefFor identifies a sealed day for a device in the evaluation corpus.
func TelemetryRefFor(code string) VaultRef {
	return VaultRef{"telemetry:" + code + ":" + VaultDay, "telemetry_day",
		"(actor:human OR actor:data) AND " + TelemetryAttribute(code)}
}

func IsVaultTime(code string, t time.Time) bool {
	return code == ReheatFurnace1Code && !t.Before(VaultStart) && t.Before(VaultEnd)
}

func IsVaultWindow(code string, from, to time.Time) bool {
	return code == ReheatFurnace1Code && from.Before(VaultEnd) && !to.Before(VaultStart)
}

type vaultRecord struct {
	ID          string `bson:"_id"`
	Kind        string `bson:"kind"`
	ParamsID    string `bson:"paramsId"`
	Policy      string `bson:"policy"`
	Wrapped     []byte `bson:"abeCiphertext"`
	Sealed      []byte `bson:"aesCiphertext,omitempty"`
	Object      string `bson:"objectKey,omitempty"`
	WrappedAuth []byte `bson:"abeAuth,omitempty"`
}

type Vault struct {
	catalogPath string
	client      *mongo.Client
	db          *mongo.Database
	objects     *minio.Client
	cryptoURL   string
	signerURL   string
	evalScheme  string
	evalParams  string
	token       string
	signerToken string
	http        *http.Client
}

func readVaultPrivate(path string) ([]byte, error) {
	info, err := os.Lstat(path)
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() || info.Mode().Perm()&0077 != 0 {
		return nil, errors.New("expected a private regular vault configuration")
	}
	return os.ReadFile(path)
}

func OpenVault(ctx context.Context) (*Vault, error) {
	root := os.Getenv("THESIS_VAULT_STATE")
	if root == "" {
		home, err := os.UserHomeDir()
		if err != nil {
			return nil, err
		}
		root = filepath.Join(home, ".local", "state", "industrial-thesis", "phase1b")
	}
	raw, err := readVaultPrivate(filepath.Join(root, "connection.json"))
	if err != nil {
		return nil, err
	}
	var config struct {
		MongoURI      string
		MinioEndpoint string
		MinioKey      string
		MinioSecret   string
		CryptoURL     string
	}
	if err := json.Unmarshal(raw, &config); err != nil {
		return nil, errors.New("invalid vault connection configuration")
	}
	mongoURL, mongoErr := url.Parse(config.MongoURI)
	cryptoURL, cryptoErr := url.Parse(config.CryptoURL)
	minioHost, _, minioErr := net.SplitHostPort(config.MinioEndpoint)
	allowedMongoHost := mongoURL != nil && (mongoURL.Host == "127.0.0.1:27017" || mongoURL.Host == "mongo:27017")
	allowedMinioHost := minioHost == "127.0.0.1" || minioHost == "minio"
	if mongoErr != nil || cryptoErr != nil || minioErr != nil ||
		mongoURL.Scheme != "mongodb" || !allowedMongoHost || mongoURL.User == nil ||
		cryptoURL.Scheme != "http" || cryptoURL.Host != "127.0.0.1:8094" || cryptoURL.User != nil || cryptoURL.Path != "" ||
		cryptoURL.RawQuery != "" || !allowedMinioHost || config.MinioKey == "" || config.MinioSecret == "" {
		return nil, errors.New("vault dependencies must use private credentials and loopback addresses")
	}
	token, err := readVaultPrivate(filepath.Join(root, "rpc.token"))
	if err != nil {
		return nil, err
	}
	privateToken := strings.TrimSpace(string(token))
	if len(privateToken) != 64 {
		return nil, errors.New("invalid vault internal authentication")
	}
	signingToken, err := readVaultPrivate(filepath.Join(root, "signer.token"))
	if err != nil {
		return nil, err
	}
	privateSigner := strings.TrimSpace(string(signingToken))
	if len(privateSigner) != 64 || privateSigner == privateToken {
		return nil, errors.New("vault signing and decapsulation must use distinct internal credentials")
	}
	minioClient, err := minio.New(config.MinioEndpoint, &minio.Options{
		Creds: credentials.NewStaticV4(config.MinioKey, config.MinioSecret, ""),
	})
	if err != nil {
		return nil, errors.New("invalid vault object store configuration")
	}
	client, err := mongo.Connect(ctx, options.Client().ApplyURI(config.MongoURI).
		SetDirect(true).SetServerSelectionTimeout(2*time.Second).SetConnectTimeout(2*time.Second))
	if err != nil {
		return nil, errors.New("invalid vault database configuration")
	}
	return &Vault{catalogPath: filepath.Join(root, "manual-catalog.json"), client: client, db: client.Database("industrial_vault"), objects: minioClient,
		cryptoURL: config.CryptoURL, signerURL: "http://127.0.0.1:8095", token: privateToken, signerToken: privateSigner, http: &http.Client{
			Timeout: 4 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		}}, nil
}

func (v *Vault) Close(ctx context.Context) error {
	v.http.CloseIdleConnections()
	return v.client.Disconnect(ctx)
}

func (v *Vault) collection(ref VaultRef) *mongo.Collection {
	if v.evalScheme != "" {
		return v.db.Collection("sandbox_evaluation_envelopes")
	}
	if ref.Kind == "telemetry_day" {
		return v.db.Collection("telemetry_envelopes")
	}
	return v.db.Collection("knowledge_envelopes")
}

type cryptoResult struct {
	IssuedVaultKey
	Payload    []byte             `json:"payload"`
	DEK        []byte             `json:"dek"`
	ABEAlgo    float64            `json:"abeAlgoMs"`
	Parameters *VaultParameters   `json:"parameters"`
	Matrices   []VaultMatrix      `json:"matrices"`
	Sandbox    VaultSandboxResult `json:"sandbox"`
}

func (v *Vault) crypto(ctx context.Context, path string, input any, revision int64) (cryptoResult, error) {
	var result cryptoResult
	method := http.MethodGet
	var payload []byte
	if input != nil {
		var err error
		payload, err = json.Marshal(input)
		if err != nil {
			return result, ErrVaultCrypto
		}
		method = http.MethodPost
	}
	endpoint, token := v.cryptoURL, v.token
	if path == "/crypto/extract" || path == "/crypto/security/sandbox" {
		endpoint, token = v.signerURL, v.signerToken
	}
	req, err := http.NewRequestWithContext(ctx, method, endpoint+path, bytes.NewReader(payload))
	if err != nil {
		return result, ErrVaultCrypto
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Internal-Crypto-Key", token)
	if revision > 0 {
		req.Header.Set("X-Internal-Access-Revision", strconv.FormatInt(revision, 10))
	}
	resp, err := v.http.Do(req)
	if err != nil {
		return result, ErrVaultCrypto
	}
	defer resp.Body.Close()
	switch resp.StatusCode {
	case http.StatusOK:
		if err := json.NewDecoder(io.LimitReader(resp.Body, vaultMaxPayload)).Decode(&result); err != nil {
			return result, ErrVaultCrypto
		}
		return result, nil
	case http.StatusForbidden:
		if path == "/crypto/decaps" {
			// A policy denial may still carry public issuance metadata.
			_ = json.NewDecoder(io.LimitReader(resp.Body, vaultMaxPayload)).Decode(&result)
		}
		return result, ErrVaultPolicy
	case http.StatusNotFound:
		if path == "/crypto/decaps" {
			return result, errVaultKeyMissing
		}
	case http.StatusUnprocessableEntity:
		if path == "/crypto/decaps" {
			return result, ErrVaultAuth
		}
	}
	return result, ErrVaultCrypto
}

func millis(start time.Time) float64 {
	return float64(time.Since(start)) / float64(time.Millisecond)
}

func (record vaultRecord) aad() []byte {
	hash := sha256.Sum256(record.Wrapped)
	return fmt.Appendf(nil, "industrial-thesis/vault/v1|%s|%s|%s|%s|%x",
		record.ID, record.Kind, record.ParamsID, record.Policy, hash)
}

func vaultAEAD(dek []byte) (cipher.AEAD, error) {
	if len(dek) != 32 {
		return nil, ErrVaultCrypto
	}
	block, err := aes.NewCipher(dek)
	if err != nil {
		return nil, err
	}
	return cipher.NewGCM(block)
}

func (v *Vault) load(ctx context.Context, ref VaultRef) (vaultRecord, error) {
	var env vaultRecord
	if err := v.collection(ref).FindOne(ctx, bson.M{"_id": v.recordID(ref)}).Decode(&env); err != nil {
		return env, ErrVaultStorage
	}
	if env.ID != v.recordID(ref) || (v.evalParams != "" && env.ParamsID != v.evalParams) || env.Kind != ref.Kind || env.Policy != ref.Policy || env.ParamsID == "" ||
		len(env.Wrapped) == 0 || len(env.Wrapped) > vaultMaxPayload {
		return env, ErrVaultAuth
	}
	if v.evalScheme != "" && !hmac.Equal(env.WrappedAuth, v.authenticateWrap(env)) {
		return env, ErrVaultAuth
	}
	if strings.HasPrefix(ref.Kind, "knowledge_l") {
		if len(env.Sealed) != 0 || !strings.HasPrefix(env.Object, env.ID+"/") || len(env.Object) != len(env.ID)+1+64+4 {
			return env, ErrVaultAuth
		}
		object, err := v.objects.GetObject(ctx, vaultBucket, env.Object, minio.GetObjectOptions{})
		if err != nil {
			return env, ErrVaultStorage
		}
		defer object.Close()
		env.Sealed, err = io.ReadAll(io.LimitReader(object, vaultMaxPayload+1))
		if err != nil {
			return env, ErrVaultStorage
		}
		if env.Object != fmt.Sprintf("%s/%x.enc", env.ID, sha256.Sum256(env.Sealed)) {
			return env, ErrVaultAuth
		}
	} else if env.Object != "" {
		return env, ErrVaultAuth
	}
	if len(env.Sealed) < 28 || len(env.Sealed) > vaultMaxPayload {
		return env, ErrVaultAuth
	}
	return env, nil
}

func (v *Vault) Read(ctx context.Context, ref VaultRef, identity VaultIdentity) ([]byte, VaultTiming, error) {
	var timing VaultTiming
	start := time.Now()
	env, err := v.load(ctx, ref)
	timing.Storage = millis(start)
	if err != nil {
		return nil, timing, err
	}
	reply, err := v.unwrap(ctx, env, identity, &timing)
	if err != nil {
		return nil, timing, err
	}
	gcm, err := vaultAEAD(reply.DEK)
	clear(reply.DEK)
	if err != nil {
		return nil, timing, err
	}
	nonce := env.Sealed[:gcm.NonceSize()]
	aad := env.aad()
	start = time.Now()
	plain, err := gcm.Open(nil, nonce, env.Sealed[gcm.NonceSize():], aad)
	timing.AES = millis(start)
	if err != nil {
		return nil, timing, ErrVaultAuth
	}
	return plain, timing, nil
}

// SeedVault inserts the fixed experiment resources without replacing existing envelopes.
func (v *Vault) Seed(ctx context.Context, dataset Dataset, handbook []byte) error {
	profile, err := v.crypto(ctx, "/crypto/profile", nil, 0)
	if err != nil {
		return err
	}
	sections, err := onlineHandbook(handbook)
	if err != nil {
		return err
	}
	points := make([]Point, 0, 288)
	for _, p := range dataset.History[ReheatFurnace1Code] {
		if IsVaultTime(ReheatFurnace1Code, p.Time) {
			points = append(points, p)
		}
	}
	if len(points) != 288 || profile.ParamsID == "" {
		return errors.New("unexpected initial vault configuration")
	}
	raw, err := json.Marshal(points)
	if err != nil {
		return err
	}
	if err := v.client.Ping(ctx, nil); err != nil {
		if mongo.IsTimeout(err) {
			return fmt.Errorf("connect to MongoDB: %w", ErrVaultStorage)
		}
		return fmt.Errorf("authenticate to MongoDB: %w", ErrVaultStorage)
	}
	exists, err := v.objects.BucketExists(ctx, vaultBucket)
	if err != nil {
		return fmt.Errorf("check MinIO bucket (%s): %w", minio.ToErrorResponse(err).Code, ErrVaultStorage)
	}
	if !exists {
		if err := v.objects.MakeBucket(ctx, vaultBucket, minio.MakeBucketOptions{}); err != nil {
			if code := minio.ToErrorResponse(err).Code; code != "BucketAlreadyOwnedByYou" {
				return fmt.Errorf("create MinIO bucket (%s): %w", code, ErrVaultStorage)
			}
		}
	}
	if err := v.seedOne(ctx, TelemetryVaultRef(), profile.ParamsID, raw); err != nil {
		return err
	}
	if v.evalScheme != "" {
		points := make([]Point, 0, 288)
		for _, p := range dataset.History[InducedDraftFanCode] {
			if !p.Time.Before(VaultStart) && p.Time.Before(VaultEnd) {
				points = append(points, p)
			}
		}
		if len(points) != 288 {
			return ErrVaultAuth
		}
		raw, err := json.Marshal(points)
		if err != nil {
			return err
		}
		if err := v.seedOne(ctx, TelemetryRefFor(InducedDraftFanCode), profile.ParamsID, raw); err != nil {
			return err
		}
	}
	for i, content := range sections {
		if err := v.seedOne(ctx, VaultChapters[i].Ref(), profile.ParamsID, []byte(content)); err != nil {
			return err
		}
	}
	return nil
}

func (v *Vault) seedOne(ctx context.Context, ref VaultRef, params string, plain []byte) error {
	var existing vaultRecord
	err := v.collection(ref).FindOne(ctx, bson.M{"_id": v.recordID(ref)}).Decode(&existing)
	if err == nil {
		if existing.ParamsID != params || existing.Policy != ref.Policy {
			return ErrVaultAuth
		}
		return nil
	}
	if !errors.Is(err, mongo.ErrNoDocuments) {
		return fmt.Errorf("find existing vault envelope: %w", ErrVaultStorage)
	}
	dek := make([]byte, 32)
	if _, err := rand.Read(dek); err != nil {
		return err
	}
	defer clear(dek)
	wrapped, err := v.crypto(ctx, "/crypto/encaps", map[string]any{"paramsId": params, "policy": ref.Policy, "dek": dek}, 0)
	if err != nil {
		return err
	}
	if len(wrapped.Payload) == 0 {
		return ErrVaultCrypto
	}
	env := vaultRecord{ID: v.recordID(ref), Kind: ref.Kind, Policy: ref.Policy, ParamsID: params, Wrapped: wrapped.Payload}
	if v.evalScheme != "" {
		env.WrappedAuth = v.authenticateWrap(env)
	}
	aead, err := vaultAEAD(dek)
	if err != nil {
		return err
	}
	nonce := make([]byte, aead.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return err
	}
	encrypted := aead.Seal(slices.Clone(nonce), nonce, plain, env.aad())
	if strings.HasPrefix(ref.Kind, "knowledge_l") {
		env.Object = fmt.Sprintf("%s/%x.enc", env.ID, sha256.Sum256(encrypted))
		if _, err := v.objects.PutObject(ctx, vaultBucket, env.Object, bytes.NewReader(encrypted), int64(len(encrypted)),
			minio.PutObjectOptions{ContentType: "application/octet-stream"}); err != nil {
			return fmt.Errorf("put MinIO object (%s): %w", minio.ToErrorResponse(err).Code, ErrVaultStorage)
		}
	} else {
		env.Sealed = encrypted
	}
	_, err = v.collection(ref).InsertOne(ctx, env)
	if mongo.IsDuplicateKeyError(err) {
		if env.Object != "" {
			if err := v.objects.RemoveObject(ctx, vaultBucket, env.Object, minio.RemoveObjectOptions{}); err != nil {
				return ErrVaultStorage
			}
		}
		return nil
	}
	if err != nil {
		return fmt.Errorf("insert MongoDB vault envelope: %w", ErrVaultStorage)
	}
	return nil
}

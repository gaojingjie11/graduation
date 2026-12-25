package thesis

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math/big"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/redis/go-redis/v9"
	"golang.org/x/crypto/bcrypt"
)

const (
	SMSCooldown     = time.Minute
	smsCodeTTL      = 5 * time.Minute
	maxSMSCodeTries = 5
)

var (
	ErrSMSRate           = errors.New("registration SMS rate limit")
	ErrSMSCode           = errors.New("invalid registration code")
	ErrRegistrationTaken = errors.New("registration account or mobile already in use")
	ErrSMSAccountMissing = errors.New("no registered account")
	ErrMobileMissing     = errors.New("no phone bound")
	ErrMobileUnverified  = errors.New("phone not verified")
	ErrMobileTaken       = errors.New("phone already bound to another user")
	ErrSMSUnavailable    = errors.New("SMS unavailable")
	registrationMobile   = regexp.MustCompile(`^1[3-9][0-9]{9}$`)
	registrationCode     = regexp.MustCompile(`^[0-9]{6}$`)
	spugTemplatePath     = regexp.MustCompile(`^/send/[a-zA-Z0-9_-]+$`)
)

type MobileSMS struct {
	accounts *Accounts
	redis    *redis.Client
	codeKey  []byte
	send     func(context.Context, string, string) error
}

// Read the SMS template credential from a private local file or environment.
func LoadSpugSMSURL() (string, error) {
	if value := os.Getenv("THESIS_REGISTRATION_SPUG_URL"); value != "" {
		return strings.TrimSpace(value), nil
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return "", err
	}
	path := filepath.Join(home, ".local", "state", "industrial-thesis", "sms-spug.url")
	info, err := os.Lstat(path)
	if errors.Is(err, os.ErrNotExist) {
		return "", nil
	}
	if err != nil {
		return "", err
	}
	if !info.Mode().IsRegular() || info.Mode().Perm()&0077 != 0 {
		return "", errors.New("SMS credential file must be private")
	}
	raw, err := os.ReadFile(path)
	return strings.TrimSpace(string(raw)), err
}
func NewMobileSMS(accounts *Accounts, sessions *LoginSessions, codeKey []byte, endpoint string) (*MobileSMS, error) {
	if endpoint == "" {
		return &MobileSMS{accounts: accounts, redis: sessions.client, codeKey: codeKey}, nil
	}
	target, err := url.Parse(endpoint)
	if err != nil || target.Scheme != "https" || target.Host != "push.spug.cc" ||
		target.User != nil || target.RawQuery != "" || target.Fragment != "" || target.ForceQuery ||
		!spugTemplatePath.MatchString(target.Path) {
		return nil, errors.New("expected a private Spug SMS template URL")
	}
	client := &http.Client{
		Timeout:       5 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
	return &MobileSMS{
		accounts: accounts, redis: sessions.client, codeKey: codeKey,
		send: func(ctx context.Context, mobile, code string) error {
			return sendSpugCode(ctx, client, target.String(), mobile, code)
		},
	}, nil
}

// Match the SMS template contract used by the community service.
func sendSpugCode(ctx context.Context, client *http.Client, endpoint, mobile, code string) error {
	body, err := json.Marshal(map[string]string{"targets": mobile, "code": code})
	if err != nil {
		return err
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(body))
	if err != nil {
		return errors.New("could not prepare registration SMS")
	}
	request.Header.Set("Content-Type", "application/json")
	response, err := client.Do(request)
	if err != nil {
		// A transport error can contain the private URL.
		return errors.New("registration SMS request failed")
	}
	defer response.Body.Close()
	var result struct {
		Code int `json:"code"`
	}
	if response.StatusCode != http.StatusOK ||
		json.NewDecoder(io.LimitReader(response.Body, 8192)).Decode(&result) != nil || result.Code != 200 {
		return errors.New("registration SMS request rejected")
	}
	return nil
}

func (r *MobileSMS) digest(purpose, mobile, code string) string {
	mac := hmac.New(sha256.New, r.codeKey)
	_, _ = mac.Write([]byte(purpose + "\x00" + mobile + "\x00" + code))
	return hex.EncodeToString(mac.Sum(nil))
}

func (r *MobileSMS) challengeKey(scope, mobile string) string {
	return "thesis:sms:code:" + r.digest(scope, mobile, "")
}

// Reserve budget before making a billable request. The shared cap also applies
// behind the local reverse proxy where client addresses may be indistinguishable.
var reserveSMS = redis.NewScript(`
	for i = 1, #KEYS do
		if tonumber(redis.call("GET", KEYS[i]) or "0") >= tonumber(ARGV[i]) then
			return 0
		end
	end
	for i = 1, #KEYS do
		if redis.call("INCR", KEYS[i]) == 1 then
			redis.call("EXPIRE", KEYS[i], ARGV[i + #KEYS])
		end
	end
	return 1
`)

func (r *MobileSMS) sendCode(ctx context.Context, scope, mobile string) error {
	if !registrationMobile.MatchString(mobile) {
		return ErrInvalidAccess
	}
	if r.send == nil {
		return ErrSMSUnavailable
	}
	mobileKey := r.digest("mobile", mobile, "")
	allowed, err := reserveSMS.Run(ctx, r.redis, []string{
		"thesis:sms:cooldown:" + mobileKey,
		"thesis:sms:daily:" + mobileKey,
		"thesis:sms:hourly:" + r.digest("budget", "", ""),
	}, 1, 5, 30, int(SMSCooldown.Seconds()), 86400, 3600).Int()
	if err != nil {
		return err
	}
	if allowed != 1 {
		return ErrSMSRate
	}
	number, err := rand.Int(rand.Reader, big.NewInt(1000000))
	if err != nil {
		return err
	}
	code := fmt.Sprintf("%06d", number.Int64())
	if err := r.send(ctx, mobile, code); err != nil {
		return err
	}
	key := r.challengeKey(scope, mobile)
	_, err = r.redis.TxPipelined(ctx, func(pipe redis.Pipeliner) error {
		pipe.HSet(ctx, key, "digest", r.digest(scope, mobile, code), "remaining", maxSMSCodeTries)
		pipe.Expire(ctx, key, smsCodeTTL)
		return nil
	})
	return err
}

// Check the code and spend an attempt atomically. A successful code can only
// authorize one account creation, even when requests arrive concurrently.
var consumeSMSCode = redis.NewScript(`
	local stored = redis.call("HGET", KEYS[1], "digest")
	if not stored then return 0 end
	if stored == ARGV[1] then
		redis.call("DEL", KEYS[1])
		return 1
	end
	if redis.call("HINCRBY", KEYS[1], "remaining", -1) <= 0 then
		redis.call("DEL", KEYS[1])
	end
	return 0
`)

func (r *MobileSMS) consumeCode(ctx context.Context, scope, mobile, code string) error {
	if !registrationCode.MatchString(code) {
		return ErrInvalidAccess
	}
	verified, err := consumeSMSCode.Run(ctx, r.redis, []string{r.challengeKey(scope, mobile)},
		r.digest(scope, mobile, code)).Int()
	if err != nil {
		return err
	}
	if verified != 1 {
		return ErrSMSCode
	}
	return nil
}

type RegistrationInput struct {
	Mobile   string `json:"mobile"`
	Username string `json:"username"`
	Name     string `json:"name"`
	Password string `json:"password"`
}

// Registration creates an account with no device grants. A supplied mobile is
// pending until the owner verifies it from their authenticated profile.
func (a *Accounts) Register(ctx context.Context, input RegistrationInput) error {
	input.Name = strings.TrimSpace(input.Name)
	if (input.Mobile != "" && !registrationMobile.MatchString(input.Mobile)) ||
		!identifier.MatchString(input.Username) || input.Username == "admin" ||
		!validName(input.Name) || !validPassword(input.Password) {
		return ErrInvalidAccess
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(input.Password), bcrypt.DefaultCost)
	if err != nil {
		return err
	}
	return pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		result, err := tx.Exec(ctx, `INSERT INTO users(username,password_hash,name,mobile)
			SELECT $1,$2,$3,NULLIF($4,'') WHERE NOT EXISTS (
				SELECT 1 FROM users WHERE mobile=$4 AND mobile_verified_at IS NOT NULL
			) ON CONFLICT DO NOTHING`, input.Username, hash, input.Name, input.Mobile)
		if err != nil {
			return err
		}
		if result.RowsAffected() != 1 {
			return ErrRegistrationTaken
		}
		_, err = tx.Exec(ctx, `INSERT INTO access_grants(username,role_id) VALUES($1,$2)`, input.Username, basicRole)
		return err
	})
}

type mobileIdentity struct {
	username   string
	mobile     string
	verifiedAt *time.Time
	version    int64
}

func (a *Accounts) mobileIdentity(ctx context.Context, account string) (mobileIdentity, error) {
	var identity mobileIdentity
	err := a.pool.QueryRow(ctx, `SELECT username,COALESCE(mobile,''),mobile_verified_at,credential_version
		FROM users WHERE enabled AND (username=$1 OR mobile=$1)
		ORDER BY (username=$1) DESC, (mobile_verified_at IS NOT NULL) DESC LIMIT 1`, account).
		Scan(&identity.username, &identity.mobile, &identity.verifiedAt, &identity.version)
	if errors.Is(err, pgx.ErrNoRows) {
		return mobileIdentity{}, ErrSMSAccountMissing
	}
	if err != nil {
		return mobileIdentity{}, err
	}
	return identity, nil
}

func (i mobileIdentity) loginScope() string {
	if i.verifiedAt == nil {
		return ""
	}
	return fmt.Sprintf("login:%s:%d:%s", i.username, i.version, i.verifiedAt.UTC().Format(time.RFC3339Nano))
}

func (i mobileIdentity) bindingScope() string {
	return fmt.Sprintf("bind:%s:%d", i.username, i.version)
}

func (a *Accounts) mobileAvailable(ctx context.Context, username, mobile string) error {
	if !registrationMobile.MatchString(mobile) {
		return ErrInvalidAccess
	}
	var taken bool
	err := a.pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM users
		WHERE mobile=$1 AND mobile_verified_at IS NOT NULL AND username<>$2)`, mobile, username).Scan(&taken)
	if err != nil {
		return err
	}
	if taken {
		return ErrMobileTaken
	}
	return nil
}

func (r *MobileSMS) loginIdentity(ctx context.Context, account string) (mobileIdentity, error) {
	if !identifier.MatchString(account) && !registrationMobile.MatchString(account) {
		return mobileIdentity{}, ErrInvalidAccess
	}
	i, err := r.accounts.mobileIdentity(ctx, account)
	if err != nil {
		return i, err
	}
	if i.mobile == "" {
		return i, ErrMobileMissing
	}
	if i.verifiedAt == nil {
		return i, ErrMobileUnverified
	}
	return i, nil
}

func (r *MobileSMS) SendLoginCode(ctx context.Context, account string) (string, error) {
	i, err := r.loginIdentity(ctx, account)
	if err != nil {
		return "", err
	}
	if err := r.sendCode(ctx, i.loginScope(), i.mobile); err != nil {
		return "", err
	}
	return i.mobile[:3] + "****" + i.mobile[7:], nil
}

func (r *MobileSMS) Login(ctx context.Context, account, code string) (string, int64, error) {
	i, err := r.loginIdentity(ctx, account)
	if err != nil {
		return "", 0, err
	}
	if err := r.consumeCode(ctx, i.loginScope(), i.mobile, code); err != nil {
		return "", 0, err
	}
	return i.username, i.version, nil
}

func (r *MobileSMS) SendBindingCode(ctx context.Context, user User, mobile string) error {
	if err := r.accounts.mobileAvailable(ctx, user.Username, mobile); err != nil {
		return err
	}
	i := mobileIdentity{username: user.Username, version: user.CredentialVersion}
	return r.sendCode(ctx, i.bindingScope(), mobile)
}

func (r *MobileSMS) Bind(ctx context.Context, user User, mobile, code string) (int64, error) {
	if err := r.accounts.mobileAvailable(ctx, user.Username, mobile); err != nil {
		return 0, err
	}
	i := mobileIdentity{username: user.Username, version: user.CredentialVersion}
	if err := r.consumeCode(ctx, i.bindingScope(), mobile, code); err != nil {
		return 0, err
	}
	var version int64
	err := r.accounts.pool.QueryRow(ctx, `UPDATE users SET mobile=$3,mobile_verified_at=NOW(),
		credential_version=credential_version+1 WHERE username=$1 AND credential_version=$2 AND enabled
		RETURNING credential_version`, user.Username, user.CredentialVersion, mobile).Scan(&version)
	var conflict *pgconn.PgError
	if errors.As(err, &conflict) && conflict.Code == "23505" {
		return 0, ErrMobileTaken
	}
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, ErrCredentialChanged
	}
	return version, err
}

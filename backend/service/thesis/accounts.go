package thesis

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/crypto/bcrypt"
)

// User is a persisted platform account.
type User struct {
	Username           string
	Name               string
	PasswordHash       []byte
	CredentialVersion  int64
	MustChangePassword bool
	LegacyAgentScope   string
	CreatedAt          time.Time
}

var (
	ErrUserNotFound         = errors.New("user not found")
	ErrWrongCurrentPassword = errors.New("wrong current password")
	ErrPasswordUnchanged    = errors.New("password unchanged")
	ErrCredentialChanged    = errors.New("credentials changed")
)

// Accounts stores platform users and role grants in PostgreSQL.
type Accounts struct {
	pool *pgxpool.Pool
}

func OpenAccounts(ctx context.Context, dsn string) (*Accounts, error) {
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		return nil, err
	}
	return &Accounts{pool: pool}, nil
}

func (a *Accounts) Close() { a.pool.Close() }

// CreateInitial inserts a configured account only while its initial role exists.
func (a *Accounts) CreateInitial(ctx context.Context, username, password, role, name string) error {
	if !identifier.MatchString(username) || !validName(name) || !validPassword(password) ||
		(role != "operator" && role != "viewer") {
		return ErrInvalidAccess
	}
	var exists bool
	if err := a.pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM users WHERE username=$1)`, username).Scan(&exists); err != nil || exists {
		return err
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
	if err != nil {
		return err
	}
	return a.changeAccess(ctx, func(tx pgx.Tx) error {
		result, err := tx.Exec(ctx, `INSERT INTO users(username,password_hash,name)
			SELECT $1,$2,$3 WHERE $1='admin' OR EXISTS(SELECT 1 FROM access_roles WHERE id=$4)
			ON CONFLICT DO NOTHING`, username, hash, name, role)
		if err != nil || result.RowsAffected() == 0 {
			return err
		}
		_, err = tx.Exec(ctx, `INSERT INTO access_grants(username,role_id,group_id,device_code)
			SELECT $1,'administrator',NULL,NULL WHERE $1='admin'
			UNION ALL SELECT $1,'chief_engineer',g.id,NULL FROM asset_groups g WHERE $1='admin'
			UNION ALL SELECT $1,access_roles.id,g.id,NULL FROM access_roles CROSS JOIN asset_groups g
				WHERE access_roles.id=$2 AND $2='operator' AND g.id IN ('hsm1-production','hsm1-flue','hsm1-utilities')
			UNION ALL SELECT $1,id,NULL,'RHF-02' FROM access_roles WHERE id=$2 AND $2='viewer'`, username, role)
		return err
	})
}

func (a *Accounts) Find(ctx context.Context, username string) (User, error) {
	var user User
	err := a.pool.QueryRow(ctx, `SELECT username,password_hash,name,credential_version,must_change_password,
		COALESCE(legacy_agent_scope,''),created_at FROM users WHERE username=$1 AND enabled`, username).
		Scan(&user.Username, &user.PasswordHash, &user.Name, &user.CredentialVersion, &user.MustChangePassword, &user.LegacyAgentScope, &user.CreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return User{}, ErrUserNotFound
	}
	return user, err
}

func validPassword(password string) bool { return len(password) >= 8 && len(password) <= 72 }

// ResetPassword gives an existing non-administrator account a unique temporary password.
// Incrementing the credential version revokes all previously issued sessions.
func (a *Accounts) ResetPassword(ctx context.Context, username string) (string, error) {
	if !identifier.MatchString(username) || username == "admin" {
		return "", ErrInvalidAccess
	}
	secret := make([]byte, 18)
	if _, err := rand.Read(secret); err != nil {
		return "", err
	}
	password := base64.RawURLEncoding.EncodeToString(secret)
	hash, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
	if err != nil {
		return "", err
	}
	result, err := a.pool.Exec(ctx, `UPDATE users SET password_hash=$2, must_change_password=true,
		credential_version=credential_version+1 WHERE username=$1`, username, hash)
	if err != nil {
		return "", err
	}
	if result.RowsAffected() == 0 {
		return "", ErrUserNotFound
	}
	return password, nil
}

// ChangeTemporaryPassword replaces the temporary credential only for the current session version.
func (a *Accounts) ChangeTemporaryPassword(ctx context.Context, user User, password string) error {
	if !user.MustChangePassword || !validPassword(password) {
		return ErrInvalidAccess
	}
	if bcrypt.CompareHashAndPassword(user.PasswordHash, []byte(password)) == nil {
		return ErrPasswordUnchanged
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
	if err != nil {
		return err
	}
	result, err := a.pool.Exec(ctx, `UPDATE users SET password_hash=$3, must_change_password=false,
		credential_version=credential_version+1 WHERE username=$1 AND credential_version=$2
		AND enabled AND must_change_password`, user.Username, user.CredentialVersion, hash)
	if err == nil && result.RowsAffected() != 1 {
		return ErrCredentialChanged
	}
	return err
}

// UpdatePersonalPassword verifies the account's current password, replaces it with a new one,
// and increments credential_version so any other active sessions are invalidated.
func (a *Accounts) UpdatePersonalPassword(ctx context.Context, user User, currentPassword, newPassword string) (int64, error) {
	if user.MustChangePassword || !validPassword(newPassword) {
		return 0, ErrInvalidAccess
	}
	if bcrypt.CompareHashAndPassword(user.PasswordHash, []byte(currentPassword)) != nil {
		return 0, ErrWrongCurrentPassword
	}
	if currentPassword == newPassword || bcrypt.CompareHashAndPassword(user.PasswordHash, []byte(newPassword)) == nil {
		return 0, ErrPasswordUnchanged
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(newPassword), bcrypt.DefaultCost)
	if err != nil {
		return 0, err
	}
	var nextVersion int64
	err = a.pool.QueryRow(ctx, `UPDATE users SET password_hash=$3, must_change_password=false,
		credential_version=credential_version+1 WHERE username=$1 AND credential_version=$2 AND enabled
		RETURNING credential_version`, user.Username, user.CredentialVersion, hash).Scan(&nextVersion)
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, ErrCredentialChanged
	}
	return nextVersion, err
}

// UpdatePersonalName updates the authenticated user's own display name without invalidating active sessions.
func (a *Accounts) UpdatePersonalName(ctx context.Context, user User, name string) (string, error) {
	trimmed := strings.TrimSpace(name)
	if user.MustChangePassword || !validName(trimmed) {
		return "", ErrInvalidAccess
	}
	result, err := a.pool.Exec(ctx, `UPDATE users SET name=$2 WHERE username=$1 AND enabled`, user.Username, trimmed)
	if err != nil {
		return "", err
	}
	if result.RowsAffected() != 1 {
		return "", ErrUserNotFound
	}
	return trimmed, nil
}

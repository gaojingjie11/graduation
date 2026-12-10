package thesis

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/crypto/bcrypt"
)

// User is a persisted platform account.
type User struct {
	Username          string
	Name              string
	PasswordHash      []byte
	CredentialVersion int64
	LegacyAgentScope  string
	CreatedAt         time.Time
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
	err := a.pool.QueryRow(ctx, `SELECT username,password_hash,name,credential_version,
		COALESCE(legacy_agent_scope,''),created_at FROM users WHERE username=$1 AND enabled`, username).
		Scan(&user.Username, &user.PasswordHash, &user.Name, &user.CredentialVersion, &user.LegacyAgentScope, &user.CreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return User{}, ErrUserNotFound
	}
	return user, err
}

func validPassword(password string) bool { return len(password) >= 8 && len(password) <= 72 }

// ResetPassword replaces the password of an existing non-administrator account.
func (a *Accounts) ResetPassword(ctx context.Context, username, password string) error {
	if !identifier.MatchString(username) || username == "admin" || !validPassword(password) {
		return ErrInvalidAccess
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
	if err != nil {
		return err
	}
	result, err := a.pool.Exec(ctx, `UPDATE users SET password_hash=$2,
		credential_version=credential_version+1 WHERE username=$1`, username, hash)
	if err != nil {
		return err
	}
	if result.RowsAffected() == 0 {
		return ErrUserNotFound
	}
	return nil
}

// UpdatePersonalPassword verifies the account's current password, replaces it with a new one,
// and increments credential_version so any other active sessions are invalidated.
func (a *Accounts) UpdatePersonalPassword(ctx context.Context, user User, currentPassword, newPassword string) (int64, error) {
	if !validPassword(newPassword) {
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
	err = a.pool.QueryRow(ctx, `UPDATE users SET password_hash=$3,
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
	if !validName(trimmed) {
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

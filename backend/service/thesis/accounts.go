package thesis

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/crypto/bcrypt"
)

// User is a persisted local platform account.
type User struct {
	Username     string
	Role         string
	Name         string
	PasswordHash []byte
}

// ErrUserNotFound indicates that an account does not exist.
var ErrUserNotFound = errors.New("user not found")

// Accounts stores platform users in PostgreSQL.
type Accounts struct {
	pool *pgxpool.Pool
}

// OpenAccounts connects to PostgreSQL and creates the users table if needed.
func OpenAccounts(ctx context.Context, dsn string) (*Accounts, error) {
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		return nil, err
	}
	_, err = pool.Exec(ctx, `CREATE TABLE IF NOT EXISTS users (
		username TEXT PRIMARY KEY,
		password_hash BYTEA NOT NULL,
		role TEXT NOT NULL CHECK (role IN ('operator', 'viewer')),
		name TEXT NOT NULL,
		created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
	)`)
	if err != nil {
		pool.Close()
		return nil, err
	}
	return &Accounts{pool: pool}, nil
}

// Close releases the connection pool.
func (a *Accounts) Close() { a.pool.Close() }

// Create inserts an initial account without overwriting an existing account.
func (a *Accounts) Create(ctx context.Context, username, password, role, name string) error {
	if username == "" || len(password) < 8 || (role != "operator" && role != "viewer") {
		return errors.New("invalid initial account")
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
	if err != nil {
		return err
	}
	_, err = a.pool.Exec(ctx, `INSERT INTO users (username, password_hash, role, name)
		VALUES ($1, $2, $3, $4) ON CONFLICT (username) DO NOTHING`, username, hash, role, name)
	return err
}

// Find retrieves an account for login or session authorization.
func (a *Accounts) Find(ctx context.Context, username string) (User, error) {
	var user User
	err := a.pool.QueryRow(ctx, `SELECT username, password_hash, role, name FROM users WHERE username = $1`, username).
		Scan(&user.Username, &user.PasswordHash, &user.Role, &user.Name)
	if errors.Is(err, pgx.ErrNoRows) {
		return User{}, ErrUserNotFound
	}
	return user, err
}

package thesis

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"math/big"
	"net/mail"
	"strings"

	"github.com/jackc/pgx/v5"
)

const emailCodeAttemptLimit = 5

var (
	ErrEmailUnavailable = errors.New("email service unavailable")
	ErrEmailAddress     = errors.New("invalid email address")
	ErrEmailCooldown    = errors.New("email challenge cooldown")
	ErrEmailCode        = errors.New("invalid or expired email verification code")
	ErrEmailUnbound     = errors.New("no verified email address")
)

// AlertEmailSettings describes the authenticated account's own notification settings.
type AlertEmailSettings struct {
	Available    bool   `json:"available"`
	Email        string `json:"email"`
	Enabled      bool   `json:"enabled"`
	PendingEmail string `json:"pendingEmail"`
}

// Settings returns the current binding and any outstanding verification request.
func (s *AlertEmail) Settings(ctx context.Context, username string) (AlertEmailSettings, error) {
	settings := AlertEmailSettings{Available: s.send != nil}
	err := s.accounts.pool.QueryRow(ctx, `
		SELECT COALESCE(email,''), enabled_since IS NOT NULL,
			CASE WHEN code_expires > now() THEN COALESCE(pending_email,'') ELSE '' END
		FROM account_alert_email WHERE username=$1`, username).
		Scan(&settings.Email, &settings.Enabled, &settings.PendingEmail)
	if errors.Is(err, pgx.ErrNoRows) {
		return settings, nil
	}
	return settings, err
}

func mailbox(input string) (string, bool) {
	address := strings.TrimSpace(input)
	parsed, err := mail.ParseAddress(address)
	if err != nil || parsed.Address != address || len(address) > 254 || strings.ContainsAny(address, "\r\n\t ") {
		return "", false
	}
	at := strings.LastIndexByte(address, '@')
	if at <= 0 || !strings.Contains(address[at+1:], ".") {
		return "", false
	}
	for _, ch := range address {
		if ch > 127 {
			return "", false
		}
	}
	return address[:at+1] + strings.ToLower(address[at+1:]), true
}

// BeginBinding sends a short-lived, single-use code to the proposed mailbox.
func (s *AlertEmail) BeginBinding(ctx context.Context, username, address string) error {
	if s.send == nil {
		return ErrEmailUnavailable
	}
	email, valid := mailbox(address)
	if !valid {
		return ErrEmailAddress
	}
	number, err := rand.Int(rand.Reader, big.NewInt(1_000_000))
	if err != nil {
		return err
	}
	code := fmt.Sprintf("%06d", number.Int64())
	var nonce [16]byte
	if _, err := rand.Read(nonce[:]); err != nil {
		return err
	}
	message, err := s.verificationMail(username, code)
	if err != nil {
		return err
	}
	digest := s.codeDigest(username, email, code)
	result, err := s.accounts.pool.Exec(ctx, `
		INSERT INTO account_alert_email(username,pending_email,code_digest,code_expires,next_request_at)
		VALUES($1,$2,$3,now()+interval '10 minutes',now()+interval '1 minute')
		ON CONFLICT(username) DO UPDATE SET pending_email=EXCLUDED.pending_email,code_digest=EXCLUDED.code_digest,
			code_attempts=CASE WHEN account_alert_email.code_expires > now() THEN account_alert_email.code_attempts ELSE 0 END,
			code_expires=EXCLUDED.code_expires,next_request_at=EXCLUDED.next_request_at
		WHERE account_alert_email.next_request_at <= now()`, username, email, digest)
	if err != nil {
		return err
	}
	if result.RowsAffected() == 0 {
		return ErrEmailCooldown
	}
	if err := s.send(ctx, email, message, "email-binding-"+hex.EncodeToString(nonce[:])); err != nil {
		// Clear only this delivery's challenge and retain the resend cooldown.
		_, cleanupErr := s.accounts.pool.Exec(ctx, `
			UPDATE account_alert_email SET pending_email=NULL,code_digest=NULL
			WHERE username=$1 AND code_digest=$2`, username, digest)
		return errors.Join(ErrEmailUnavailable, cleanupErr)
	}
	return nil
}

// ConfirmBinding replaces the old address and enables notifications upon verification.
func (s *AlertEmail) ConfirmBinding(ctx context.Context, username, code string) error {
	code = strings.TrimSpace(code)
	if len(code) != 6 || strings.Trim(code, "0123456789") != "" {
		return ErrEmailCode
	}
	verified := false
	err := pgx.BeginFunc(ctx, s.accounts.pool, func(tx pgx.Tx) error {
		var address string
		var digest []byte
		var attempts int
		err := tx.QueryRow(ctx, `
			SELECT pending_email,code_digest,code_attempts FROM account_alert_email
			WHERE username=$1 AND code_expires > now() AND code_digest IS NOT NULL FOR UPDATE`, username).
			Scan(&address, &digest, &attempts)
		if errors.Is(err, pgx.ErrNoRows) {
			return nil
		}
		if err != nil {
			return err
		}
		if hmac.Equal(digest, s.codeDigest(username, address, code)) {
			_, err = tx.Exec(ctx, `
				UPDATE account_alert_email SET email=pending_email, enabled_since=now(),
					pending_email=NULL, code_digest=NULL, code_expires=NULL, code_attempts=0 WHERE username=$1`, username)
			verified = err == nil
			return err
		}
		attempts++
		if attempts == emailCodeAttemptLimit {
			_, err = tx.Exec(ctx, `
				UPDATE account_alert_email SET code_attempts=$2, pending_email=NULL, code_digest=NULL,
					next_request_at=GREATEST(next_request_at,code_expires) WHERE username=$1`, username, attempts)
		} else {
			_, err = tx.Exec(ctx, `UPDATE account_alert_email SET code_attempts=$2 WHERE username=$1`, username, attempts)
		}
		return err
	})
	if err != nil {
		return err
	}
	if !verified {
		return ErrEmailCode
	}
	return nil
}

func (s *AlertEmail) codeDigest(username, address, code string) []byte {
	mac := hmac.New(sha256.New, s.verificationKey)
	_, _ = fmt.Fprintf(mac, "%s\x00%s\x00%s", username, address, code)
	return mac.Sum(nil)
}

// SetEnabled controls notifications for an already verified mailbox.
func (s *AlertEmail) SetEnabled(ctx context.Context, username string, enabled bool) error {
	result, err := s.accounts.pool.Exec(ctx, `
		UPDATE account_alert_email SET enabled_since=
			CASE WHEN $2 THEN COALESCE(enabled_since,now()) ELSE NULL END
		WHERE username=$1 AND email IS NOT NULL`, username, enabled)
	if err != nil {
		return err
	}
	if result.RowsAffected() == 0 {
		return ErrEmailUnbound
	}
	return nil
}

// Unbind removes the active address and any pending verification.
func (s *AlertEmail) Unbind(ctx context.Context, username string) error {
	_, err := s.accounts.pool.Exec(ctx, `
		UPDATE account_alert_email SET email=NULL,enabled_since=NULL,pending_email=NULL,code_digest=NULL
		WHERE username=$1`, username)
	return err
}

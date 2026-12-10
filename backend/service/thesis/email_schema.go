package thesis

import (
	"context"

	"github.com/jackc/pgx/v5"
)

func migrateAlertEmail(ctx context.Context, tx pgx.Tx) error {
	_, err := tx.Exec(ctx, `
		CREATE TABLE account_alert_email (
			username TEXT PRIMARY KEY REFERENCES users(username) ON DELETE CASCADE,
			email TEXT,
			enabled_since TIMESTAMPTZ,
			pending_email TEXT,
			code_digest BYTEA,
			code_expires TIMESTAMPTZ,
			next_request_at TIMESTAMPTZ NOT NULL DEFAULT '-infinity',
			CHECK (enabled_since IS NULL OR email IS NOT NULL)
		);
		CREATE TABLE alert_email_events (alert_id TEXT PRIMARY KEY);
		CREATE TABLE alert_email_deliveries (
			alert_id TEXT REFERENCES alert_email_events(alert_id),
			username TEXT REFERENCES users(username) ON DELETE CASCADE,
			email TEXT NOT NULL,
			enabled_since TIMESTAMPTZ NOT NULL,
			device_code TEXT NOT NULL,
			message_subject TEXT NOT NULL,
			message_body TEXT NOT NULL,
			attempts SMALLINT NOT NULL DEFAULT 0,
			next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now(),
			outcome TEXT CHECK (outcome IN ('sent', 'cancelled', 'failed')),
			PRIMARY KEY (alert_id, username)
		);
		CREATE INDEX alert_email_due ON alert_email_deliveries(next_attempt_at) WHERE outcome IS NULL;
		UPDATE access_state SET schema_version=9 WHERE singleton
	`)
	return err
}

func migrateHTMLMail(ctx context.Context, tx pgx.Tx) error {
	_, err := tx.Exec(ctx, `
		ALTER TABLE account_alert_email ADD COLUMN code_attempts SMALLINT NOT NULL DEFAULT 0
			CHECK (code_attempts BETWEEN 0 AND 5);
		UPDATE account_alert_email SET pending_email=NULL,code_digest=NULL,code_expires=NULL,next_request_at=now()
			WHERE pending_email IS NOT NULL;
		ALTER TABLE alert_email_deliveries ADD COLUMN message_html TEXT NOT NULL DEFAULT '';
		UPDATE access_state SET schema_version=10 WHERE singleton
	`)
	return err
}

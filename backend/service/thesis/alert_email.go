package thesis

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"log"
	"net/url"
	"os"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

const alertEmailAttempts = 3

// AlertEmail owns personal mailbox verification and asynchronous alert delivery.
type AlertEmail struct {
	accounts        *Accounts
	verificationKey []byte
	linkBase        *url.URL
	send            func(ctx context.Context, to string, message mailMessage, id string) error
}

// NewAlertEmail loads optional SMTP settings without affecting alert collection.
func NewAlertEmail(accounts *Accounts, verificationKey []byte) *AlertEmail {
	service := &AlertEmail{
		accounts: accounts, verificationKey: verificationKey,
		linkBase: &url.URL{Scheme: "http", Host: "127.0.0.1:5175"},
	}
	sender, err := loadAlertSMTP()
	if err != nil {
		log.Print("alert email disabled: invalid SMTP configuration")
	} else if sender != nil {
		service.send = sender.send
	}
	if raw := strings.TrimSpace(os.Getenv("THESIS_MAIL_LINK_BASE")); raw != "" {
		base, err := url.Parse(raw)
		if err == nil && (base.Scheme == "http" || base.Scheme == "https") && base.Hostname() != "" &&
			base.User == nil && base.RawQuery == "" && base.Fragment == "" {
			service.linkBase = base
		} else {
			log.Print("alert email links using local website: invalid configured URL")
		}
	}
	return service
}

// Run queues persisted live alerts and delivers due mail independently of sampling.
func (s *AlertEmail) Run(ctx context.Context, sampling *LiveSampling) {
	if s.send == nil || sampling == nil {
		return
	}
	ticker := time.NewTicker(10 * time.Second)
	defer ticker.Stop()
	for {
		if err := s.dispatch(ctx, sampling.Snapshot().Alerts); err != nil && ctx.Err() == nil {
			log.Print("alert email queue processing failed")
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func (s *AlertEmail) dispatch(ctx context.Context, alerts []Alert) error {
	for _, alert := range alerts {
		// Replay events and live events recorded before email support have no ingestion timestamp.
		if alert.ReceivedAt.IsZero() || time.Since(alert.ReceivedAt) > 24*time.Hour {
			continue
		}
		work, cancel := context.WithTimeout(ctx, 5*time.Second)
		err := s.enqueue(work, alert)
		cancel()
		if err != nil {
			return err
		}
	}
	for ctx.Err() == nil {
		worked, err := s.deliver(ctx)
		if err != nil || !worked {
			return err
		}
	}
	return nil
}

type alertEmailRecipient struct {
	username, email string
	since           time.Time
}

func (s *AlertEmail) enqueue(ctx context.Context, alert Alert) error {
	return pgx.BeginTxFunc(ctx, s.accounts.pool, pgx.TxOptions{IsoLevel: pgx.RepeatableRead}, func(tx pgx.Tx) error {
		added, err := tx.Exec(ctx, `INSERT INTO alert_email_events(alert_id) VALUES($1) ON CONFLICT DO NOTHING`, alert.ID)
		if err != nil || added.RowsAffected() == 0 {
			return err
		}
		rows, err := tx.Query(ctx, `
			SELECT e.username,e.email,e.enabled_since FROM account_alert_email e JOIN users u USING(username)
			WHERE u.enabled AND e.enabled_since <= $1`, alert.ReceivedAt)
		if err != nil {
			return err
		}
		recipients, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (alertEmailRecipient, error) {
			var r alertEmailRecipient
			err := row.Scan(&r.username, &r.email, &r.since)
			return r, err
		})
		if err != nil {
			return err
		}
		message, err := s.content(alert)
		if err != nil {
			return err
		}
		for _, r := range recipients {
			access, err := resolveAccess(ctx, tx, r.username)
			if err != nil {
				return err
			}
			if !access.Allows(alert.DeviceCode, ReadAlarms) {
				continue
			}
			if _, err := tx.Exec(ctx, `
				INSERT INTO alert_email_deliveries(alert_id,username,email,enabled_since,device_code,message_subject,message_body,message_html)
				VALUES($1,$2,$3,$4,$5,$6,$7,$8)`, alert.ID, r.username, r.email, r.since, alert.DeviceCode,
				message.subject, message.text, message.html); err != nil {
				return err
			}
		}
		return nil
	})
}

type alertEmailDelivery struct {
	id, username, email, device string
	message                     mailMessage
	enabledSince                time.Time
	attempts                    int
}

func (s *AlertEmail) deliver(ctx context.Context) (bool, error) {
	work, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	var d alertEmailDelivery
	err := s.accounts.pool.QueryRow(work, `
		WITH due AS (
			SELECT alert_id,username FROM alert_email_deliveries WHERE outcome IS NULL AND next_attempt_at <= now()
			ORDER BY next_attempt_at,alert_id,username LIMIT 1 FOR UPDATE SKIP LOCKED
		)
		UPDATE alert_email_deliveries m SET attempts=attempts+1,next_attempt_at=now()+interval '1 minute'
		FROM due WHERE (m.alert_id,m.username)=(due.alert_id,due.username)
		RETURNING m.alert_id,m.username,m.email,m.device_code,m.message_subject,m.message_body,m.message_html,m.enabled_since,m.attempts`).
		Scan(&d.id, &d.username, &d.email, &d.device, &d.message.subject, &d.message.text, &d.message.html, &d.enabledSince, &d.attempts)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	outcome := "failed"
	if d.attempts <= alertEmailAttempts {
		allowed, err := s.stillEligible(work, d)
		if err != nil {
			return false, err
		}
		outcome = "cancelled"
		if allowed {
			id := fmt.Sprintf("alert-%x", sha256.Sum256([]byte(d.id+"\x00"+d.username)))
			if d.message.html == "" {
				link := s.linkBase.JoinPath("alerts", d.id).String()
				d.message, err = renderMail(d.message.subject, d.message.text+"\n打开告警详情  "+link, mailCard{
					Category: "设备告警", Title: d.message.subject, Summary: d.message.text, Link: link, LinkText: "查看告警详情",
				})
				if err != nil {
					return false, err
				}
			}
			if err := s.send(work, d.email, d.message, id); err == nil {
				outcome = "sent"
			} else if d.attempts < alertEmailAttempts {
				return true, nil
			} else {
				outcome = "failed"
				log.Print("alert email delivery exhausted retries")
			}
		}
	}
	// Store the SMTP outcome even when shutdown interrupts the worker context.
	finish, cancelFinish := context.WithTimeout(context.WithoutCancel(ctx), 2*time.Second)
	defer cancelFinish()
	_, err = s.accounts.pool.Exec(finish, `
		UPDATE alert_email_deliveries SET outcome=$4 WHERE alert_id=$1 AND username=$2 AND attempts=$3`,
		d.id, d.username, d.attempts, outcome)
	return true, err
}

func (s *AlertEmail) stillEligible(ctx context.Context, d alertEmailDelivery) (bool, error) {
	eligible := false
	err := pgx.BeginTxFunc(ctx, s.accounts.pool, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly}, func(tx pgx.Tx) error {
		var verified bool
		err := tx.QueryRow(ctx, `
			SELECT EXISTS (
				SELECT 1 FROM account_alert_email e JOIN users u USING(username)
				WHERE e.username=$1 AND e.email=$2 AND e.enabled_since=$3 AND u.enabled
			)`, d.username, d.email, d.enabledSince).Scan(&verified)
		if err != nil || !verified {
			return err
		}
		access, err := resolveAccess(ctx, tx, d.username)
		eligible = err == nil && access.Allows(d.device, ReadAlarms)
		return err
	})
	return eligible, err
}

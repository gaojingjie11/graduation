package thesis

import (
	"bytes"
	"context"
	"io"
	"mime"
	"mime/multipart"
	"net/mail"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"
)

func TestAlertEmailUsesVerifiedScopedRecipients(t *testing.T) {
	dsn := os.Getenv("THESIS_TEST_MAIL_DSN")
	if dsn == "" {
		t.Skip("set THESIS_TEST_MAIL_DSN to an empty integration-test database")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	accounts, err := OpenAccounts(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer accounts.Close()
	if err := accounts.InitializeAccess(ctx, NewDataset().Devices); err != nil {
		t.Fatal(err)
	}
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := accounts.pool.Exec(ctx, query, args...); err != nil {
			t.Fatal(err)
		}
	}
	for _, user := range []string{"member", "other", "unbound", "revoked", "paused", "locked"} {
		exec("INSERT INTO users(username,password_hash,name) VALUES($1,''::bytea,$1)", user)
		device := "RHF-01"
		if user == "other" {
			device = "IDF-01"
		}
		exec("INSERT INTO access_grants(username,role_id,device_code) VALUES($1,'operator',$2)", user, device)
	}
	codes := map[string]string{}
	delivered := []string{}
	service := &AlertEmail{
		accounts: accounts, verificationKey: bytes.Repeat([]byte("v"), 32),
		linkBase: &url.URL{Scheme: "https", Host: "workbench.example.com"},
		send: func(_ context.Context, to string, message mailMessage, _ string) error {
			if strings.Contains(message.subject, "验证码") {
				codes[to] = regexp.MustCompile(`[0-9]{6}`).FindString(message.text)
				if codes[to] == "" || !strings.Contains(message.html, codes[to]) {
					t.Fatal("verification message omitted the six-digit code")
				}
			} else {
				delivered = append(delivered, to)
				if !strings.Contains(message.text, "1 号加热炉") || !strings.Contains(message.subject, "严重") ||
					!strings.Contains(message.html, `href="https://workbench.example.com/alerts/SIM-test"`) {
					t.Fatal("unexpected alert message content")
				}
			}
			return nil
		},
	}
	for _, user := range []string{"member", "other", "unbound", "revoked", "paused", "locked"} {
		email := user + "@example.com"
		if err := service.BeginBinding(ctx, user, email); err != nil {
			t.Fatal(err)
		}
		if err := service.BeginBinding(ctx, user, email); err != ErrEmailCooldown {
			t.Fatalf("second verification request: %v", err)
		}
		if err := service.ConfirmBinding(ctx, user, "12345A"); err != ErrEmailCode {
			t.Fatalf("non-numeric code accepted: %v", err)
		}
		if user == "locked" {
			wrong := "000000"
			if codes[email] == wrong {
				wrong = "000001"
			}
			for range emailCodeAttemptLimit {
				if err := service.ConfirmBinding(ctx, user, wrong); err != ErrEmailCode {
					t.Fatalf("wrong code result: %v", err)
				}
			}
			if err := service.ConfirmBinding(ctx, user, codes[email]); err != ErrEmailCode {
				t.Fatalf("locked code result: %v", err)
			}
			if err := service.BeginBinding(ctx, user, email); err != ErrEmailCooldown {
				t.Fatalf("locked resend result: %v", err)
			}
			continue
		}
		if user == "unbound" {
			continue
		}
		if err := service.ConfirmBinding(ctx, user, codes[email]); err != nil {
			t.Fatal(err)
		}
		if err := service.ConfirmBinding(ctx, user, codes[email]); err != ErrEmailCode {
			t.Fatalf("reused code result: %v", err)
		}
	}
	if err := service.SetEnabled(ctx, "paused", false); err != nil {
		t.Fatal(err)
	}
	// enabled_since comes from PostgreSQL. Use the same clock for this
	// post-subscription event, even when the test database runs in a VM.
	var now time.Time
	if err := accounts.pool.QueryRow(ctx, `SELECT clock_timestamp()`).Scan(&now); err != nil {
		t.Fatal(err)
	}
	event := Alert{ReceivedAt: now, ID: "SIM-test", DeviceCode: "RHF-01", DeviceName: "1 号加热炉",
		Title: "均热段温度超限", Severity: "critical", OccurredAt: now.Add(-2 * time.Minute)}
	if err := service.enqueue(ctx, event); err != nil {
		t.Fatal(err)
	}
	exec("DELETE FROM access_grants WHERE username='revoked'")
	for range 2 {
		if err := service.dispatch(ctx, []Alert{event}); err != nil {
			t.Fatal(err)
		}
	}
	if len(delivered) != 1 || delivered[0] != "member@example.com" {
		t.Fatalf("expected one notification to the authorized, verified recipient, got %d", len(delivered))
	}
	var sent, stopped int
	if err := accounts.pool.QueryRow(ctx, `SELECT count(*) FILTER (WHERE outcome='sent'),
		count(*) FILTER (WHERE outcome='cancelled') FROM alert_email_deliveries`).Scan(&sent, &stopped); err != nil {
		t.Fatal(err)
	}
	if sent != 1 || stopped != 1 {
		t.Fatalf("delivery outcomes: %d sent, %d cancelled", sent, stopped)
	}
}

func TestAlertSMTPPrivateConfiguration(t *testing.T) {
	path := filepath.Join(t.TempDir(), "smtp.json")
	t.Setenv("THESIS_SMTP_ADDR", "")
	t.Setenv("THESIS_SMTP_CONFIG_FILE", path)
	if err := os.WriteFile(path, []byte(`{"addr":"smtp.example.com:465","from":"alerts@example.com","username":"alerts@example.com","password":"test-credential"}`), 0600); err != nil {
		t.Fatal(err)
	}
	sender, err := loadAlertSMTP()
	if err != nil || sender == nil || sender.host != "smtp.example.com" || sender.port != "465" {
		t.Fatal("private SMTP configuration failed to load")
	}
	if err := os.Chmod(path, 0644); err != nil {
		t.Fatal(err)
	}
	if sender, err := loadAlertSMTP(); err == nil || sender != nil {
		t.Fatal("SMTP accepted a configuration with public read permissions")
	}
}

func TestAlertEmailMIME(t *testing.T) {
	base := &url.URL{Scheme: "https", Host: "workbench.example.com"}
	service := &AlertEmail{linkBase: base}
	binding, err := service.verificationMail("test-member", "000042")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(binding.html, ">000042</div>") || !strings.Contains(binding.html, "test-member") ||
		!strings.Contains(binding.html, `href="https://workbench.example.com/profile"`) {
		t.Fatal("verification template missing the code or personal-center link")
	}
	event := Alert{ID: "SIM-test", DeviceCode: "RHF-01", DeviceName: "1 号加热炉",
		Title: "炉温超上限", Severity: "critical", Action: "核对 <img> 传感器", OccurredAt: time.Now()}
	alert, err := service.content(event)
	if err != nil {
		t.Fatal(err)
	}
	smtp := &alertSMTP{from: "alert@example.com"}
	wire, err := smtp.message("member@example.com", alert, "test-message")
	if err != nil {
		t.Fatal(err)
	}
	parsed, err := mail.ReadMessage(bytes.NewReader(wire))
	if err != nil {
		t.Fatal(err)
	}
	subject, err := new(mime.WordDecoder).DecodeHeader(parsed.Header.Get("Subject"))
	if err != nil || subject != "【设备告警 · 严重】炉温超上限" {
		t.Fatalf("unexpected alert email subject %q, error %v", subject, err)
	}
	media, params, err := mime.ParseMediaType(parsed.Header.Get("Content-Type"))
	if err != nil || media != "multipart/alternative" {
		t.Fatalf("unexpected media type %q", media)
	}
	reader := multipart.NewReader(parsed.Body, params["boundary"])
	for _, expected := range []struct{ media, text string }{
		{"text/plain", "https://workbench.example.com/alerts/SIM-test"},
		{"text/html", `href="https://workbench.example.com/alerts/SIM-test"`},
	} {
		part, err := reader.NextPart()
		if err != nil {
			t.Fatal(err)
		}
		body, err := io.ReadAll(part)
		if err != nil || !strings.HasPrefix(part.Header.Get("Content-Type"), expected.media) ||
			!strings.Contains(string(body), expected.text) {
			t.Fatalf("missing %s body or link", expected.media)
		}
		if strings.Contains(string(body), "模拟采样") || strings.Contains(string(body), "模拟告警") {
			t.Fatalf("unexpected sample label in %s", expected.media)
		}
		if expected.media == "text/html" && (!strings.Contains(string(body), "&lt;img&gt;") || strings.Contains(string(body), "<img>")) {
			t.Fatal("alert content did not escape HTML")
		}
	}
}

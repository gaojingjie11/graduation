package thesis

import (
	"bytes"
	"context"
	"crypto/tls"
	"encoding/json"
	"errors"
	"fmt"
	"mime"
	"mime/multipart"
	"mime/quotedprintable"
	"net"
	"net/smtp"
	"net/textproto"
	"os"
	"path/filepath"
	"strings"
	"time"
)

type alertSMTP struct {
	addr, host, port, from, username, password string
}

type alertSMTPConfig struct {
	Addr     string `json:"addr"`
	From     string `json:"from"`
	Username string `json:"username"`
	Password string `json:"password"`
}

func loadAlertSMTP() (*alertSMTP, error) {
	cfg := alertSMTPConfig{
		Addr: os.Getenv("THESIS_SMTP_ADDR"), From: os.Getenv("THESIS_SMTP_FROM"),
		Username: os.Getenv("THESIS_SMTP_USERNAME"), Password: os.Getenv("THESIS_SMTP_PASSWORD"),
	}
	if strings.TrimSpace(cfg.Addr) == "" {
		path := os.Getenv("THESIS_SMTP_CONFIG_FILE")
		explicit := path != ""
		if !explicit {
			home, err := os.UserHomeDir()
			if err != nil {
				return nil, err
			}
			path = filepath.Join(home, ".local", "state", "industrial-thesis", "smtp.json")
		}
		raw, err := readVaultPrivate(path)
		if errors.Is(err, os.ErrNotExist) && !explicit {
			return nil, nil
		}
		if err != nil {
			return nil, err
		}
		defer clear(raw)
		if err := json.Unmarshal(raw, &cfg); err != nil {
			return nil, errors.New("invalid SMTP configuration file")
		}
	}
	addr := strings.TrimSpace(cfg.Addr)
	host, port, err := net.SplitHostPort(addr)
	from, valid := mailbox(cfg.From)
	if err != nil || host == "" || port == "" || !valid || (cfg.Username == "") != (cfg.Password == "") {
		return nil, errors.New("SMTP configuration is incomplete or invalid")
	}
	return &alertSMTP{addr: addr, host: host, port: port, from: from, username: cfg.Username, password: cfg.Password}, nil
}

func (s *alertSMTP) send(ctx context.Context, to string, message mailMessage, id string) error {
	encoded, err := s.message(to, message, id)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	dialer := net.Dialer{}
	conn, err := dialer.DialContext(ctx, "tcp", s.addr)
	if err != nil {
		return err
	}
	defer conn.Close()
	stop := context.AfterFunc(ctx, func() { _ = conn.Close() })
	defer stop()
	deadline, _ := ctx.Deadline()
	if err := conn.SetDeadline(deadline); err != nil {
		return err
	}
	tlsConfig := &tls.Config{ServerName: s.host, MinVersion: tls.VersionTLS12}
	var transport net.Conn = conn
	if s.port == "465" {
		transport = tls.Client(conn, tlsConfig)
	}
	client, err := smtp.NewClient(transport, s.host)
	if err != nil {
		return err
	}
	defer client.Close()
	if s.port != "465" {
		if err := client.StartTLS(tlsConfig); err != nil {
			return err
		}
	}
	if s.username != "" {
		if err := client.Auth(smtp.PlainAuth("", s.username, s.password, s.host)); err != nil {
			return err
		}
	}
	if err := client.Mail(s.from); err != nil {
		return err
	}
	if err := client.Rcpt(to); err != nil {
		return err
	}
	data, err := client.Data()
	if err != nil {
		return err
	}
	if _, err := data.Write(encoded); err != nil {
		return err
	}
	return data.Close()
}

func (s *alertSMTP) message(to string, content mailMessage, id string) ([]byte, error) {
	var message bytes.Buffer
	domain := s.from[strings.LastIndexByte(s.from, '@')+1:]
	writer := multipart.NewWriter(&message)
	fmt.Fprintf(&message, "From: %s <%s>\r\nTo: <%s>\r\nSubject: %s\r\nDate: %s\r\nMessage-ID: <%s@%s>\r\n",
		mime.BEncoding.Encode("UTF-8", "热轧智维"), s.from, to, mime.BEncoding.Encode("UTF-8", content.subject),
		time.Now().Format(time.RFC1123Z), id, domain)
	fmt.Fprintf(&message, "MIME-Version: 1.0\r\nContent-Type: multipart/alternative; boundary=\"%s\"\r\n\r\n", writer.Boundary())
	for _, part := range []struct{ mime, body string }{{"text/plain", content.text}, {"text/html", content.html}} {
		header := textproto.MIMEHeader{}
		header.Set("Content-Type", part.mime+"; charset=UTF-8")
		header.Set("Content-Transfer-Encoding", "quoted-printable")
		output, err := writer.CreatePart(header)
		if err != nil {
			return nil, err
		}
		encoded := quotedprintable.NewWriter(output)
		if _, err := encoded.Write([]byte(part.body)); err != nil {
			return nil, err
		}
		if err := encoded.Close(); err != nil {
			return nil, err
		}
	}
	if err := writer.Close(); err != nil {
		return nil, err
	}
	return message.Bytes(), nil
}

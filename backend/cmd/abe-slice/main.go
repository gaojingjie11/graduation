// Command abe-slice verifies the RHF-01 daily replay envelope against resolved grants.
package main

import (
	"bufio"
	"bytes"
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"os/exec"
	"slices"
	"time"

	"ruitong-new-service/service/thesis"
)

const (
	deviceCode = thesis.ReheatFurnace1Code
	day        = "2026-11-08"
	profile    = "rcr_short_ternary_n256_q24"
)

var policy = "(actor:human OR actor:data) AND " + thesis.TelemetryAttribute(deviceCode)

type envelope struct {
	Profile    string `json:"profile"`
	DeviceCode string `json:"deviceCode"`
	Day        string `json:"day"`
	Policy     string `json:"policy"`
	Payload    string `json:"abeCiphertext"`
	Sealed     []byte `json:"aesGcmCiphertext"`
}

func (e envelope) aad() []byte {
	return fmt.Appendf(nil, "%s|%s|%s|%s|%x", e.Profile, e.DeviceCode, e.Day, e.Policy, sha256.Sum256([]byte(e.Payload)))
}

type cryptoReply struct {
	Profile  string  `json:"profile"`
	Payload  string  `json:"payload"`
	DEK      []byte  `json:"dek"`
	ABEDecMs float64 `json:"abeDecMs"`
	Error    string  `json:"error"`
}

type worker struct {
	in  *json.Encoder
	out *json.Decoder
}

var errPolicy = errors.New("DENY_POLICY")

func (w worker) call(request map[string]any) (cryptoReply, error) {
	var reply cryptoReply
	if err := w.in.Encode(request); err != nil {
		return reply, err
	}
	if err := w.out.Decode(&reply); err != nil {
		return reply, err
	}
	switch reply.Error {
	case "":
		return reply, nil
	case "DENY_POLICY":
		return reply, errPolicy
	default:
		return reply, errors.New("crypto worker rejected the request")
	}
}

func newGCM(key []byte) (cipher.AEAD, error) {
	if len(key) != 32 {
		return nil, errors.New("expected a 32-byte data encryption key")
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	return cipher.NewGCM(block)
}

func openPayload(aead cipher.AEAD, sealed, aad []byte) ([]byte, error) {
	nonceSize := aead.NonceSize()
	if len(sealed) < nonceSize+aead.Overhead() {
		return nil, errors.New("truncated AES-GCM payload")
	}
	return aead.Open(nil, sealed[:nonceSize], sealed[nonceSize:], aad)
}

func sourcePoints() []thesis.Point {
	start := time.Date(2026, time.November, 8, 0, 0, 0, 0, time.FixedZone("UTC+8", 8*3600))
	end := start.Add(24 * time.Hour)
	var result []thesis.Point
	for _, point := range thesis.NewDataset().History[deviceCode] {
		if !point.Time.Before(start) && point.Time.Before(end) {
			result = append(result, point)
		}
	}
	return result
}

func run(ctx context.Context, python string, out io.Writer, path string) error {
	cmd := exec.CommandContext(ctx, python, "-m", "rcr.worker")
	input, err := cmd.StdinPipe()
	if err != nil {
		return err
	}
	output, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	if err := cmd.Start(); err != nil {
		return err
	}
	defer func() {
		_ = input.Close()
		_ = cmd.Wait()
	}()
	crypto := worker{json.NewEncoder(input), json.NewDecoder(bufio.NewReader(output))}
	initial, err := crypto.call(map[string]any{
		"op": "setup",
		"universe": []string{"actor:human", "actor:data", thesis.TelemetryAttribute(deviceCode),
			thesis.TelemetryAttribute(thesis.InducedDraftFanCode)},
	})
	if err != nil {
		return err
	}
	if initial.Profile != profile {
		return errors.New("unexpected crypto worker profile")
	}
	points := sourcePoints()
	if len(points) != 288 {
		return fmt.Errorf("expected 288 points, got %d", len(points))
	}
	plain, err := json.Marshal(points)
	if err != nil {
		return err
	}

	dek := make([]byte, 32)
	if _, err := rand.Read(dek); err != nil {
		return err
	}
	wrapped, err := crypto.call(map[string]any{"op": "encaps", "policy": policy, "dek": dek})
	if err != nil {
		return err
	}
	if wrapped.Payload == "" {
		return errors.New("missing lattice ciphertext")
	}
	gcm, err := newGCM(dek)
	if err != nil {
		return err
	}
	item := envelope{Profile: profile, DeviceCode: deviceCode, Day: day, Policy: policy, Payload: wrapped.Payload}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return err
	}
	item.Sealed = gcm.Seal(nonce, nonce, plain, item.aad())
	data, err := json.Marshal(item)
	if err != nil {
		return err
	}
	file, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	_, writeErr := file.Write(data)
	if err := errors.Join(writeErr, file.Close()); err != nil {
		return err
	}
	reloaded, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	if bytes.Contains(reloaded, plain) {
		return errors.New("business plaintext was persisted")
	}
	item = envelope{}
	if err := json.Unmarshal(reloaded, &item); err != nil {
		return err
	}

	raw := []string{thesis.ReadAssets, thesis.UseAnalysis, thesis.ReadTelemetry}
	cases := []struct {
		name        string
		actor       string
		permissions []string
	}{
		{"production-data", "data", raw},
		{"production-human", "human", raw},
		{"flue-only-data", "data", []string{thesis.ReadAssets, thesis.UseAnalysis}},
		{"maintenance", "maintenance", raw},
		{"coordinator", "coordinator", raw},
	}
	for _, attempt := range cases {
		access := thesis.Access{Devices: map[string]thesis.DeviceAccess{
			deviceCode:                 {Permissions: attempt.permissions},
			thesis.InducedDraftFanCode: {Permissions: raw},
		}}
		want := (attempt.actor == "human" || attempt.actor == "data") &&
			access.Allows(deviceCode, thesis.ReadTelemetry) &&
			(attempt.actor != "data" || access.Allows(deviceCode, thesis.UseAnalysis))
		attributes := access.TelemetryAttributes(attempt.actor)
		request := map[string]any{"op": "decaps", "policy": item.Policy, "payload": item.Payload,
			"subject": attempt.name, "attributes": attributes}
		key, err := crypto.call(request)
		if !want && errors.Is(err, errPolicy) {
			fmt.Fprintf(out, "%s: DENY_POLICY\n", attempt.name)
			continue
		}
		if err != nil || !want {
			return fmt.Errorf("%s: Go decision and lattice policy disagree: %v", attempt.name, err)
		}
		aead, err := newGCM(key.DEK)
		if err != nil {
			return err
		}
		aad := item.aad()
		started := time.Now()
		opened, err := openPayload(aead, item.Sealed, aad)
		aesDecMs := float64(time.Since(started)) / float64(time.Millisecond)
		if err != nil || !bytes.Equal(opened, plain) {
			return fmt.Errorf("%s: AES-GCM validation failed", attempt.name)
		}
		altered := slices.Clone(item.Sealed)
		altered[len(altered)-1] ^= 1
		if _, err := openPayload(aead, altered, item.aad()); err == nil {
			return errors.New("AES-GCM accepted an altered ciphertext")
		}
		alteredMetadata := item
		alteredMetadata.Day = "2026-11-09"
		if _, err := openPayload(aead, item.Sealed, alteredMetadata.aad()); err == nil {
			return errors.New("AES-GCM accepted altered metadata")
		}
		fmt.Fprintf(out, "%s: ALLOW (%d samples), tamper rejected, ABE %.3f ms, AES %.3f ms\n", attempt.name, len(points), key.ABEDecMs, aesDecMs)
	}
	return nil
}

func main() {
	python := flag.String("python", "python3", "Python interpreter with the rcr package installed")
	output := flag.String("out", "", "new path for the encrypted envelope")
	flag.Parse()
	if *output == "" {
		fmt.Fprintln(os.Stderr, "-out is required")
		os.Exit(2)
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	if err := run(ctx, *python, os.Stdout, *output); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

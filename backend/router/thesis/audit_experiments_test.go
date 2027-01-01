package thesis

import (
	"encoding/json"
	"net/http"
	"path/filepath"
	"testing"

	"github.com/gin-gonic/gin"

	data "ruitong-new-service/service/thesis"
)

func TestAuditBenchResultsAndDownloadWithConfiguredDir(t *testing.T) {
	gin.SetMode(gin.TestMode)
	experimentsDir, err := filepath.Abs(filepath.Join("..", "..", "..", "crypto-service", "experiments"))
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv("THESIS_EXPERIMENTS_DIR", experimentsDir)

	accounts := &mutablePasswordAccounts{
		user: data.User{Username: "auditor", Name: "审计员", CredentialVersion: 1},
		access: data.Access{
			Permissions: []string{data.ViewAudit, data.ExportAudit},
			Revision:    1,
		},
	}
	engine, err := testEngine(accounts)
	if err != nil {
		t.Fatal(err)
	}
	token, err := (&api{key: []byte("ssssssssssssssssssssssssssssssss")}).signToken("auditor", 1)
	if err != nil {
		t.Fatal(err)
	}

	res := scopedRequest(engine, http.MethodGet, "/audit-bench/results", token, "")
	if res.Code != http.StatusOK {
		t.Fatalf("audit-bench results status = %d, body = %s", res.Code, res.Body.String())
	}
	var payload struct {
		Data struct {
			Micro       *benchArtifact `json:"micro"`
			Online      *benchArtifact `json:"online"`
			OnlineQwen4 *benchArtifact `json:"online_qwen4"`
			Access      *benchArtifact `json:"access"`
		} `json:"data"`
	}
	if err := json.Unmarshal(res.Body.Bytes(), &payload); err != nil {
		t.Fatalf("decode results: %v", err)
	}
	if payload.Data.Micro == nil || payload.Data.Access == nil {
		t.Fatalf("expected micro and access artifacts, got %+v", payload.Data)
	}

	dl := scopedRequest(engine, http.MethodGet, "/audit-bench/results/micro/csv", token, "")
	if dl.Code != http.StatusOK || dl.Body.Len() == 0 {
		t.Fatalf("micro csv download status = %d len = %d", dl.Code, dl.Body.Len())
	}

	t.Setenv("THESIS_EXPERIMENTS_DIR", t.TempDir())
	missing := scopedRequest(engine, http.MethodGet, "/audit-bench/results", token, "")
	if missing.Code != http.StatusServiceUnavailable {
		t.Fatalf("missing experiments status = %d, want 503", missing.Code)
	}
}

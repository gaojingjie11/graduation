package thesis

import (
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"path/filepath"

	"github.com/gin-gonic/gin"
)

const defaultExperimentDirectory = "../crypto-service/experiments"
const containerExperimentDirectory = "/opt/experiments"
const microbenchArtifact = "2026-12-03-microbench"
const onlineBenchArtifact = "phase2c-online"
const onlineQwen4BenchArtifact = "phase2c-qwen4-35b-a3b"
const accessBenchArtifact = "fixed-access"

func resolveExperimentDirectory() string {
	if configured := os.Getenv("THESIS_EXPERIMENTS_DIR"); configured != "" {
		return configured
	}
	if info, err := os.Stat(defaultExperimentDirectory); err == nil && info.IsDir() {
		return defaultExperimentDirectory
	}
	if info, err := os.Stat(containerExperimentDirectory); err == nil && info.IsDir() {
		return containerExperimentDirectory
	}
	return defaultExperimentDirectory
}

type benchArtifact struct {
	Environment json.RawMessage `json:"environment"`
	Groups      json.RawMessage `json:"groups"`
	StopReason  string          `json:"stopReason,omitempty"`
}

func readBenchResult(name string) (*benchArtifact, error) {
	raw, err := os.ReadFile(filepath.Join(resolveExperimentDirectory(), name+".json"))
	if err != nil {
		return nil, err
	}
	var artifact benchArtifact
	if err := json.Unmarshal(raw, &artifact); err != nil {
		return nil, err
	}
	if len(artifact.Groups) == 0 {
		return nil, errors.New("benchmark groups missing")
	}
	return &artifact, nil
}

func auditBenchResults(c *gin.Context) {
	micro, err := readBenchResult(microbenchArtifact)
	if err != nil {
		fail(c, http.StatusServiceUnavailable, "无法读取密码微基准记录")
		return
	}
	online, err := readBenchResult(onlineBenchArtifact)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		fail(c, http.StatusServiceUnavailable, "无法读取端到端基准记录")
		return
	}
	onlineQwen4, err := readBenchResult(onlineQwen4BenchArtifact)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		fail(c, http.StatusServiceUnavailable, "无法读取 Qwen4 端到端基准记录")
		return
	}
	access, err := readBenchResult(accessBenchArtifact)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		fail(c, http.StatusServiceUnavailable, "无法读取固定数据访问记录")
		return
	}
	ok(c, gin.H{"micro": micro, "online": online, "online_qwen4": onlineQwen4, "access": access})
}

func auditBenchDownload(c *gin.Context) {
	var name string
	switch c.Param("kind") {
	case "micro":
		name = microbenchArtifact
	case "online":
		name = onlineBenchArtifact
	case "online_qwen4":
		name = onlineQwen4BenchArtifact
	case "access":
		name = accessBenchArtifact
	default:
		fail(c, http.StatusNotFound, "实验记录不存在")
		return
	}
	format := c.Param("format")
	contentType := "text/csv; charset=utf-8"
	switch format {
	case "csv":
	case "json":
		contentType = "application/json"
	default:
		fail(c, http.StatusNotFound, "实验导出格式不支持")
		return
	}
	filename := name + "." + format
	fullname := filepath.Join(resolveExperimentDirectory(), filename)
	if _, err := os.Stat(fullname); err != nil {
		fail(c, http.StatusNotFound, "实验记录尚未生成")
		return
	}
	c.Header("Content-Type", contentType)
	c.FileAttachment(fullname, filename)
}

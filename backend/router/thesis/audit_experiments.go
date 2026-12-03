package thesis

import (
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"path/filepath"

	"github.com/gin-gonic/gin"
)

const experimentDirectory = "../crypto-service/experiments"
const microbenchArtifact = "2026-12-03-microbench"
const onlineBenchArtifact = "phase2c-online"

type benchArtifact struct {
	Environment json.RawMessage `json:"environment"`
	Groups      json.RawMessage `json:"groups"`
	StopReason  string          `json:"stopReason,omitempty"`
}

func readBenchResult(name string) (*benchArtifact, error) {
	raw, err := os.ReadFile(filepath.Join(experimentDirectory, name+".json"))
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
	ok(c, gin.H{"micro": micro, "online": online})
}

func auditBenchDownload(c *gin.Context) {
	var name string
	switch c.Param("kind") {
	case "micro":
		name = microbenchArtifact
	case "online":
		name = onlineBenchArtifact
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
	fullname := filepath.Join(experimentDirectory, filename)
	if _, err := os.Stat(fullname); err != nil {
		fail(c, http.StatusNotFound, "实验记录尚未生成")
		return
	}
	c.Header("Content-Type", contentType)
	c.FileAttachment(fullname, filename)
}

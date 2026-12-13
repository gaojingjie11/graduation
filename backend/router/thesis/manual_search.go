package thesis

import (
	"net/http"
	"slices"
	"strconv"

	"github.com/gin-gonic/gin"
	"ruitong-new-service/service/thesis"
)

type manualCatalog interface {
	ManualCatalog(thesis.Dataset) ([]thesis.ManualEntry, error)
}

func (a *api) searchPublishedManuals(c *gin.Context, codes []string) {
	access := currentAccess(c)
	for i, code := range codes {
		if slices.Contains(codes[:i], code) {
			fail(c, http.StatusBadRequest, "设备编码重复")
			return
		}
		if len(thesis.KnowledgeLevels(access, code)) == 0 {
			fail(c, http.StatusForbidden, "当前账号无权查询该设备规程")
			return
		}
	}
	catalog, ready := a.vault.(manualCatalog)
	if !ready {
		vaultError(c, thesis.ErrVaultStorage)
		return
	}
	entries, err := catalog.ManualCatalog(a.dataset)
	if err != nil {
		vaultError(c, err)
		return
	}
	chunks := make([]thesis.ManualChunk, 0)
	locked, numeric, required := 0, 0, 0
	for _, entry := range entries {
		scope := entry.Devices
		if len(scope) == 0 {
			scope = codes
		}
		if slices.ContainsFunc(scope, func(code string) bool { return !slices.Contains(codes, code) }) {
			continue
		}
		if slices.ContainsFunc(scope, func(code string) bool { return !slices.Contains(thesis.KnowledgeLevels(access, code), entry.Level) }) {
			locked++
			if required == 0 || entry.Level < required {
				required = entry.Level
			}
			continue
		}
		if entry.Telemetry && slices.ContainsFunc(scope, func(code string) bool { return !access.Allows(code, thesis.ReadTelemetry) }) {
			numeric++
			continue
		}
		// Any failure after preauthorization is an error, never a partial success.
		raw, err := a.readVault(c, entry.Ref())
		if err != nil {
			vaultError(c, err)
			return
		}
		chunk, err := entry.Decode(raw)
		clear(raw)
		if err != nil {
			vaultError(c, err)
			return
		}
		chunks = append(chunks, chunk)
	}
	result := gin.H{"encryptedCorpus": true, "chunks": chunks, "lockedHighClearanceCount": locked, "lockedTelemetryCount": numeric}
	if required != 0 {
		result["requiredClearance"] = "L" + strconv.Itoa(required)
	}
	ok(c, result)
}

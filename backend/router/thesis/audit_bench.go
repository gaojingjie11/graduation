package thesis

import (
	"context"
	"encoding/csv"
	"errors"
	"net/http"
	"slices"
	"strconv"
	"time"

	"github.com/gin-gonic/gin"

	"ruitong-new-service/service/thesis"
)

type vaultAuditReader interface {
	ListVaultAudits(context.Context, thesis.VaultAuditFilter, int) ([]thesis.VaultAuditView, error)
}

type vaultAuditPager interface {
	ListVaultAuditsPage(context.Context, thesis.VaultAuditFilter, int, int) ([]thesis.VaultAuditView, int64, error)
}

func parseAuditFilter(c *gin.Context) (thesis.VaultAuditFilter, error) {
	filter := thesis.VaultAuditFilter{
		Username: c.Query("username"), TaskID: c.Query("taskId"), Actor: c.Query("actor"), Scheme: c.Query("scheme"),
		Decision: c.Query("decision"), Scope: c.Query("scope"),
	}
	if len(filter.Username) > 80 || len(filter.TaskID) > 36 || !slices.Contains([]string{"", "human", "data", "maintenance"}, filter.Actor) ||
		!slices.Contains([]string{"", thesis.LatticeVaultScheme, thesis.PairingVaultScheme}, filter.Scheme) ||
		!slices.Contains([]string{"", "online", "sandbox"}, filter.Scope) ||
		!slices.Contains([]string{"", "ALLOW", "DENY_POLICY", "DENY_COLLUSION", "DENY_GCM_AUTH",
			"DENY_CRYPTO_UNAVAILABLE", "DENY_STORAGE_UNAVAILABLE"}, filter.Decision) {
		return filter, errors.New("invalid audit filter")
	}
	for key, field := range map[string]**time.Time{"from": &filter.From, "to": &filter.To} {
		if input := c.Query(key); input != "" {
			value, err := time.Parse(time.RFC3339, input)
			if err != nil {
				return filter, err
			}
			*field = &value
		}
	}
	if filter.From != nil && filter.To != nil && !filter.From.Before(*filter.To) {
		return filter, errors.New("invalid audit time interval")
	}
	return filter, nil
}

func (a *api) auditLedger(c *gin.Context) {
	reader, okReader := a.accounts.(vaultAuditReader)
	if !okReader {
		fail(c, http.StatusServiceUnavailable, "审计服务暂时不可用")
		return
	}
	filter, err := parseAuditFilter(c)
	if err != nil {
		fail(c, http.StatusBadRequest, "审计筛选条件无效")
		return
	}
	if value := c.Query("before"); value != "" {
		filter.BeforeID, err = strconv.ParseInt(value, 10, 64)
		if err != nil || filter.BeforeID < 1 {
			fail(c, http.StatusBadRequest, "审计分页参数无效")
			return
		}
		const cursorSize = 25
		entries, err := reader.ListVaultAudits(c.Request.Context(), filter, cursorSize+1)
		if err != nil {
			fail(c, http.StatusServiceUnavailable, "无法读取审计记录")
			return
		}
		next := int64(0)
		if len(entries) > cursorSize {
			entries = entries[:cursorSize]
			next = entries[cursorSize-1].ID
		}
		ok(c, gin.H{"entries": entries, "nextBefore": next})
		return
	}
	pageNum := 1
	if raw := c.Query("page"); raw != "" {
		parsed, parseErr := strconv.Atoi(raw)
		if parseErr != nil || parsed < 1 || parsed > 100000 {
			fail(c, http.StatusBadRequest, "审计页码参数无效")
			return
		}
		pageNum = parsed
	}
	pageSize := 20
	if raw := c.Query("pageSize"); raw != "" {
		parsed, parseErr := strconv.Atoi(raw)
		if parseErr != nil || !slices.Contains([]int{10, 20, 25, 50, 100}, parsed) {
			fail(c, http.StatusBadRequest, "每页条数须为 10、20、25、50 或 100")
			return
		}
		pageSize = parsed
	}
	if pager, supportsPages := a.accounts.(vaultAuditPager); supportsPages {
		entries, total, err := pager.ListVaultAuditsPage(c.Request.Context(), filter, pageNum, pageSize)
		if err != nil {
			fail(c, http.StatusServiceUnavailable, "无法读取审计记录")
			return
		}
		if entries == nil {
			entries = []thesis.VaultAuditView{}
		}
		totalPages := 0
		if total > 0 {
			totalPages = int((total + int64(pageSize) - 1) / int64(pageSize))
		}
		next := int64(0)
		if int64(pageNum)*int64(pageSize) < total && len(entries) > 0 {
			next = entries[len(entries)-1].ID
		}
		ok(c, gin.H{
			"entries":    entries,
			"total":      total,
			"page":       pageNum,
			"pageSize":   pageSize,
			"totalPages": totalPages,
			"nextBefore": next,
		})
		return
	}
	entries, err := reader.ListVaultAudits(c.Request.Context(), filter, pageSize+1)
	if err != nil {
		fail(c, http.StatusServiceUnavailable, "无法读取审计记录")
		return
	}
	next := int64(0)
	if len(entries) > pageSize {
		entries = entries[:pageSize]
		next = entries[pageSize-1].ID
	}
	ok(c, gin.H{"entries": entries, "total": len(entries), "page": pageNum, "pageSize": pageSize, "totalPages": 1, "nextBefore": next})
}

func (a *api) exportAudit(c *gin.Context) {
	reader, exists := a.accounts.(vaultAuditReader)
	if !exists {
		fail(c, http.StatusServiceUnavailable, "审计服务暂时不可用")
		return
	}
	filter, err := parseAuditFilter(c)
	if err != nil {
		fail(c, http.StatusBadRequest, "审计筛选条件无效")
		return
	}
	// Buffer the report before sending headers so a database error cannot look like a complete export.
	rows, err := reader.ListVaultAudits(c.Request.Context(), filter, 10001)
	if err != nil {
		fail(c, http.StatusServiceUnavailable, "审计导出失败")
		return
	}
	if len(rows) > 10000 {
		fail(c, http.StatusUnprocessableEntity, "导出超过 10000 条，请按时间或账号缩小范围")
		return
	}
	c.Header("Content-Type", "text/csv; charset=utf-8")
	c.Header("Content-Disposition", "attachment; filename=access-audit.csv")
	output := csv.NewWriter(c.Writer)
	if err := output.Write([]string{"编号", "时间", "账号", "姓名", "主体", "方案", "判定", "资源", "任务", "数据范围",
		"网关(ms)", "存储(ms)", "签发(ms)", "ABE算法(ms)", "ABE传输(ms)", "AES解密(ms)"}); err != nil {
		return
	}
	for _, row := range rows {
		if err := output.Write(thesis.VaultAuditCSV(row)); err != nil {
			return
		}
	}
	output.Flush()
}

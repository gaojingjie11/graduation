package thesis

import (
	"context"
	"math"
	"net/http"
	"time"

	"github.com/gin-gonic/gin"

	"ruitong-new-service/service/thesis"
)

type vaultSecurityReader interface {
	SecurityView(context.Context) (thesis.VaultSecurityView, error)
	RunVaultSandbox(context.Context, string) (thesis.VaultSandboxResult, error)
}

type vaultSubjectReader interface {
	RecentVaultSubjectKeys(context.Context) ([]thesis.VaultSubjectView, error)
}

func (a *api) security(c *gin.Context) {
	vault, enabled := a.vault.(vaultSecurityReader)
	subjects, available := a.accounts.(vaultSubjectReader)
	if !enabled || !available {
		fail(c, http.StatusServiceUnavailable, "加密与凭证工作区暂时不可用")
		return
	}
	ctx := c.Request.Context()
	view, err := vault.SecurityView(ctx)
	if err != nil {
		fail(c, http.StatusServiceUnavailable, "暂时无法读取加密参数与策略矩阵")
		return
	}
	view.Keys, err = subjects.RecentVaultSubjectKeys(ctx)
	if err != nil {
		fail(c, http.StatusServiceUnavailable, "暂时无法读取签发记录")
		return
	}
	if view.Keys == nil {
		view.Keys = []thesis.VaultSubjectView{}
	}
	ok(c, view)
}

func (a *api) securitySandbox(c *gin.Context) {
	scenario := c.Param("id")
	switch scenario {
	case "A", "B", "C", "D":
	default:
		fail(c, http.StatusNotFound, "该验证场景不存在")
		return
	}
	vault, enabled := a.vault.(vaultSecurityReader)
	auditor, available := a.accounts.(vaultAuditor)
	if !enabled || !available {
		fail(c, http.StatusServiceUnavailable, "沙箱或审计服务暂时不可用")
		return
	}
	id, err := newProposalID()
	if err != nil {
		fail(c, http.StatusServiceUnavailable, "暂时无法开始验证")
		return
	}
	start := time.Now()
	result, err := vault.RunVaultSandbox(c.Request.Context(), scenario)
	decision := result.Decision
	if err != nil {
		decision = thesis.ErrVaultCrypto.Error()
	}
	handlerMS := float64(time.Since(start)) / float64(time.Millisecond)
	timing := result.Timing
	if err == nil && result.ElapsedMS > 0 {
		timing.ABERPC = math.Max(0, handlerMS-result.ElapsedMS)
	}
	ctx, cancel := context.WithTimeout(context.WithoutCancel(c.Request.Context()), 2*time.Second)
	defer cancel()
	if err := auditor.RecordVaultAudit(ctx, thesis.VaultAudit{
		RequestID: id, Username: currentAccount(c).Username, Actor: "human", Sandbox: true,
		Revision: currentAccess(c).Revision, Scheme: thesis.LatticeVaultScheme, Decision: decision,
		Ref:       thesis.VaultRef{ID: "sandbox_" + scenario + "_" + id, Kind: "sandbox", Policy: result.Policy},
		Timing:    timing,
		HandlerMS: handlerMS,
	}); err != nil {
		fail(c, http.StatusServiceUnavailable, "验证结果未写入审计，请重试")
		return
	}
	if err != nil {
		fail(c, http.StatusServiceUnavailable, "沙箱验证未能完成")
		return
	}
	ok(c, result)
}

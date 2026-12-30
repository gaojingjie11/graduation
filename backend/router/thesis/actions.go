package thesis

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"ruitong-new-service/service/thesis"
)

type actionStore interface {
	CreateProposal(context.Context, thesis.User, string, string, string, string, thesis.ActionPayload, string, int64) (thesis.Action, error)
	DecideProposal(context.Context, thesis.User, string, bool) (thesis.Action, error)
	ReadProposal(context.Context, string, thesis.Access, string) (thesis.ActionView, error)
	ExecuteHumanAction(context.Context, thesis.User, string, thesis.ActionPayload) (map[string]any, error)
	ReviewAccessRequest(context.Context, thesis.User, string, string) (map[string]any, error)
	ActionRecords(context.Context, string, thesis.Access, string, thesis.ActionRecordFilter, bool) ([]json.RawMessage, error)
	Dispositions(context.Context, []string) (map[string]thesis.AlertDisposition, error)
}

func registerActions(human, delegated *gin.RouterGroup, a *api) {
	store, available := a.accounts.(actionStore)
	if !available {
		return
	}
	delegated.POST("/proposals", agentRole("coordinator"), func(c *gin.Context) {
		var input struct {
			Operation string          `json:"operationId"`
			Type      string          `json:"actionType"`
			Payload   json.RawMessage `json:"payload"`
		}
		if !accessInput(c, &input) {
			return
		}
		p, err := thesis.DecodeAction(input.Type, input.Payload)
		if err == nil && p.AlertID != "" && !a.matchesAlert(p.AlertID, p.DeviceCode) {
			err = thesis.ErrAccessNotFound
		}
		if err != nil {
			writeAction(c, nil, err)
			return
		}
		id, err := newProposalID()
		if err != nil {
			writeAction(c, nil, err)
			return
		}
		spec := c.MustGet("delegation").(delegationAssertion)
		proposal, err := store.CreateProposal(c.Request.Context(), currentAccount(c), currentAccess(c).AgentScope(), spec.TaskID, id, input.Type, p, input.Operation, spec.LeaseEpoch)
		writeAction(c, proposal, err)
	})
	human.GET("/actions/:id", func(c *gin.Context) {
		result, err := store.ReadProposal(c.Request.Context(), currentAccount(c).Username, currentAccess(c), c.Param("id"))
		writeAction(c, result, err)
	})
	for _, op := range []struct {
		path     string
		approved bool
	}{{"approve", true}, {"reject", false}} {
		human.POST("/actions/:id/"+op.path, func(c *gin.Context) {
			result, err := store.DecideProposal(c.Request.Context(), currentAccount(c), c.Param("id"), op.approved)
			writeAction(c, result, err)
		})
	}
	human.POST("/access-requests/:id/decision", requirePermission(thesis.ManageAccess), func(c *gin.Context) {
		var input struct {
			Decision string `json:"decision"`
		}
		if !accessInput(c, &input) {
			return
		}
		result, err := store.ReviewAccessRequest(c.Request.Context(), currentAccount(c), c.Param("id"), input.Decision)
		writeAction(c, result, err)
	})
	for _, kind := range []struct {
		path string
		name string
	}{{"workorders", "workorders"}, {"notices", "notices"}, {"access-requests", "access_requests"}} {
		human.GET("/"+kind.path, func(c *gin.Context) {
			items, err := store.ActionRecords(c.Request.Context(), currentAccount(c).Username, currentAccess(c), kind.name, thesis.ActionRecordFilter{}, false)
			writeAction(c, items, err)
		})
	}
	human.POST("/workorders", func(c *gin.Context) {
		raw, ok := readRawJSON(c)
		if !ok {
			return
		}
		p, err := thesis.DecodeAction("create_workorder", raw)
		if err == nil && p.AlertID != "" && !a.matchesAlert(p.AlertID, p.DeviceCode) {
			err = thesis.ErrAccessNotFound
		}
		if err != nil {
			writeAction(c, nil, err)
			return
		}
		result, err := store.ExecuteHumanAction(c.Request.Context(), currentAccount(c), "create_workorder", p)
		writeAction(c, result, err)
	})
	human.PATCH("/workorders/:id", func(c *gin.Context) {
		var input struct {
			DeviceCode string `json:"deviceCode"`
			Status     string `json:"status"`
			Note       string `json:"note"`
		}
		if !accessInput(c, &input) {
			return
		}
		p := thesis.ActionPayload{WorkorderID: c.Param("id"), DeviceCode: input.DeviceCode, Status: input.Status, Note: input.Note}
		result, err := store.ExecuteHumanAction(c.Request.Context(), currentAccount(c), "update_workorder", p)
		writeAction(c, result, err)
	})
	human.POST("/alerts/:id/close", a.closeAlert(store))
	human.POST("/notices", func(c *gin.Context) {
		raw, ok := readRawJSON(c)
		if !ok {
			return
		}
		p, err := thesis.DecodeAction("publish_notice", raw)
		if err != nil {
			writeAction(c, nil, err)
			return
		}
		result, err := store.ExecuteHumanAction(c.Request.Context(), currentAccount(c), "publish_notice", p)
		writeAction(c, result, err)
	})
	human.GET("/access-requests/options", func(c *gin.Context) {
		groupRoles, err := a.accounts.RequestableGroups(c.Request.Context())
		if err != nil {
			fail(c, http.StatusServiceUnavailable, "暂时无法读取协查申请选项")
			return
		}
		if groupRoles == nil {
			groupRoles = []thesis.RequestableGroupRole{}
		}
		type publicDevice struct {
			Code string `json:"code"`
			Name string `json:"name"`
			Area string `json:"area"`
		}
		devices := make([]publicDevice, 0, len(a.dataset.Devices))
		for _, d := range a.dataset.Devices {
			devices = append(devices, publicDevice{Code: d.Code, Name: d.Name, Area: d.Area})
		}
		ok(c, gin.H{"groupRoles": groupRoles, "devices": devices})
	})
	human.POST("/access-requests", func(c *gin.Context) {
		raw, ok := readRawJSON(c)
		if !ok {
			return
		}
		p, err := thesis.DecodeAction("request_access", raw)
		if err != nil {
			writeAction(c, nil, err)
			return
		}
		result, err := store.ExecuteHumanAction(c.Request.Context(), currentAccount(c), "request_access", p)
		writeAction(c, result, err)
	})
	delegated.GET("/records/:kind", agentRole("coordinator"), func(c *gin.Context) {
		filter := thesis.ActionRecordFilter{DeviceCode: c.Query("deviceCode")}
		items, err := store.ActionRecords(c.Request.Context(), currentAccount(c).Username, currentAccess(c), c.Param("kind"), filter, true)
		writeAction(c, items, err)
	})
	delegated.GET("/alerts/:id/workorders", agentRole("coordinator"), func(c *gin.Context) {
		filter := thesis.ActionRecordFilter{DeviceCode: c.Query("deviceCode"), AlertID: c.Param("id")}
		access := currentAccess(c)
		if filter.DeviceCode == "" || len(filter.AlertID) > 80 || strings.ContainsRune(filter.AlertID, 0) {
			fail(c, http.StatusBadRequest, "设备编码或告警编号无效")
			return
		}
		if !access.AllowsAgentAlertWorkorders(filter.DeviceCode) {
			writeAction(c, nil, thesis.ErrActionDenied)
			return
		}
		if !a.matchesAlert(filter.AlertID, filter.DeviceCode) {
			fail(c, http.StatusNotFound, "未找到这台设备的告警")
			return
		}
		items, err := store.ActionRecords(c.Request.Context(), currentAccount(c).Username, access, "workorders", filter, true)
		writeAction(c, items, err)
	})
}

func (a *api) closeAlert(store actionStore) gin.HandlerFunc {
	return func(c *gin.Context) {
		id := c.Param("id")
		alerts := a.allAlerts()
		index := slices.IndexFunc(alerts, func(alert thesis.Alert) bool { return alert.ID == id })
		if index < 0 {
			writeAction(c, nil, thesis.ErrAccessNotFound)
			return
		}
		alert := alerts[index]
		access := currentAccess(c)
		if !access.Allows(alert.DeviceCode, thesis.ReadAlarms) || !access.Allows(alert.DeviceCode, thesis.CloseAlarms) {
			writeAction(c, nil, thesis.ErrActionDenied)
			return
		}

		var input struct {
			Note string `json:"note"`
		}
		if !accessInput(c, &input) {
			return
		}
		if strings.TrimSpace(input.Note) == "" {
			fail(c, http.StatusBadRequest, "请填写关闭原因")
			return
		}

		ctx := c.Request.Context()
		states, err := store.Dispositions(ctx, []string{id})
		if err != nil {
			writeAction(c, nil, err)
			return
		}
		if states[id].Status != "resolved" {
			if reason := a.alertClosureBlock(alert); reason != "" {
				fail(c, http.StatusConflict, reason)
				return
			}
		}
		p := thesis.ActionPayload{AlertID: id, DeviceCode: alert.DeviceCode, Note: input.Note}
		result, err := store.ExecuteHumanAction(ctx, currentAccount(c), "close_alert", p)
		writeAction(c, result, err)
	}
}

func (a *api) alertClosureBlock(alert thesis.Alert) string {
	devices, staleAfter := a.dataset.Devices, time.Time{}
	if a.live != nil {
		snapshot := a.live.Snapshot()
		if !snapshot.LastAt.IsZero() {
			devices = snapshot.Devices
		}
		if a.live.Status().Enabled {
			staleAfter = time.Now().Add(-2 * thesis.LiveSampleInterval)
		}
	}
	for _, device := range devices {
		if device.Code != alert.DeviceCode {
			continue
		}
		if device.UpdatedAt.Before(alert.OccurredAt) {
			break
		}
		if device.UpdatedAt.Before(staleAfter) {
			return "设备采样已超时，暂不能确认恢复"
		}
		switch device.Status {
		case "warning", "critical":
			return "设备末次采样仍越限，告警继续待处理"
		case "normal":
			if device.UpdatedAt.After(alert.OccurredAt) {
				return ""
			}
		}
	}
	return "缺少告警发生后的有效采样，暂不能确认恢复"
}

func readRawJSON(c *gin.Context) (json.RawMessage, bool) {
	var raw json.RawMessage
	if !accessInput(c, &raw) {
		return nil, false
	}
	return raw, true
}

func newProposalID() (string, error) {
	var raw [16]byte
	if _, err := rand.Read(raw[:]); err != nil {
		return "", err
	}
	raw[6] = (raw[6] & 0x0f) | 0x40
	raw[8] = (raw[8] & 0x3f) | 0x80
	id := hex.EncodeToString(raw[:])
	return id[:8] + "-" + id[8:12] + "-" + id[12:16] + "-" + id[16:20] + "-" + id[20:], nil
}

func (a *api) matchesAlert(id, code string) bool {
	for _, alert := range a.allAlerts() {
		if alert.ID == id && alert.DeviceCode == code {
			return true
		}
	}
	return false
}

func writeAction(c *gin.Context, result any, err error) {
	switch {
	case err == nil:
		ok(c, result)
	case errors.Is(err, thesis.ErrActionDenied):
		fail(c, http.StatusForbidden, "当前权限不允许此操作")
	case errors.Is(err, thesis.ErrActionConflict):
		fail(c, http.StatusConflict, "业务状态已变化，请刷新后重试")
	default:
		writeAccessResult(c, err)
	}
}

func (a *api) includeDispositions(c *gin.Context, alerts []gin.H) bool {
	ids := make([]string, len(alerts))
	for i, alert := range alerts {
		ids[i] = alert["id"].(string)
	}
	states, ok := a.dispositions(c, ids)
	if !ok {
		return false
	}
	for _, alert := range alerts {
		state := states[alert["id"].(string)]
		alert["dispositionStatus"] = "unacknowledged"
		if state.Status != "" {
			alert["dispositionStatus"], alert["workorderId"] = state.Status, state.WorkorderID
		}
	}
	return true
}

func (a *api) dispositions(c *gin.Context, ids []string) (map[string]thesis.AlertDisposition, bool) {
	if store, ok := a.accounts.(actionStore); ok {
		states, err := store.Dispositions(c.Request.Context(), ids)
		if err != nil {
			writeAction(c, nil, err)
			return nil, false
		}
		return states, true
	}
	return nil, true
}

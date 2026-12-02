package thesis

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"

	"github.com/gin-gonic/gin"

	"ruitong-new-service/service/thesis"
)

type actionStore interface {
	CreateProposal(context.Context, thesis.User, string, string, string, string, thesis.ActionPayload) (thesis.Action, error)
	DecideProposal(context.Context, thesis.User, string, bool) (thesis.Action, error)
	ReadProposal(context.Context, string, thesis.Access, string) (thesis.ActionView, error)
	ReviewAccessRequest(context.Context, thesis.User, string, string) (map[string]any, error)
	ActionRecords(context.Context, string, thesis.Access, string, bool) ([]json.RawMessage, error)
	Dispositions(context.Context, []string) (map[string]thesis.AlertDisposition, error)
}

func registerActions(human, delegated *gin.RouterGroup, a *api) {
	store, available := a.accounts.(actionStore)
	if !available {
		return
	}
	delegated.POST("/proposals", agentRole("coordinator"), func(c *gin.Context) {
		var input struct {
			Type    string          `json:"actionType"`
			Payload json.RawMessage `json:"payload"`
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
		proposal, err := store.CreateProposal(c.Request.Context(), currentAccount(c), currentAccess(c).AgentScope(), spec.TaskID, id, input.Type, p)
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
			items, err := store.ActionRecords(c.Request.Context(), currentAccount(c).Username, currentAccess(c), kind.name, false)
			writeAction(c, items, err)
		})
	}
	delegated.GET("/records/:kind", agentRole("coordinator"), func(c *gin.Context) {
		items, err := store.ActionRecords(c.Request.Context(), currentAccount(c).Username, currentAccess(c), c.Param("kind"), true)
		writeAction(c, items, err)
	})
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
	for _, alert := range a.dataset.Alerts {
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

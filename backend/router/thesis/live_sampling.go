package thesis

import (
	"net/http"
	"strings"
	"time"

	"ruitong-new-service/service/thesis"

	"github.com/gin-gonic/gin"
)

func (a *api) liveSamplingStatus(c *gin.Context) {
	ok(c, a.live.Status())
}

func (a *api) controlLiveSampling(c *gin.Context) {
	var input struct {
		Enabled *bool "json:\"enabled\""
	}
	if !accessInput(c, &input) {
		return
	}
	if input.Enabled == nil {
		fail(c, http.StatusBadRequest, "请选择开始或暂停采样")
		return
	}
	status, err := a.live.SetEnabled(c.Request.Context(), *input.Enabled)
	if err != nil {
		fail(c, http.StatusServiceUnavailable, status.Error)
		return
	}
	ok(c, status)
}

func (a *api) availableSampling() (time.Time, time.Time, int) {
	if a.live != nil {
		snapshot := a.live.Snapshot()
		if !snapshot.LastAt.IsZero() {
			return snapshot.FirstAt, snapshot.LastAt, int(thesis.LiveSampleInterval.Minutes())
		}
	}
	return a.dataset.Start, a.dataset.End, int(thesis.SampleInterval.Minutes())
}

func (a *api) allAlerts() []thesis.Alert {
	if a.live == nil {
		return a.dataset.Alerts
	}
	return append(a.live.Snapshot().Alerts, a.dataset.Alerts...)
}

func (a *api) isProtectedAlert(alert thesis.Alert) bool {
	return strings.HasPrefix(alert.ID, "SIM-") || (a.vault != nil && a.isVaultTime(alert.DeviceCode, alert.OccurredAt))
}

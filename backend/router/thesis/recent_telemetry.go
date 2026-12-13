package thesis

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"time"

	"github.com/gin-gonic/gin"

	"ruitong-new-service/service/thesis"
)

const recentTelemetryWindow = 24 * time.Hour

// auditedRecent distinguishes a cache lookup failure from an audit failure on a hit.
// A hit must pass the same revision check as a ciphertext read before handing back the points.
func (a *api) auditedRecent(ctx context.Context, identity thesis.VaultIdentity,
	record func(thesis.VaultRef, thesis.VaultTiming, error) error,
	code string, from, to time.Time) ([]thesis.Point, bool, error) {
	started := time.Now()
	points, hit, err := a.telemetryCache.Recent(ctx, identity, code, from, to)
	if !hit {
		return nil, false, err
	}
	ref := thesis.VaultRef{
		ID:     fmt.Sprintf("cache:%s:%d:%d", code, from.UnixMilli(), to.UnixMilli()),
		Kind:   "telemetry_recent_cache",
		Policy: "(actor:human OR actor:data) AND " + thesis.TelemetryAttribute(code),
	}
	if err := record(ref, thesis.VaultTiming{Storage: float64(time.Since(started)) / float64(time.Millisecond)}, nil); err != nil {
		return nil, true, err
	}
	return points, true, nil
}

func (a *api) restoreBoardReadings(c *gin.Context, access thesis.Access, devices []thesis.Device) (bool, error) {
	if a.live == nil {
		return false, nil
	}
	first, _ := a.live.Bounds()
	if first.IsZero() {
		return false, nil
	}
	var missing []int
	for i, device := range devices {
		if len(device.Latest) == 0 && !device.UpdatedAt.Before(first) && access.AllowsTelemetry(device.Code, false) {
			missing = append(missing, i)
		}
	}
	if len(missing) == 0 {
		return false, nil
	}
	identity, record, err := a.vaultRequest(c)
	if err != nil {
		return false, err
	}

	ctx := c.Request.Context()
	unavailable := false
	for _, i := range missing {
		device := &devices[i]
		at := device.UpdatedAt
		points, hit, cacheErr := a.auditedRecent(ctx, identity, record, device.Code, at, at)
		if hit && cacheErr != nil {
			return false, cacheErr
		}
		if !hit {
			points, err = a.live.LatestReading(ctx, device.Code, at, identity, record)
			if errors.Is(err, thesis.ErrVaultRevision) {
				return false, err
			}
			if err != nil {
				unavailable = true
				continue
			}
		}
		if len(points) != 1 || !points[0].Time.Equal(at) || len(points[0].Values) == 0 {
			unavailable = true
			continue
		}
		if !hit {
			a.telemetryCache.StoreRecent(ctx, identity, device.Code, at, at, points)
		}
		device.Latest = points[0].Values
	}
	return unavailable, nil
}

func (a *api) recentTelemetry(c *gin.Context) {
	code := c.Param("code")
	if _, exists := a.dataset.History[code]; !exists {
		fail(c, http.StatusNotFound, "未找到设备")
		return
	}
	var capability, legacy string
	switch c.Query("surface") {
	case "ledger":
		capability, legacy = thesis.ViewAssets, thesis.ReadAssets
	case "replay":
		capability, legacy = thesis.ViewReplay, thesis.ReadTelemetry
	default:
		fail(c, http.StatusBadRequest, "未知的近期采样视图")
		return
	}
	access := currentAccess(c)
	if !access.AllowsTelemetry(code, false) || !access.AllowsCapability(code, capability, legacy) {
		fail(c, http.StatusForbidden, "当前账号无权读取该设备的采样")
		return
	}
	if a.live == nil {
		a.recentReplayFixture(c, code)
		return
	}
	first, last := a.live.Bounds()
	if last.IsZero() {
		a.recentReplayFixture(c, code)
		return
	}
	from := last.Add(-recentTelemetryWindow)
	if first.After(from) {
		from = first
	}
	identity, record, err := a.vaultRequest(c)
	if err != nil {
		vaultError(c, err)
		return
	}
	ctx := c.Request.Context()
	points, hit, cacheErr := a.auditedRecent(ctx, identity, record, code, from, last)
	if hit {
		if cacheErr != nil {
			vaultError(c, cacheErr)
			return
		}
		c.Header("X-Thesis-Telemetry-Source", "cache")
		ok(c, points)
		return
	}
	source := "history"
	if cacheErr != nil && capability == thesis.ViewAssets {
		source = "latest"
		points, err = a.live.LatestReading(ctx, code, last, identity, record)
	} else {
		points, err = a.live.History(ctx, code, from, last, identity, record)
		if err == nil && cacheErr == nil {
			a.telemetryCache.StoreRecent(ctx, identity, code, from, last, points)
		}
	}
	if err != nil {
		vaultError(c, err)
		return
	}
	c.Header("X-Thesis-Telemetry-Source", source)
	ok(c, points)
}

func (a *api) recentReplayFixture(c *gin.Context, code string) {
	end := a.dataset.End
	points, err := a.historyPoints(c, code, end.Add(-recentTelemetryWindow), end)
	if err != nil {
		vaultError(c, err)
		return
	}
	ok(c, points)
}

package thesis

import (
	"context"
	"net/http"
	"slices"

	"ruitong-new-service/service/thesis"

	"github.com/gin-gonic/gin"
)

func (a *api) previewAccess(c *gin.Context) {
	store, available := a.accounts.(interface {
		Settings(context.Context) (thesis.AccessSettings, error)
	})
	if !available {
		fail(c, http.StatusServiceUnavailable, "授权预览暂不可用")
		return
	}
	var input struct {
		Username string             `json:"username"`
		Grants   []thesis.RoleGrant "json:\"grants\""
	}
	if !accessInput(c, &input) {
		return
	}
	settings, err := store.Settings(c.Request.Context())
	if err != nil {
		writeAccessResult(c, err)
		return
	}
	access, err := thesis.PreviewAccess(settings, input.Grants)
	if err != nil {
		writeAccessResult(c, err)
		return
	}
	catalog, okCatalog := a.vault.(manualCatalog)
	if !okCatalog {
		vaultError(c, thesis.ErrVaultStorage)
		return
	}
	entries, err := catalog.ManualCatalog(a.dataset)
	if err != nil {
		vaultError(c, err)
		return
	}
	hasLive := a.live != nil && !a.live.Snapshot().LastAt.IsZero()
	var before *accessDraftView
	for _, user := range settings.Users {
		if user.Username == input.Username && user.Enabled {
			committed, err := thesis.PreviewAccess(settings, user.Grants)
			if err != nil {
				writeAccessResult(c, err)
				return
			}
			view := a.accessDraftView(committed, hasLive, entries)
			before = &view
			break
		}
	}
	ok(c, gin.H{"revision": access.Revision, "permissions": access.Permissions,
		"actors": a.accessDraftView(access, hasLive, entries).Actors, "before": before})
}

type unavailableChapter struct {
	Title   string   "json:\"title\""
	Missing []string "json:\"missing\""
}

type accessDraftActor struct {
	Attributes []string             "json:\"attributes\""
	Resources  []string             "json:\"resources\""
	Locked     []unavailableChapter "json:\"locked\""
}

type accessDraftView struct {
	Permissions []string                    "json:\"permissions\""
	Actors      map[string]accessDraftActor "json:\"actors\""
}

func (a *api) accessDraftView(access thesis.Access, hasLive bool, entries []thesis.ManualEntry) accessDraftView {
	view := accessDraftView{Permissions: access.Permissions, Actors: make(map[string]accessDraftActor)}
	names := make(map[string]string, len(a.dataset.Devices))
	for _, device := range a.dataset.Devices {
		names[device.Code] = device.Name
	}
	for _, actor := range []string{"human", "data", "maintenance"} {
		claims := []string{"actor:" + actor}
		for _, purpose := range []string{"telemetry", "l1", "l2", "l3"} {
			for _, claim := range access.PurposeAttributes(actor, purpose) {
				if claim != "actor:"+actor {
					claims = append(claims, claim)
				}
			}
		}
		item := accessDraftActor{Attributes: claims, Resources: []string{}, Locked: []unavailableChapter{}}
		for _, device := range a.dataset.Devices {
			if !slices.Contains(claims, thesis.TelemetryAttribute(device.Code)) {
				continue
			}
			if device.Code == thesis.ReheatFurnace1Code {
				item.Resources = append(item.Resources, device.Name+" · 2026-11-08 采样")
			}
			if hasLive {
				item.Resources = append(item.Resources, device.Name+" · 在线采样")
			}
		}
		if actor != "data" {
			for _, chapter := range entries {
				if len(chapter.Devices) == 0 && !slices.Contains(claims, "cap:knowledge.l1.general") {
					continue
				}
				missing := chapter.MissingDevices(access)
				if len(missing) == 0 {
					item.Resources = append(item.Resources, chapter.DisplayLabel())
					continue
				}
				if len(missing) == len(chapter.Devices) {
					continue
				}
				lock := unavailableChapter{Title: chapter.DisplayLabel()}
				for _, code := range missing {
					lock.Missing = append(lock.Missing, names[code])
				}
				item.Locked = append(item.Locked, lock)
			}
		}
		view.Actors[actor] = item
	}
	return view
}

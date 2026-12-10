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
	hasLive := a.live != nil && !a.live.Snapshot().LastAt.IsZero()
	var before *accessDraftView
	for _, user := range settings.Users {
		if user.Username == input.Username && user.Enabled {
			committed, err := thesis.PreviewAccess(settings, user.Grants)
			if err != nil {
				writeAccessResult(c, err)
				return
			}
			view := a.accessDraftView(committed, hasLive)
			before = &view
			break
		}
	}
	ok(c, gin.H{"revision": access.Revision, "permissions": access.Permissions,
		"actors": a.accessDraftView(access, hasLive).Actors, "before": before})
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

func (a *api) accessDraftView(access thesis.Access, hasLive bool) accessDraftView {
	view := accessDraftView{Permissions: access.Permissions, Actors: make(map[string]accessDraftActor)}
	names := make(map[string]string, len(a.dataset.Devices))
	for _, device := range a.dataset.Devices {
		names[device.Code] = device.Name
	}
	for _, actor := range []string{"human", "data", "maintenance"} {
		claims := access.VaultAttributes(actor)
		if a.live != nil {
			claims = access.LiveVaultAttributes(actor)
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
				item.Resources = append(item.Resources, device.Name+" · 模拟采样")
			}
		}
		if actor != "data" {
			for _, chapter := range thesis.VaultChapters {
				attributes := access.KnowledgeAttributes(actor, chapter)
				if len(attributes) == len(chapter.Devices)+1 {
					item.Resources = append(item.Resources, chapter.Title)
					continue
				}
				if len(attributes) < 2 {
					continue
				}
				lock := unavailableChapter{Title: chapter.Title}
				for _, code := range chapter.Devices {
					needed := thesis.VaultChapter{Devices: []string{code}, Numeric: chapter.Numeric}
					if len(access.KnowledgeAttributes(actor, needed)) == 1 {
						lock.Missing = append(lock.Missing, names[code])
					}
				}
				item.Locked = append(item.Locked, lock)
			}
		}
		view.Actors[actor] = item
	}
	return view
}

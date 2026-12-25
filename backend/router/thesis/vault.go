package thesis

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"ruitong-new-service/service/thesis"
)

type vaultReader interface {
	Read(context.Context, thesis.VaultRef, thesis.VaultIdentity) ([]byte, thesis.VaultTiming, error)
}

type vaultAuditor interface {
	RecordVaultAudit(context.Context, thesis.VaultAudit) error
}

var errAudit = errors.New("DENY_AUDIT_UNAVAILABLE")

func setVaultTiming(c *gin.Context, timing thesis.VaultTiming) {
	if previous, exists := c.Get("vaultTiming"); exists {
		timing.Add(previous.(thesis.VaultTiming))
	}
	c.Set("vaultTiming", timing)
	raw, err := json.Marshal(timing)
	if err == nil {
		c.Header("X-Thesis-Vault-Timing", string(raw))
	}
}

func (a *api) readVault(c *gin.Context, ref thesis.VaultRef) ([]byte, error) {
	purpose := "telemetry"
	if strings.HasPrefix(ref.Kind, "knowledge_") {
		purpose = strings.TrimPrefix(ref.Kind, "knowledge_")
	}
	identity, audit, err := a.vaultRequestFor(c, purpose)
	if err != nil {
		return nil, err
	}
	plain, timing, err := a.vault.Read(c.Request.Context(), ref, identity)
	if auditErr := audit(ref, timing, err); auditErr != nil {
		clear(plain)
		return nil, auditErr
	}
	return plain, err
}

func (a *api) vaultRequest(c *gin.Context) (thesis.VaultIdentity, func(thesis.VaultRef, thesis.VaultTiming, error) error, error) {
	return a.vaultRequestFor(c, "telemetry")
}

func (a *api) vaultRequestFor(c *gin.Context, purpose string) (thesis.VaultIdentity, func(thesis.VaultRef, thesis.VaultTiming, error) error, error) {
	actor, task := "human", ""
	if value, exists := c.Get("delegation"); exists {
		spec := value.(delegationAssertion)
		actor, task = spec.Role, spec.TaskID
	}
	auditor, configured := a.accounts.(vaultAuditor)
	if !configured {
		return thesis.VaultIdentity{}, nil, errAudit
	}
	id, ok := c.Get("vaultRequestID")
	if !ok {
		value, err := newProposalID()
		if err != nil {
			return thesis.VaultIdentity{}, nil, errAudit
		}
		c.Set("vaultRequestID", value)
		id = value
	}
	account := currentAccount(c)
	access := currentAccess(c)
	identity := thesis.VaultIdentity{Username: account.Username, Actor: actor, Revision: access.Revision}
	if a.evaluation == "" {
		identity.Purpose = purpose
		identity.Attributes = access.PurposeAttributes(actor, purpose)
		if len(identity.Attributes) < 2 {
			return thesis.VaultIdentity{}, nil, thesis.ErrVaultPolicy
		}
	} else {
		identity.Attributes = access.VaultAttributes(actor)
	}
	if a.evaluation != "" &&
		(actor == "human" || !slices.Contains(access.Permissions, thesis.ManageAccess)) {
		return thesis.VaultIdentity{}, nil, thesis.ErrVaultPolicy
	}
	if a.evaluation != "" && access.AllowsTelemetry(thesis.InducedDraftFanCode, actor == "data") && actor == "data" {
		identity.Attributes = append(identity.Attributes, thesis.TelemetryAttribute(thesis.InducedDraftFanCode))
	}
	start := time.Now()
	return identity, func(ref thesis.VaultRef, timing thesis.VaultTiming, result error) error {
		setVaultTiming(c, timing)
		decision := "ALLOW"
		if result != nil {
			decision = result.Error()
		}
		ctx, cancel := context.WithTimeout(context.WithoutCancel(c.Request.Context()), 2*time.Second)
		defer cancel()
		err := auditor.RecordVaultAudit(ctx, thesis.VaultAudit{
			RequestID: id.(string), TaskID: task, Username: account.Username, Actor: actor, Revision: identity.Revision,
			Ref: ref, Decision: decision, HandlerMS: float64(time.Since(start)) / float64(time.Millisecond),
			Timing: timing, Scheme: a.evaluation, Sandbox: a.evaluation != "",
		})
		start = time.Now()
		if err != nil && !errors.Is(err, thesis.ErrVaultRevision) {
			return errAudit
		}
		return err
	}, nil
}

func vaultError(c *gin.Context, err error) {
	status := http.StatusServiceUnavailable
	switch {
	case errors.Is(err, thesis.ErrVaultPolicy), errors.Is(err, thesis.ErrVaultRevision):
		status = http.StatusForbidden
	case errors.Is(err, thesis.ErrVaultAuth):
		status = http.StatusBadGateway
	}
	fail(c, status, err.Error())
}

func (a *api) historyPoints(c *gin.Context, code string, from, to time.Time) ([]thesis.Point, error) {
	points := make([]thesis.Point, 0)
	if a.vault != nil && a.isVaultWindow(code, from, to) {
		plain, err := a.readVault(c, thesis.TelemetryRefFor(code))
		if err != nil {
			return nil, err
		}
		defer clear(plain)
		var day []thesis.Point
		if err := json.Unmarshal(plain, &day); err != nil || len(day) != 288 {
			return nil, thesis.ErrVaultAuth
		}
		for i, point := range day {
			if !point.Time.Equal(thesis.VaultStart.Add(time.Duration(i) * thesis.SampleInterval)) {
				return nil, thesis.ErrVaultAuth
			}
			if !point.Time.Before(from) && !point.Time.After(to) {
				points = append(points, point)
			}
		}
	}
	for _, point := range a.dataset.History[code] {
		if !point.Time.Before(from) && !point.Time.After(to) {
			points = append(points, point)
		}
	}
	if a.live != nil {
		snapshot := a.live.Snapshot()
		if !snapshot.FirstAt.IsZero() && !to.Before(snapshot.FirstAt) && !from.After(snapshot.LastAt) {
			identity, audit, err := a.vaultRequest(c)
			if err != nil {
				return nil, err
			}
			live, err := a.live.History(c.Request.Context(), code, from, to, identity, audit)
			if err != nil {
				return nil, err
			}
			points = append(points, live...)
		}
	}
	slices.SortFunc(points, func(x, y thesis.Point) int { return x.Time.Compare(y.Time) })
	return points, nil
}

func (a *api) knowledgeSearch(c *gin.Context, actor string) {
	codes := strings.Split(c.Query("devices"), ",")
	focus := c.Query("focus")
	if len(codes) > len(a.dataset.Devices) || slices.ContainsFunc(codes, func(code string) bool {
		_, found := a.dataset.History[code]
		return !found
	}) || !slices.Contains([]string{"联锁核查", "异常机理", "现场SOP", "应急处置"}, focus) {
		fail(c, http.StatusBadRequest, "规程查询设备或主题无效")
		return
	}
	if a.evaluation == "" {
		scope := c.Query("scope")
		if scope != "" && (actor != "maintenance" || (scope != "equipment" && scope != "individual" && scope != "general")) {
			fail(c, http.StatusBadRequest, "规程章节范围无效")
			return
		}
		a.searchPublishedManuals(c, codes, scope)
		return
	}
	chunks := make([]thesis.ManualChunk, 0, 4)
	locked, lockedTelemetry := 0, 0
	if a.vault != nil {
		access := currentAccess(c)
		for _, chapter := range thesis.SearchVaultChapters(codes, focus) {
			data, err := a.readVault(c, chapter.Ref())
			if errors.Is(err, thesis.ErrVaultPolicy) {
				if chapter.Numeric && slices.ContainsFunc(chapter.Devices, func(code string) bool {
					return !access.Allows(code, thesis.ReadTelemetry)
				}) {
					lockedTelemetry++
				} else {
					locked++
				}
				continue
			}
			if err != nil {
				vaultError(c, err)
				return
			}
			chunks = append(chunks, thesis.ManualChunk{ManualScope: thesis.ManualScope{ID: chapter.ID, Level: 2, Devices: chapter.Devices, Telemetry: chapter.Numeric}, Title: chapter.Title, Source: thesis.VaultHandbookSource, Content: string(data), Aliases: []string{}})
			clear(data)
			if len(chunks) == 4 {
				break
			}
		}
	}
	result := gin.H{"chunks": chunks, "lockedHighClearanceCount": locked, "lockedTelemetryCount": lockedTelemetry}
	if locked > 0 {
		result["requiredClearance"] = "L2"
	}
	ok(c, result)
}

// Return the legacy alert metadata without sourcing a protected sample from memory.
type publicAlert struct {
	thesis.Alert
	Value *float64 `json:"value,omitempty"`
}

func (a *api) publicAlert(alert thesis.Alert) publicAlert {
	if a.isProtectedAlert(alert) {
		return publicAlert{Alert: alert}
	}
	return publicAlert{Alert: alert, Value: &alert.Value}
}

func (a *api) publicAlerts(alerts []thesis.Alert) []publicAlert {
	views := make([]publicAlert, 0, len(alerts))
	for _, alert := range alerts {
		views = append(views, a.publicAlert(alert))
	}
	return views
}

func (a *api) isVaultTime(code string, stamp time.Time) bool {
	return thesis.IsVaultTime(code, stamp) || (a.evaluation != "" && code == thesis.InducedDraftFanCode &&
		!stamp.Before(thesis.VaultStart) && stamp.Before(thesis.VaultEnd))
}

func (a *api) isVaultWindow(code string, from, to time.Time) bool {
	return thesis.IsVaultWindow(code, from, to) || (a.evaluation != "" && code == thesis.InducedDraftFanCode &&
		from.Before(thesis.VaultEnd) && !to.Before(thesis.VaultStart))
}

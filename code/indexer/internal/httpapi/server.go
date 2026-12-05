// Package httpapi exposes the indexed data over REST (Gin).
package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/ewfx/codeiton26-uc03-t11/code/indexer/internal/domain"
	"github.com/ewfx/codeiton26-uc03-t11/code/indexer/internal/indexer"
	"github.com/ewfx/codeiton26-uc03-t11/code/indexer/internal/reports"
	"github.com/ewfx/codeiton26-uc03-t11/code/indexer/internal/store"
)

// Store is the read-side of the store used by the API.
type Store interface {
	Ping(ctx context.Context) error
	ListLCs(ctx context.Context, f domain.LCFilter) ([]domain.LC, int, error)
	GetLC(ctx context.Context, lcID string) (domain.LC, error)
	History(ctx context.Context, lcID string) ([]domain.Transition, error)
	AuditEvents(ctx context.Context, lcID string) ([]domain.AuditEvent, error)
	Documents(ctx context.Context, lcID string, version int64) ([]domain.Document, error)
	DocumentsByHash(ctx context.Context, sha string) ([]domain.Document, error)
	Verifications(ctx context.Context, lcID string) ([]domain.Verification, error)
	LatestVerification(ctx context.Context, lcID string, version int64) (domain.Verification, error)
	Disputes(ctx context.Context, lcID string) ([]domain.Dispute, error)
	Amendments(ctx context.Context, lcID string) ([]domain.Amendment, error)
	GetStats(ctx context.Context) (store.Stats, error)
	CachedReport(ctx context.Context, reportHash string) ([]byte, error)
	CacheReport(ctx context.Context, reportHash, uri string, body []byte) error
}

// ReportFetcher retrieves and hash-verifies off-chain reports.
type ReportFetcher interface {
	Fetch(ctx context.Context, uri, expectedHex string) ([]byte, error)
}

// Deps wires the API.
type Deps struct {
	Store       Store
	Reports     ReportFetcher
	Status      func() indexer.Status
	Deployment  func() any // public deployment manifest for clients (addresses only)
	CORSOrigins []string
}

var (
	lcIDPattern  = regexp.MustCompile(`^[A-Za-z0-9._:-]{1,64}$`)
	addrPattern  = regexp.MustCompile(`^0x[0-9a-fA-F]{40}$`)
	sha256Format = regexp.MustCompile(`^(0x)?[0-9a-fA-F]{64}$`)
)

// NewRouter builds the Gin engine.
func NewRouter(d Deps) *gin.Engine {
	r := gin.New()
	r.Use(gin.Recovery(), cors(d.CORSOrigins))

	r.GET("/health", func(c *gin.Context) {
		ctx, cancel := context.WithTimeout(c.Request.Context(), 2*time.Second)
		defer cancel()
		if err := d.Store.Ping(ctx); err != nil {
			c.JSON(http.StatusServiceUnavailable, gin.H{"status": "error", "error": "database unavailable"})
			return
		}
		c.JSON(http.StatusOK, gin.H{"status": "ok", "indexer": d.Status()})
	})

	api := r.Group("/api")
	api.GET("/config", func(c *gin.Context) { c.JSON(http.StatusOK, d.Deployment()) })
	api.GET("/indexer/status", func(c *gin.Context) { c.JSON(http.StatusOK, d.Status()) })
	api.GET("/stats", func(c *gin.Context) {
		st, err := d.Store.GetStats(c.Request.Context())
		if respondErr(c, err) {
			return
		}
		c.JSON(http.StatusOK, st)
	})

	api.GET("/lcs", func(c *gin.Context) {
		f := domain.LCFilter{State: strings.ToUpper(c.Query("state")), Address: c.Query("address")}
		if f.State != "" && !contains(domain.LCStates, f.State) {
			badRequest(c, "unknown state")
			return
		}
		if f.Address != "" && !addrPattern.MatchString(f.Address) {
			badRequest(c, "address must be a 0x-prefixed 20-byte hex address")
			return
		}
		var ok bool
		if f.Limit, ok = intParam(c, "limit", 50, 1, 200); !ok {
			return
		}
		if f.Offset, ok = intParam(c, "offset", 0, 0, 1_000_000); !ok {
			return
		}
		items, total, err := d.Store.ListLCs(c.Request.Context(), f)
		if respondErr(c, err) {
			return
		}
		c.JSON(http.StatusOK, gin.H{"items": items, "total": total, "limit": f.Limit, "offset": f.Offset})
	})

	lc := api.Group("/lcs/:id", validateLCID)
	lc.GET("", func(c *gin.Context) {
		item, err := d.Store.GetLC(c.Request.Context(), c.Param("id"))
		if respondErr(c, err) {
			return
		}
		c.JSON(http.StatusOK, item)
	})
	lc.GET("/history", list(d, func(ctx context.Context, id string) (any, error) { return d.Store.History(ctx, id) }))
	lc.GET("/audit", list(d, func(ctx context.Context, id string) (any, error) { return d.Store.AuditEvents(ctx, id) }))
	lc.GET("/verifications", list(d, func(ctx context.Context, id string) (any, error) { return d.Store.Verifications(ctx, id) }))
	lc.GET("/disputes", list(d, func(ctx context.Context, id string) (any, error) { return d.Store.Disputes(ctx, id) }))
	lc.GET("/amendments", list(d, func(ctx context.Context, id string) (any, error) { return d.Store.Amendments(ctx, id) }))
	lc.GET("/documents", func(c *gin.Context) {
		version, ok := intParam(c, "version", 0, 0, 1_000_000)
		if !ok {
			return
		}
		docs, err := d.Store.Documents(c.Request.Context(), c.Param("id"), int64(version))
		if respondErr(c, err) {
			return
		}
		c.JSON(http.StatusOK, gin.H{"items": docs})
	})
	lc.GET("/verifications/:version/report", func(c *gin.Context) {
		version, err := strconv.ParseInt(c.Param("version"), 10, 64)
		if err != nil || version < 1 {
			badRequest(c, "version must be a positive integer")
			return
		}
		ctx := c.Request.Context()
		v, err := d.Store.LatestVerification(ctx, c.Param("id"), version)
		if respondErr(c, err) {
			return
		}
		body, err := d.Store.CachedReport(ctx, v.ReportHash)
		cached := err == nil
		if !cached {
			body, err = d.Reports.Fetch(ctx, v.ReportURI, v.ReportHash)
			switch {
			case errors.Is(err, reports.ErrHashMismatch):
				c.JSON(http.StatusConflict, gin.H{"error": err.Error(), "integrity": "HASH_MISMATCH",
					"report_uri": v.ReportURI, "report_hash": v.ReportHash})
				return
			case err != nil:
				c.JSON(http.StatusBadGateway, gin.H{"error": "report unavailable: " + err.Error(), "report_uri": v.ReportURI})
				return
			}
			_ = d.Store.CacheReport(ctx, v.ReportHash, v.ReportURI, body) // cache is best-effort
		}
		var report any
		if err := json.Unmarshal(body, &report); err != nil {
			c.JSON(http.StatusBadGateway, gin.H{"error": "report is not valid JSON"})
			return
		}
		c.JSON(http.StatusOK, gin.H{"integrity": "VERIFIED", "verification": v, "report": report, "cached": cached})
	})

	api.GET("/documents/by-hash/:sha256", func(c *gin.Context) {
		h := c.Param("sha256")
		if !sha256Format.MatchString(h) {
			badRequest(c, "sha256 must be 64 hex characters")
			return
		}
		docs, err := d.Store.DocumentsByHash(c.Request.Context(), h)
		if respondErr(c, err) {
			return
		}
		lcs := map[string]bool{}
		for _, doc := range docs {
			lcs[doc.LCID] = true
		}
		c.JSON(http.StatusOK, gin.H{"items": docs, "distinct_lcs": len(lcs), "reused_across_lcs": len(lcs) > 1})
	})
	return r
}

func list(d Deps, fn func(ctx context.Context, id string) (any, error)) gin.HandlerFunc {
	return func(c *gin.Context) {
		ctx := c.Request.Context()
		if _, err := d.Store.GetLC(ctx, c.Param("id")); respondErr(c, err) {
			return
		}
		items, err := fn(ctx, c.Param("id"))
		if respondErr(c, err) {
			return
		}
		c.JSON(http.StatusOK, gin.H{"items": items})
	}
}

func validateLCID(c *gin.Context) {
	if !lcIDPattern.MatchString(c.Param("id")) {
		badRequest(c, "invalid LC id")
		c.Abort()
		return
	}
	c.Next()
}

func intParam(c *gin.Context, name string, def, lo, hi int) (int, bool) {
	raw := c.Query(name)
	if raw == "" {
		return def, true
	}
	n, err := strconv.Atoi(raw)
	if err != nil || n < lo || n > hi {
		badRequest(c, name+" must be an integer between "+strconv.Itoa(lo)+" and "+strconv.Itoa(hi))
		return 0, false
	}
	return n, true
}

func respondErr(c *gin.Context, err error) bool {
	switch {
	case err == nil:
		return false
	case errors.Is(err, store.ErrNotFound):
		c.JSON(http.StatusNotFound, gin.H{"error": "not found"})
	default:
		_ = c.Error(err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "internal error"})
	}
	return true
}

func badRequest(c *gin.Context, msg string) { c.JSON(http.StatusBadRequest, gin.H{"error": msg}) }

func contains(list []string, v string) bool {
	for _, x := range list {
		if x == v {
			return true
		}
	}
	return false
}

// cors allows read-only cross-origin access from configured origins.
func cors(origins []string) gin.HandlerFunc {
	allowAll := contains(origins, "*")
	return func(c *gin.Context) {
		origin := c.GetHeader("Origin")
		if origin != "" && (allowAll || contains(origins, origin)) {
			if allowAll {
				c.Header("Access-Control-Allow-Origin", "*")
			} else {
				c.Header("Access-Control-Allow-Origin", origin)
				c.Header("Vary", "Origin")
			}
			c.Header("Access-Control-Allow-Methods", "GET, OPTIONS")
			c.Header("Access-Control-Allow-Headers", "Content-Type")
		}
		if c.Request.Method == http.MethodOptions {
			c.AbortWithStatus(http.StatusNoContent)
			return
		}
		c.Next()
	}
}

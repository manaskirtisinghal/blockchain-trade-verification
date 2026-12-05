package httpapi

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"

	"github.com/gin-gonic/gin"

	"github.com/ewfx/codeiton26-uc03-t11/code/indexer/internal/domain"
	"github.com/ewfx/codeiton26-uc03-t11/code/indexer/internal/indexer"
	"github.com/ewfx/codeiton26-uc03-t11/code/indexer/internal/reports"
	"github.com/ewfx/codeiton26-uc03-t11/code/indexer/internal/store"
)

type fakeFetcher struct {
	body  []byte
	calls int
}

func (f *fakeFetcher) Fetch(_ context.Context, _ string, expected string) ([]byte, error) {
	f.calls++
	if !reports.HashMatches(f.body, expected) {
		return nil, reports.ErrHashMismatch
	}
	return f.body, nil
}

func seed(t *testing.T, reportBody []byte) (*gin.Engine, *fakeFetcher) {
	t.Helper()
	st, err := store.Open(filepath.Join(t.TempDir(), "api.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	sum := sha256.Sum256(reportBody)
	n := uint(0)
	ev := func(name string, p map[string]any) domain.Event {
		n++
		return domain.Event{EventKey: domain.EventKey{ChainID: 31337, ContractAddress: "0xc", TxHash: "0xt", LogIndex: n},
			BlockNumber: uint64(n), BlockHash: "0xb", LCID: "TC2600001", Name: name, Timestamp: int64(n), Payload: p}
	}
	_, err = st.Ingest(context.Background(), []domain.Event{
		ev("LCCreated", map[string]any{"importer": "0x70997970C51812dc3A010C7d01b50e0d17dc79C8", "exporter": "0xexp",
			"issuingBank": "0xiss", "currency": "USD", "amountUnits": "100000000000", "maximumClaimUnits": "105000000000"}),
		ev("LCLifecycleTransition", map[string]any{"action": "create", "fromState": 0, "toState": 0, "actor": "0xa",
			"actorRole": 1, "timestamp": 1, "rationale": "Create"}),
		ev("DocumentsSubmitted", map[string]any{"exporter": "0xexp", "submissionVersion": 1, "submittedAt": 2,
			"_documents": []any{map[string]any{"documentId": "INV", "docType": 0, "storageUri": "ipfs://bafyabc",
				"mimeType": "application/pdf", "sha256Hash": "0x" + hex.EncodeToString(sum[:])}}}),
		ev("VerificationRecorded", map[string]any{"submissionVersion": 1, "outcome": 1, "invoiceClaimUnits": "1",
			"discrepancyCodes": []any{}, "reportHash": "0x" + hex.EncodeToString(sum[:]), "reportUri": "ipfs://bafyrep"}),
	})
	if err != nil {
		t.Fatal(err)
	}
	f := &fakeFetcher{body: reportBody}
	gin.SetMode(gin.TestMode)
	r := NewRouter(Deps{Store: st, Reports: f, Status: func() indexer.Status { return indexer.Status{ChainID: 31337} },
		Deployment: func() any { return map[string]any{"chainId": 31337} }, CORSOrigins: []string{"*"}})
	return r, f
}

func get(t *testing.T, r *gin.Engine, path string) (int, map[string]any) {
	t.Helper()
	w := httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, path, nil))
	var body map[string]any
	_ = json.Unmarshal(w.Body.Bytes(), &body)
	return w.Code, body
}

func TestEndpoints(t *testing.T) {
	r, fetcher := seed(t, []byte(`{"overall_status":"PASS"}`))

	if code, body := get(t, r, "/health"); code != 200 || body["status"] != "ok" {
		t.Fatalf("health: %d %v", code, body)
	}
	if code, body := get(t, r, "/api/lcs"); code != 200 || body["total"].(float64) != 1 {
		t.Fatalf("list: %d %v", code, body)
	}
	// Address filter is case-insensitive.
	if code, body := get(t, r, "/api/lcs?address=0x70997970c51812dc3a010c7d01b50e0d17dc79c8"); code != 200 || body["total"].(float64) != 1 {
		t.Fatalf("filter: %d %v", code, body)
	}
	if code, body := get(t, r, "/api/lcs/TC2600001"); code != 200 || body["state"] != "DRAFT" {
		t.Fatalf("detail: %d %v", code, body)
	}
	if code, body := get(t, r, "/api/lcs/TC2600001/history"); code != 200 || len(body["items"].([]any)) != 1 {
		t.Fatalf("history: %d %v", code, body)
	}
	if code, body := get(t, r, "/api/lcs/TC2600001/documents?version=1"); code != 200 || len(body["items"].([]any)) != 1 {
		t.Fatalf("documents: %d %v", code, body)
	}
	if code, body := get(t, r, "/api/lcs/TC2600001/verifications/1/report"); code != 200 || body["integrity"] != "VERIFIED" {
		t.Fatalf("report: %d %v", code, body)
	}
	// Second read comes from the verified cache.
	if _, body := get(t, r, "/api/lcs/TC2600001/verifications/1/report"); body["cached"] != true || fetcher.calls != 1 {
		t.Fatalf("expected cached report, calls=%d", fetcher.calls)
	}
}

func TestValidationAndNotFound(t *testing.T) {
	r, _ := seed(t, []byte(`{}`))
	cases := map[string]int{
		"/api/lcs?state=BOGUS":                      400,
		"/api/lcs?address=nothex":                   400,
		"/api/lcs?limit=0":                          400,
		"/api/lcs/UNKNOWN":                          404,
		"/api/lcs/bad%20id":                         400,
		"/api/lcs/TC2600001/verifications/x/report": 400,
		"/api/lcs/TC2600001/verifications/9/report": 404,
		"/api/documents/by-hash/123":                400,
	}
	for path, want := range cases {
		if code, body := get(t, r, path); code != want {
			t.Errorf("%s: got %d (%v), want %d", path, code, body, want)
		}
	}
}

func TestReportHashMismatchIsRejected(t *testing.T) {
	r, fetcher := seed(t, []byte(`{"overall_status":"PASS"}`))
	fetcher.body = []byte(`{"overall_status":"TAMPERED"}`)
	if code, body := get(t, r, "/api/lcs/TC2600001/verifications/1/report"); code != 409 || body["integrity"] != "HASH_MISMATCH" {
		t.Fatalf("tampered report: %d %v", code, body)
	}
}

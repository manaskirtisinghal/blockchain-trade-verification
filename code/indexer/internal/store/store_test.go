package store

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/ewfx/codeiton26-uc03-t11/code/indexer/internal/domain"
)

// vectorEvent matches docs/.../lifecycle/indexer_test_vectors.json.
type vectorEvent struct {
	ChainID         int64          `json:"chain_id"`
	ContractAddress string         `json:"contract_address"`
	BlockNumber     uint64         `json:"block_number"`
	BlockHash       string         `json:"block_hash"`
	TxHash          string         `json:"transaction_hash"`
	TxIndex         uint           `json:"transaction_index"`
	LogIndex        uint           `json:"log_index"`
	Removed         bool           `json:"removed"`
	LCID            string         `json:"lc_id"`
	EventName       string         `json:"event_name"`
	FromState       string         `json:"from_state"`
	ToState         string         `json:"to_state"`
	ActorRole       string         `json:"actor_role"`
	Timestamp       string         `json:"timestamp"`
	Rationale       string         `json:"rationale"`
	Payload         map[string]any `json:"payload"`
}

type vectors struct {
	DuplicateDelivery struct {
		InputEvents          []vectorEvent `json:"input_events"`
		ExpectedUniqueEvents int           `json:"expected_unique_events"`
		ExpectedLCState      string        `json:"expected_lc_state"`
	} `json:"duplicate_delivery"`
	RemovedLog struct {
		InputEvents                 []vectorEvent `json:"input_events"`
		ExpectedCanonicalEventCount int           `json:"expected_canonical_event_count"`
		ExpectedLCState             string        `json:"expected_lc_state"`
	} `json:"removed_log"`
}

func loadVectors(t *testing.T) vectors {
	t.Helper()
	path := filepath.Join("..", "..", "..", "..", "docs", "Data and FAQs", "UC03_TradeChain_Sample_Data",
		"TradeChain_Participant_Dataset_v1.1", "lifecycle", "indexer_test_vectors.json")
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Skipf("official indexer vectors not available: %v", err)
	}
	var v vectors
	if err := json.Unmarshal(raw, &v); err != nil {
		t.Fatal(err)
	}
	return v
}

// toEvent maps the dataset's canonical lifecycle log to our transition event.
func toEvent(v vectorEvent) domain.Event {
	ts, _ := time.Parse(time.RFC3339, v.Timestamp)
	payload := map[string]any{
		"lcId": v.LCID, "action": v.EventName, "fromState": v.FromState, "toState": v.ToState,
		"actor": "0x0000000000000000000000000000000000000000", "actorRole": v.ActorRole,
		"timestamp": ts.Unix(), "rationale": v.Rationale,
	}
	return domain.Event{
		EventKey:    domain.EventKey{ChainID: v.ChainID, ContractAddress: v.ContractAddress, TxHash: v.TxHash, LogIndex: v.LogIndex},
		BlockNumber: v.BlockNumber, BlockHash: v.BlockHash, TxIndex: v.TxIndex, Removed: v.Removed,
		LCID: v.LCID, Name: "LCLifecycleTransition", Timestamp: ts.Unix(), Payload: payload,
	}
}

func newStore(t *testing.T) *Store {
	t.Helper()
	s, err := Open(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	return s
}

func TestDuplicateDeliveryVector(t *testing.T) {
	v := loadVectors(t)
	s := newStore(t)
	ctx := context.Background()
	for _, e := range v.DuplicateDelivery.InputEvents {
		// Deliver one at a time, as a log stream would.
		if _, err := s.Ingest(ctx, []domain.Event{toEvent(e)}); err != nil {
			t.Fatal(err)
		}
	}
	st, err := s.GetStats(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if st.CanonicalEvents != v.DuplicateDelivery.ExpectedUniqueEvents {
		t.Fatalf("unique events = %d, want %d", st.CanonicalEvents, v.DuplicateDelivery.ExpectedUniqueEvents)
	}
	lc, err := s.GetLC(ctx, v.DuplicateDelivery.InputEvents[0].LCID)
	if err != nil {
		t.Fatal(err)
	}
	if lc.State != v.DuplicateDelivery.ExpectedLCState {
		t.Fatalf("state = %s, want %s", lc.State, v.DuplicateDelivery.ExpectedLCState)
	}
	hist, _ := s.History(ctx, lc.LCID)
	if len(hist) != v.DuplicateDelivery.ExpectedUniqueEvents {
		t.Fatalf("history rows = %d, want %d", len(hist), v.DuplicateDelivery.ExpectedUniqueEvents)
	}
}

func TestRemovedLogVectorRebuildsProjection(t *testing.T) {
	v := loadVectors(t)
	s := newStore(t)
	ctx := context.Background()
	for _, e := range v.RemovedLog.InputEvents {
		if _, err := s.Ingest(ctx, []domain.Event{toEvent(e)}); err != nil {
			t.Fatal(err)
		}
	}
	st, _ := s.GetStats(ctx)
	if st.CanonicalEvents != v.RemovedLog.ExpectedCanonicalEventCount {
		t.Fatalf("canonical events = %d, want %d", st.CanonicalEvents, v.RemovedLog.ExpectedCanonicalEventCount)
	}
	lc, err := s.GetLC(ctx, v.RemovedLog.InputEvents[0].LCID)
	if err != nil {
		t.Fatal(err)
	}
	if lc.State != v.RemovedLog.ExpectedLCState {
		t.Fatalf("state = %s, want %s", lc.State, v.RemovedLog.ExpectedLCState)
	}
	// The orphaned event stays visible in the audit trail, flagged as removed.
	audit, _ := s.AuditEvents(ctx, lc.LCID)
	removed := 0
	for _, a := range audit {
		if a.Removed {
			removed++
		}
	}
	if removed == 0 {
		t.Fatal("expected removed events to remain in the audit trail")
	}
}

func TestDomainEventsProjectEscrowDocumentsAndVerification(t *testing.T) {
	s := newStore(t)
	ctx := context.Background()
	lc := "TC2600003"
	n := uint(0)
	ev := func(name string, p map[string]any) domain.Event {
		n++
		return domain.Event{
			EventKey:    domain.EventKey{ChainID: 31337, ContractAddress: "0xC", TxHash: "0xT", LogIndex: n},
			BlockNumber: uint64(n), BlockHash: "0xB", LCID: lc, Name: name, Timestamp: int64(1000 + n), Payload: p,
		}
	}
	tr := func(from, to, action string) domain.Event {
		return ev("LCLifecycleTransition", map[string]any{"lcId": lc, "action": action, "fromState": from,
			"toState": to, "actor": "0xA", "actorRole": "3", "timestamp": 0, "rationale": action})
	}
	events := []domain.Event{
		ev("LCCreated", map[string]any{"importer": "0xIMP", "exporter": "0xEXP", "issuingBank": "0xISS",
			"currency": "GBP", "settlementToken": "0xTOK", "amountUnits": "1201027750000",
			"maximumClaimUnits": "1225048310000", "expiryTimestamp": 1774000000,
			"_terms": map[string]any{"parties": map[string]any{"advisingBank": "0xADV"}}}),
		tr("0", "0", "create"), tr("0", "1", "issue"),
		ev("LCFunded", map[string]any{"amountUnits": "1225048310000"}), tr("1", "2", "fund"),
		ev("DocumentsSubmitted", map[string]any{"exporter": "0xEXP", "submissionVersion": 1, "bundleHash": "0xBUN",
			"submittedAt": 1005, "_documents": []any{
				map[string]any{"documentId": "TRN003-INV", "docType": 0, "storageUri": "ipfs://bafyINV",
					"mimeType": "application/pdf", "sha256Hash": "0xAB", "widthPx": 0, "heightPx": 0},
			}}),
		tr("2", "3", "submit_documents"), tr("3", "4", "begin_review"),
		ev("VerificationRecorded", map[string]any{"submissionVersion": 1, "bundleHash": "0xBUN", "outcome": 2,
			"invoiceClaimUnits": "1225048320000", "discrepancyCodes": []any{"AMOUNT_EXCEEDS_TOLERANCE"},
			"reportHash": "0xFEED", "reportUri": "ipfs://bafyREP", "aiSummaryHash": "0x01", "aiConfidenceBps": 8000,
			"verifier": "0xVER", "verifiedAt": 1009}),
		ev("LCDisputed", map[string]any{"submissionVersion": 1, "disputeIndex": 0,
			"discrepancyCodes": []any{"AMOUNT_EXCEEDS_TOLERANCE"}, "rationale": "over cap", "issuingBank": "0xISS",
			"disputedAt": 1010}),
		tr("4", "6", "dispute"),
	}
	res, err := s.Ingest(ctx, events)
	if err != nil {
		t.Fatal(err)
	}
	if res.Inserted != len(events) {
		t.Fatalf("inserted %d", res.Inserted)
	}
	got, err := s.GetLC(ctx, lc)
	if err != nil {
		t.Fatal(err)
	}
	if got.State != "DISPUTED" || got.EscrowUnits != "1225048310000" || got.AdvisingBank != "0xadv" ||
		got.CurrentVersion != 1 || got.VerificationOutcome != "FAIL" || got.DisputeCount != 1 {
		t.Fatalf("unexpected projection: %+v", got)
	}
	docs, _ := s.Documents(ctx, lc, 1)
	if len(docs) != 1 || docs[0].CID != "bafyINV" || docs[0].DocumentType != "commercial_invoice" || docs[0].SHA256 != "ab" {
		t.Fatalf("documents: %+v", docs)
	}
	byHash, _ := s.DocumentsByHash(ctx, "0xAB")
	if len(byHash) != 1 {
		t.Fatalf("documents by hash: %d", len(byHash))
	}
	vers, _ := s.Verifications(ctx, lc)
	if len(vers) != 1 || vers[0].ReportHash != "feed" || vers[0].DiscrepancyCodes[0] != "AMOUNT_EXCEEDS_TOLERANCE" {
		t.Fatalf("verifications: %+v", vers)
	}
	// Re-delivering the whole batch changes nothing.
	res, _ = s.Ingest(ctx, events)
	if res.Inserted != 0 || res.Duplicates != len(events) {
		t.Fatalf("redelivery: %+v", res)
	}
	// A reorg removing the dispute block rolls the projection back to UNDER_REVIEW.
	if _, err := s.RemoveFromBlock(ctx, 10); err != nil {
		t.Fatal(err)
	}
	got, _ = s.GetLC(ctx, lc)
	if got.State != "UNDER_REVIEW" || got.DisputeCount != 0 || got.VerificationOutcome != "FAIL" {
		t.Fatalf("after reorg: state=%s disputes=%d outcome=%s", got.State, got.DisputeCount, got.VerificationOutcome)
	}
}

func TestCIDFromURI(t *testing.T) {
	cases := map[string]string{"ipfs://bafy123": "bafy123", "ipfs://bafy123/report.json": "bafy123", "https://x": ""}
	for in, want := range cases {
		if got := CIDFromURI(in); got != want {
			t.Errorf("CIDFromURI(%q) = %q, want %q", in, got, want)
		}
	}
}

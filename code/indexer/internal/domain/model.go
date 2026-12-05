// Package domain holds the indexer's core types. It has no dependencies on
// Ethereum, SQLite or HTTP so every other layer can depend on it.
package domain

import "fmt"

// LCStates mirrors TradeChainTypes.LCState (code/blockchain/abi/constants.json).
var LCStates = []string{
	"DRAFT", "ISSUED", "FUNDED", "DOCUMENTS_SUBMITTED", "UNDER_REVIEW",
	"APPROVED", "DISPUTED", "SETTLED", "EXPIRED",
}

// ActorRoles mirrors TradeChainTypes.ActorRole.
var ActorRoles = []string{"NONE", "IMPORTER", "EXPORTER", "ISSUING_BANK", "ADVISING_BANK", "VERIFIER"}

// DocumentTypes mirrors TradeChainTypes.DocumentType.
var DocumentTypes = []string{"commercial_invoice", "packing_list", "bill_of_lading", "certificate_of_origin"}

// VerificationOutcomes mirrors TradeChainTypes.VerificationOutcome.
var VerificationOutcomes = []string{"NONE", "PASS", "FAIL", "REVIEW"}

// EnumName returns the label for an on-chain enum index, or "UNKNOWN(n)".
func EnumName(values []string, index uint64) string {
	if index < uint64(len(values)) {
		return values[index]
	}
	return fmt.Sprintf("UNKNOWN(%d)", index)
}

// EventKey is the deduplication identity of a log (How_To_Use_Data.md).
type EventKey struct {
	ChainID         int64
	ContractAddress string
	TxHash          string
	LogIndex        uint
}

// Event is one decoded contract log, stored append-only in the audit table.
// Name is the Solidity event name (e.g. "LCFunded", "LCLifecycleTransition").
// Payload holds every decoded argument plus any read-only enrichment
// (LC terms, document manifest) captured at the event's block.
type Event struct {
	EventKey
	BlockNumber uint64
	BlockHash   string
	TxIndex     uint
	Removed     bool
	LCID        string
	Name        string
	Timestamp   int64
	Payload     map[string]any
}

// Transition is the canonical audit row from LCLifecycleTransition.
type Transition struct {
	LCID        string `json:"lc_id"`
	Action      string `json:"action"`
	FromState   string `json:"from_state"`
	ToState     string `json:"to_state"`
	Actor       string `json:"actor"`
	ActorRole   string `json:"actor_role"`
	Timestamp   int64  `json:"timestamp"`
	Rationale   string `json:"rationale"`
	TxHash      string `json:"transaction_hash"`
	BlockNumber uint64 `json:"block_number"`
	LogIndex    uint   `json:"log_index"`
}

// LC is the current projection of a letter of credit.
type LC struct {
	LCID                  string         `json:"lc_id"`
	State                 string         `json:"state"`
	Importer              string         `json:"importer"`
	Exporter              string         `json:"exporter"`
	IssuingBank           string         `json:"issuing_bank"`
	AdvisingBank          string         `json:"advising_bank"`
	Currency              string         `json:"currency"`
	SettlementToken       string         `json:"settlement_token"`
	AmountUnits           string         `json:"amount_units"`
	MaximumClaimUnits     string         `json:"maximum_claim_units"`
	DepositedUnits        string         `json:"deposited_units"`
	EscrowUnits           string         `json:"escrow_units"`
	ApprovedPayoutUnits   string         `json:"approved_payout_units"`
	ExporterReleasedUnits string         `json:"exporter_released_units"`
	ImporterRefundedUnits string         `json:"importer_refunded_units"`
	ExpiryTimestamp       int64          `json:"expiry_timestamp"`
	Advised               bool           `json:"advised"`
	CurrentVersion        int64          `json:"current_submission_version"`
	VerificationOutcome   string         `json:"current_verification_outcome"`
	DisputeCount          int64          `json:"dispute_count"`
	AmendmentCount        int64          `json:"amendment_count"`
	CreatedAt             int64          `json:"created_at"`
	UpdatedAt             int64          `json:"updated_at"`
	Terms                 map[string]any `json:"terms,omitempty"`
}

// Document is one on-chain registered document (CID + SHA-256) of a submission version.
type Document struct {
	LCID              string `json:"lc_id"`
	SubmissionVersion int64  `json:"submission_version"`
	DocumentID        string `json:"document_id"`
	DocumentType      string `json:"document_type"`
	StorageURI        string `json:"storage_uri"`
	CID               string `json:"cid"`
	MimeType          string `json:"mime_type"`
	SHA256            string `json:"sha256"`
	WidthPx           int64  `json:"width_px"`
	HeightPx          int64  `json:"height_px"`
	SubmittedBy       string `json:"submitted_by"`
	SubmittedAt       int64  `json:"submitted_at"`
	BundleHash        string `json:"bundle_hash"`
	TxHash            string `json:"transaction_hash"`
}

// Verification is one recorded verification result for a submission version.
type Verification struct {
	LCID              string   `json:"lc_id"`
	SubmissionVersion int64    `json:"submission_version"`
	BundleHash        string   `json:"bundle_hash"`
	Outcome           string   `json:"outcome"`
	InvoiceClaimUnits string   `json:"invoice_claim_units"`
	DiscrepancyCodes  []string `json:"discrepancy_codes"`
	ReportHash        string   `json:"report_hash"`
	ReportURI         string   `json:"report_uri"`
	AISummaryHash     string   `json:"ai_summary_hash"`
	AIConfidenceBps   int64    `json:"ai_confidence_bps"`
	Verifier          string   `json:"verifier"`
	VerifiedAt        int64    `json:"verified_at"`
	TxHash            string   `json:"transaction_hash"`
}

// Dispute is a bank dispute decision with its rationale.
type Dispute struct {
	LCID              string   `json:"lc_id"`
	SubmissionVersion int64    `json:"submission_version"`
	DisputeIndex      int64    `json:"dispute_index"`
	DiscrepancyCodes  []string `json:"discrepancy_codes"`
	Rationale         string   `json:"rationale"`
	DisputedBy        string   `json:"disputed_by"`
	DisputedAt        int64    `json:"disputed_at"`
	TxHash            string   `json:"transaction_hash"`
}

// Amendment tracks a proposed, consented and executed amendment.
type Amendment struct {
	LCID              string `json:"lc_id"`
	AmendmentID       int64  `json:"amendment_id"`
	ProposedBy        string `json:"proposed_by"`
	Rationale         string `json:"rationale"`
	ImporterConsented bool   `json:"importer_consented"`
	ExporterConsented bool   `json:"exporter_consented"`
	Executed          bool   `json:"executed"`
	ProposedAt        int64  `json:"proposed_at"`
	ExecutedAt        int64  `json:"executed_at"`
}

// AuditEvent is the API view of a raw indexed event.
type AuditEvent struct {
	Name        string         `json:"event_name"`
	LCID        string         `json:"lc_id"`
	BlockNumber uint64         `json:"block_number"`
	BlockHash   string         `json:"block_hash"`
	TxHash      string         `json:"transaction_hash"`
	LogIndex    uint           `json:"log_index"`
	Removed     bool           `json:"removed"`
	Timestamp   int64          `json:"timestamp"`
	Payload     map[string]any `json:"payload"`
}

// LCFilter narrows LC list queries.
type LCFilter struct {
	State   string
	Address string
	Limit   int
	Offset  int
}

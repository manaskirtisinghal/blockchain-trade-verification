package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"math/big"
	"strconv"
	"strings"

	"github.com/ewfx/codeiton26-uc03-t11/code/indexer/internal/domain"
)

// apply folds one canonical event into the projection tables. It must be
// deterministic: rebuilding an LC replays the same function over its events.
func apply(ctx context.Context, tx *sql.Tx, ev domain.Event) error {
	p := ev.Payload
	switch ev.Name {
	case "LCLifecycleTransition":
		from := enumLabel(domain.LCStates, p["fromState"])
		to := enumLabel(domain.LCStates, p["toState"])
		ts := asInt(p["timestamp"])
		if ts == 0 {
			ts = ev.Timestamp
		}
		if err := ensureLC(ctx, tx, ev.LCID, from, ts); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `INSERT OR REPLACE INTO transitions
			(lc_id, action, from_state, to_state, actor, actor_role, timestamp, rationale, tx_hash, block_number, log_index)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			ev.LCID, asString(p["action"]), from, to, lower(p["actor"]),
			enumLabel(domain.ActorRoles, p["actorRole"]), ts, asString(p["rationale"]),
			ev.TxHash, ev.BlockNumber, ev.LogIndex); err != nil {
			return err
		}
		return exec(ctx, tx, `UPDATE lcs SET state = ?, updated_at = ? WHERE lc_id = ?`, to, ts, ev.LCID)

	case "LCCreated":
		if err := ensureLC(ctx, tx, ev.LCID, "DRAFT", ev.Timestamp); err != nil {
			return err
		}
		terms, _ := p["_terms"].(map[string]any)
		advising := ""
		var termsJSON any
		if terms != nil {
			if parties, ok := terms["parties"].(map[string]any); ok {
				advising = lower(parties["advisingBank"])
			}
			raw, err := json.Marshal(terms)
			if err != nil {
				return err
			}
			termsJSON = string(raw)
		}
		return exec(ctx, tx, `UPDATE lcs SET importer = ?, exporter = ?, issuing_bank = ?, advising_bank = ?,
			currency = ?, settlement_token = ?, amount_units = ?, maximum_claim_units = ?, expiry_timestamp = ?,
			created_at = ?, terms = ? WHERE lc_id = ?`,
			lower(p["importer"]), lower(p["exporter"]), lower(p["issuingBank"]), advising,
			asString(p["currency"]), lower(p["settlementToken"]), bigString(p["amountUnits"]),
			bigString(p["maximumClaimUnits"]), asInt(p["expiryTimestamp"]), ev.Timestamp, termsJSON, ev.LCID)

	case "LCAdvised":
		return exec(ctx, tx, `UPDATE lcs SET advised = 1 WHERE lc_id = ?`, ev.LCID)

	case "LCFunded":
		amount := bigString(p["amountUnits"])
		return exec(ctx, tx, `UPDATE lcs SET deposited_units = ?, escrow_units = ? WHERE lc_id = ?`, amount, amount, ev.LCID)

	case "DocumentsSubmitted":
		version := asInt(p["submissionVersion"])
		docs, _ := p["_documents"].([]any)
		for i, raw := range docs {
			d, ok := raw.(map[string]any)
			if !ok {
				continue
			}
			uri := asString(d["storageUri"])
			if _, err := tx.ExecContext(ctx, `INSERT OR REPLACE INTO documents
				(lc_id, submission_version, document_id, document_type, storage_uri, cid, mime_type, sha256,
				 width_px, height_px, submitted_by, submitted_at, bundle_hash, tx_hash, position)
				VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
				ev.LCID, version, asString(d["documentId"]), enumLabel(domain.DocumentTypes, d["docType"]),
				uri, CIDFromURI(uri), asString(d["mimeType"]), strings.TrimPrefix(lower(d["sha256Hash"]), "0x"),
				asInt(d["widthPx"]), asInt(d["heightPx"]), lower(p["exporter"]), asInt(p["submittedAt"]),
				lower(p["bundleHash"]), ev.TxHash, i); err != nil {
				return err
			}
		}
		return exec(ctx, tx, `UPDATE lcs SET current_version = ?, verification_outcome = 'NONE' WHERE lc_id = ?`,
			version, ev.LCID)

	case "VerificationRecorded":
		codes, err := json.Marshal(asStrings(p["discrepancyCodes"]))
		if err != nil {
			return err
		}
		outcome := enumLabel(domain.VerificationOutcomes, p["outcome"])
		if _, err := tx.ExecContext(ctx, `INSERT OR REPLACE INTO verifications
			(lc_id, submission_version, bundle_hash, outcome, invoice_claim_units, discrepancy_codes, report_hash,
			 report_uri, ai_summary_hash, ai_confidence_bps, verifier, verified_at, tx_hash)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			ev.LCID, asInt(p["submissionVersion"]), lower(p["bundleHash"]), outcome, bigString(p["invoiceClaimUnits"]),
			string(codes), strings.TrimPrefix(lower(p["reportHash"]), "0x"), asString(p["reportUri"]),
			strings.TrimPrefix(lower(p["aiSummaryHash"]), "0x"), asInt(p["aiConfidenceBps"]), lower(p["verifier"]),
			asInt(p["verifiedAt"]), ev.TxHash); err != nil {
			return err
		}
		return exec(ctx, tx, `UPDATE lcs SET verification_outcome = ? WHERE lc_id = ?`, outcome, ev.LCID)

	case "LCApproved":
		return exec(ctx, tx, `UPDATE lcs SET approved_payout_units = ? WHERE lc_id = ?`, bigString(p["payoutUnits"]), ev.LCID)

	case "LCDisputed":
		codes, err := json.Marshal(asStrings(p["discrepancyCodes"]))
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `INSERT OR REPLACE INTO disputes
			(lc_id, submission_version, dispute_index, discrepancy_codes, rationale, disputed_by, disputed_at, tx_hash)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
			ev.LCID, asInt(p["submissionVersion"]), asInt(p["disputeIndex"]), string(codes), asString(p["rationale"]),
			lower(p["issuingBank"]), asInt(p["disputedAt"]), ev.TxHash); err != nil {
			return err
		}
		return exec(ctx, tx, `UPDATE lcs SET dispute_count = (SELECT COUNT(*) FROM disputes WHERE lc_id = ?) WHERE lc_id = ?`,
			ev.LCID, ev.LCID)

	case "AmendmentProposed":
		if _, err := tx.ExecContext(ctx, `INSERT OR REPLACE INTO amendments
			(lc_id, amendment_id, proposed_by, rationale, importer_consented, exporter_consented, proposed_at)
			VALUES (?, ?, ?, ?, ?, ?, ?)`,
			ev.LCID, asInt(p["amendmentId"]), lower(p["proposedBy"]), asString(p["rationale"]),
			asBool(p["importerConsented"]), asBool(p["exporterConsented"]), asInt(p["proposedAt"])); err != nil {
			return err
		}
		return exec(ctx, tx, `UPDATE lcs SET amendment_count = (SELECT COUNT(*) FROM amendments WHERE lc_id = ?) WHERE lc_id = ?`,
			ev.LCID, ev.LCID)

	case "AmendmentConsented":
		return exec(ctx, tx, `UPDATE amendments SET importer_consented = ?, exporter_consented = ?
			WHERE lc_id = ? AND amendment_id = ?`,
			asBool(p["importerConsented"]), asBool(p["exporterConsented"]), ev.LCID, asInt(p["amendmentId"]))

	case "LCAmended":
		return exec(ctx, tx, `UPDATE amendments SET executed = 1, executed_at = ? WHERE lc_id = ? AND amendment_id = ?`,
			asInt(p["executedAt"]), ev.LCID, asInt(p["amendmentId"]))

	case "LCSettled":
		return exec(ctx, tx, `UPDATE lcs SET exporter_released_units = ?, importer_refunded_units = ?, escrow_units = '0'
			WHERE lc_id = ?`, bigString(p["exporterPaidUnits"]), bigString(p["importerRefundedUnits"]), ev.LCID)

	case "LCExpiredEvent":
		return exec(ctx, tx, `UPDATE lcs SET importer_refunded_units = ?, escrow_units = '0' WHERE lc_id = ?`,
			bigString(p["importerRefundedUnits"]), ev.LCID)
	}
	// LCIssued, ReviewStarted, DocumentPresentationAttested: state comes from the
	// paired LCLifecycleTransition; the raw event stays in the audit table.
	return nil
}

func ensureLC(ctx context.Context, tx *sql.Tx, lcID, state string, ts int64) error {
	_, err := tx.ExecContext(ctx, `INSERT OR IGNORE INTO lcs (lc_id, state, created_at, updated_at) VALUES (?, ?, ?, ?)`,
		lcID, state, ts, ts)
	return err
}

func exec(ctx context.Context, tx *sql.Tx, query string, args ...any) error {
	_, err := tx.ExecContext(ctx, query, args...)
	return err
}

// CIDFromURI extracts the CID from "ipfs://<cid>[/path]" ("" for other schemes).
func CIDFromURI(uri string) string {
	rest, ok := strings.CutPrefix(uri, "ipfs://")
	if !ok {
		return ""
	}
	cid, _, _ := strings.Cut(rest, "/")
	return cid
}

// ---------------------------------------------------------------------------
// Payload value helpers. Payloads come from JSON decoded with UseNumber, so
// numbers are json.Number; big integers are stored as decimal strings.
// ---------------------------------------------------------------------------

func asString(v any) string {
	switch t := v.(type) {
	case nil:
		return ""
	case string:
		return t
	case json.Number:
		return t.String()
	default:
		return fmt.Sprint(t)
	}
}

func lower(v any) string { return strings.ToLower(asString(v)) }

func asInt(v any) int64 {
	switch t := v.(type) {
	case json.Number:
		if i, err := t.Int64(); err == nil {
			return i
		}
		if f, err := t.Float64(); err == nil {
			return int64(f)
		}
	case string:
		if i, err := strconv.ParseInt(t, 10, 64); err == nil {
			return i
		}
	case float64:
		return int64(t)
	case int:
		return int64(t)
	case int64:
		return t
	case uint64:
		return int64(t)
	}
	return 0
}

func asBool(v any) bool {
	switch t := v.(type) {
	case bool:
		return t
	case string:
		return t == "true"
	}
	return false
}

func bigString(v any) string {
	s := asString(v)
	if s == "" {
		return "0"
	}
	if _, ok := new(big.Int).SetString(s, 10); !ok {
		return "0"
	}
	return s
}

func asStrings(v any) []string {
	list, _ := v.([]any)
	out := make([]string, 0, len(list))
	for _, item := range list {
		out = append(out, asString(item))
	}
	return out
}

// enumLabel accepts either an enum index or an already-named label.
func enumLabel(values []string, v any) string {
	if s, ok := v.(string); ok {
		if _, err := strconv.Atoi(s); err != nil {
			return s
		}
	}
	return domain.EnumName(values, uint64(asInt(v)))
}

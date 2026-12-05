package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"strings"

	"github.com/ewfx/codeiton26-uc03-t11/code/indexer/internal/domain"
)

const lcColumns = `lc_id, state, importer, exporter, issuing_bank, advising_bank, currency, settlement_token,
	amount_units, maximum_claim_units, deposited_units, escrow_units, approved_payout_units,
	exporter_released_units, importer_refunded_units, expiry_timestamp, advised, current_version,
	verification_outcome, dispute_count, amendment_count, created_at, updated_at`

func scanLC(row interface{ Scan(...any) error }, withTerms bool) (domain.LC, error) {
	var lc domain.LC
	var advised int
	dest := []any{&lc.LCID, &lc.State, &lc.Importer, &lc.Exporter, &lc.IssuingBank, &lc.AdvisingBank,
		&lc.Currency, &lc.SettlementToken, &lc.AmountUnits, &lc.MaximumClaimUnits, &lc.DepositedUnits,
		&lc.EscrowUnits, &lc.ApprovedPayoutUnits, &lc.ExporterReleasedUnits, &lc.ImporterRefundedUnits,
		&lc.ExpiryTimestamp, &advised, &lc.CurrentVersion, &lc.VerificationOutcome, &lc.DisputeCount,
		&lc.AmendmentCount, &lc.CreatedAt, &lc.UpdatedAt}
	var terms sql.NullString
	if withTerms {
		dest = append(dest, &terms)
	}
	if err := row.Scan(dest...); err != nil {
		return lc, err
	}
	lc.Advised = advised == 1
	if terms.Valid && terms.String != "" {
		if err := json.Unmarshal([]byte(terms.String), &lc.Terms); err != nil {
			return lc, err
		}
	}
	return lc, nil
}

// ListLCs returns LC summaries, newest activity first.
func (s *Store) ListLCs(ctx context.Context, f domain.LCFilter) ([]domain.LC, int, error) {
	where := []string{"1=1"}
	var args []any
	if f.State != "" {
		where = append(where, "state = ?")
		args = append(args, f.State)
	}
	if f.Address != "" {
		a := strings.ToLower(f.Address)
		// Each OR branch is served by its own party index.
		where = append(where, "(importer = ? OR exporter = ? OR issuing_bank = ? OR advising_bank = ?)")
		args = append(args, a, a, a, a)
	}
	cond := strings.Join(where, " AND ")
	var total int
	if err := s.db.QueryRowContext(ctx, "SELECT COUNT(*) FROM lcs WHERE "+cond, args...).Scan(&total); err != nil {
		return nil, 0, err
	}
	rows, err := s.db.QueryContext(ctx, "SELECT "+lcColumns+" FROM lcs WHERE "+cond+
		" ORDER BY updated_at DESC, lc_id LIMIT ? OFFSET ?", append(args, f.Limit, f.Offset)...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	out := []domain.LC{}
	for rows.Next() {
		lc, err := scanLC(rows, false)
		if err != nil {
			return nil, 0, err
		}
		out = append(out, lc)
	}
	return out, total, rows.Err()
}

// GetLC returns one LC including its on-chain terms.
func (s *Store) GetLC(ctx context.Context, lcID string) (domain.LC, error) {
	row := s.db.QueryRowContext(ctx, "SELECT "+lcColumns+", terms FROM lcs WHERE lc_id = ?", lcID)
	lc, err := scanLC(row, true)
	if errors.Is(err, sql.ErrNoRows) {
		return lc, ErrNotFound
	}
	return lc, err
}

// History returns the lifecycle transitions of an LC in chain order.
func (s *Store) History(ctx context.Context, lcID string) ([]domain.Transition, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT lc_id, action, from_state, to_state, actor, actor_role, timestamp,
		rationale, tx_hash, block_number, log_index FROM transitions WHERE lc_id = ? ORDER BY block_number, log_index`, lcID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []domain.Transition{}
	for rows.Next() {
		var t domain.Transition
		if err := rows.Scan(&t.LCID, &t.Action, &t.FromState, &t.ToState, &t.Actor, &t.ActorRole, &t.Timestamp,
			&t.Rationale, &t.TxHash, &t.BlockNumber, &t.LogIndex); err != nil {
			return nil, err
		}
		out = append(out, t)
	}
	return out, rows.Err()
}

// AuditEvents returns every indexed raw event for an LC, including removed
// (orphaned) ones flagged as such, so reviewers can see the full record.
func (s *Store) AuditEvents(ctx context.Context, lcID string) ([]domain.AuditEvent, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT event_name, lc_id, block_number, block_hash, tx_hash, log_index,
		removed, timestamp, payload FROM events WHERE lc_id = ? ORDER BY block_number, tx_index, log_index`, lcID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []domain.AuditEvent{}
	for rows.Next() {
		var e domain.AuditEvent
		var removed int
		var payload string
		if err := rows.Scan(&e.Name, &e.LCID, &e.BlockNumber, &e.BlockHash, &e.TxHash, &e.LogIndex, &removed,
			&e.Timestamp, &payload); err != nil {
			return nil, err
		}
		e.Removed = removed == 1
		if err := json.Unmarshal([]byte(payload), &e.Payload); err != nil {
			return nil, err
		}
		delete(e.Payload, "_terms") // terms are exposed on the LC detail endpoint
		out = append(out, e)
	}
	return out, rows.Err()
}

const documentColumns = `lc_id, submission_version, document_id, document_type, storage_uri, cid, mime_type, sha256,
	width_px, height_px, submitted_by, submitted_at, bundle_hash, tx_hash`

func scanDocuments(rows *sql.Rows) ([]domain.Document, error) {
	defer rows.Close()
	out := []domain.Document{}
	for rows.Next() {
		var d domain.Document
		if err := rows.Scan(&d.LCID, &d.SubmissionVersion, &d.DocumentID, &d.DocumentType, &d.StorageURI, &d.CID,
			&d.MimeType, &d.SHA256, &d.WidthPx, &d.HeightPx, &d.SubmittedBy, &d.SubmittedAt, &d.BundleHash,
			&d.TxHash); err != nil {
			return nil, err
		}
		out = append(out, d)
	}
	return out, rows.Err()
}

// Documents returns registered documents of an LC; version 0 means all versions.
func (s *Store) Documents(ctx context.Context, lcID string, version int64) ([]domain.Document, error) {
	q := "SELECT " + documentColumns + " FROM documents WHERE lc_id = ?"
	args := []any{lcID}
	if version > 0 {
		q += " AND submission_version = ?"
		args = append(args, version)
	}
	rows, err := s.db.QueryContext(ctx, q+" ORDER BY submission_version, position", args...)
	if err != nil {
		return nil, err
	}
	return scanDocuments(rows)
}

// DocumentsByHash finds every registration of the same file content across LCs.
func (s *Store) DocumentsByHash(ctx context.Context, sha string) ([]domain.Document, error) {
	rows, err := s.db.QueryContext(ctx, "SELECT "+documentColumns+
		" FROM documents WHERE sha256 = ? ORDER BY submitted_at", strings.TrimPrefix(strings.ToLower(sha), "0x"))
	if err != nil {
		return nil, err
	}
	return scanDocuments(rows)
}

// Verifications returns recorded verification results of an LC.
func (s *Store) Verifications(ctx context.Context, lcID string) ([]domain.Verification, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT lc_id, submission_version, bundle_hash, outcome, invoice_claim_units,
		discrepancy_codes, report_hash, report_uri, ai_summary_hash, ai_confidence_bps, verifier, verified_at, tx_hash
		FROM verifications WHERE lc_id = ? ORDER BY submission_version, verified_at`, lcID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []domain.Verification{}
	for rows.Next() {
		var v domain.Verification
		var codes string
		if err := rows.Scan(&v.LCID, &v.SubmissionVersion, &v.BundleHash, &v.Outcome, &v.InvoiceClaimUnits, &codes,
			&v.ReportHash, &v.ReportURI, &v.AISummaryHash, &v.AIConfidenceBps, &v.Verifier, &v.VerifiedAt,
			&v.TxHash); err != nil {
			return nil, err
		}
		if err := json.Unmarshal([]byte(codes), &v.DiscrepancyCodes); err != nil {
			return nil, err
		}
		out = append(out, v)
	}
	return out, rows.Err()
}

// LatestVerification returns the most recent verification for a submission version.
func (s *Store) LatestVerification(ctx context.Context, lcID string, version int64) (domain.Verification, error) {
	all, err := s.Verifications(ctx, lcID)
	if err != nil {
		return domain.Verification{}, err
	}
	for i := len(all) - 1; i >= 0; i-- {
		if all[i].SubmissionVersion == version {
			return all[i], nil
		}
	}
	return domain.Verification{}, ErrNotFound
}

// Disputes returns bank dispute decisions of an LC.
func (s *Store) Disputes(ctx context.Context, lcID string) ([]domain.Dispute, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT lc_id, submission_version, dispute_index, discrepancy_codes, rationale,
		disputed_by, disputed_at, tx_hash FROM disputes WHERE lc_id = ? ORDER BY dispute_index`, lcID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []domain.Dispute{}
	for rows.Next() {
		var d domain.Dispute
		var codes string
		if err := rows.Scan(&d.LCID, &d.SubmissionVersion, &d.DisputeIndex, &codes, &d.Rationale, &d.DisputedBy,
			&d.DisputedAt, &d.TxHash); err != nil {
			return nil, err
		}
		if err := json.Unmarshal([]byte(codes), &d.DiscrepancyCodes); err != nil {
			return nil, err
		}
		out = append(out, d)
	}
	return out, rows.Err()
}

// Amendments returns amendment proposals of an LC.
func (s *Store) Amendments(ctx context.Context, lcID string) ([]domain.Amendment, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT lc_id, amendment_id, proposed_by, rationale, importer_consented,
		exporter_consented, executed, proposed_at, executed_at FROM amendments WHERE lc_id = ? ORDER BY amendment_id`, lcID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []domain.Amendment{}
	for rows.Next() {
		var a domain.Amendment
		var imp, exp, done int
		if err := rows.Scan(&a.LCID, &a.AmendmentID, &a.ProposedBy, &a.Rationale, &imp, &exp, &done, &a.ProposedAt,
			&a.ExecutedAt); err != nil {
			return nil, err
		}
		a.ImporterConsented, a.ExporterConsented, a.Executed = imp == 1, exp == 1, done == 1
		out = append(out, a)
	}
	return out, rows.Err()
}

// Stats summarizes LC counts by state and the number of canonical events.
type Stats struct {
	LCsByState      map[string]int `json:"lcs_by_state"`
	TotalLCs        int            `json:"total_lcs"`
	CanonicalEvents int            `json:"canonical_events"`
	RemovedEvents   int            `json:"removed_events"`
}

// GetStats returns aggregate counts.
func (s *Store) GetStats(ctx context.Context) (Stats, error) {
	st := Stats{LCsByState: map[string]int{}}
	rows, err := s.db.QueryContext(ctx, `SELECT state, COUNT(*) FROM lcs GROUP BY state`)
	if err != nil {
		return st, err
	}
	for rows.Next() {
		var state string
		var n int
		if err := rows.Scan(&state, &n); err != nil {
			rows.Close()
			return st, err
		}
		st.LCsByState[state] = n
		st.TotalLCs += n
	}
	rows.Close()
	err = s.db.QueryRowContext(ctx, `SELECT COALESCE(SUM(removed = 0), 0), COALESCE(SUM(removed = 1), 0) FROM events`).
		Scan(&st.CanonicalEvents, &st.RemovedEvents)
	return st, err
}

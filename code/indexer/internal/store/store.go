// Package store persists indexed events and their read projections in SQLite.
package store

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/ewfx/codeiton26-uc03-t11/code/indexer/internal/domain"
	_ "modernc.org/sqlite" // pure-Go SQLite driver (no cgo)
)

// ErrNotFound is returned when a requested record does not exist.
var ErrNotFound = errors.New("not found")

// Store wraps the SQLite database.
type Store struct {
	db *sql.DB
}

// Open opens (or creates) the database at path and applies the schema.
// Use ":memory:" for tests.
func Open(path string) (*Store, error) {
	dsn := path
	if path == ":memory:" {
		dsn = "file::memory:?cache=shared"
	}
	sep := "?"
	if strings.Contains(dsn, "?") {
		sep = "&"
	}
	dsn += sep + "_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)&_pragma=foreign_keys(1)"
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, fmt.Errorf("open sqlite: %w", err)
	}
	// SQLite allows one writer; a single connection avoids SQLITE_BUSY and keeps
	// in-memory test databases shared.
	db.SetMaxOpenConns(1)
	if _, err := db.Exec(schema); err != nil {
		db.Close()
		return nil, fmt.Errorf("apply schema: %w", err)
	}
	return &Store{db: db}, nil
}

// Close closes the database.
func (s *Store) Close() error { return s.db.Close() }

// Ping checks database connectivity.
func (s *Store) Ping(ctx context.Context) error { return s.db.PingContext(ctx) }

// ---------------------------------------------------------------------------
// Metadata, cursor and block hashes
// ---------------------------------------------------------------------------

// GetMeta returns a metadata value ("" when unset).
func (s *Store) GetMeta(ctx context.Context, key string) (string, error) {
	var v string
	err := s.db.QueryRowContext(ctx, `SELECT value FROM meta WHERE key = ?`, key).Scan(&v)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	return v, err
}

// SetMeta upserts a metadata value.
func (s *Store) SetMeta(ctx context.Context, key, value string) error {
	_, err := s.db.ExecContext(ctx,
		`INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`, key, value)
	return err
}

// RecordBlock stores the hash of an indexed block.
func (s *Store) RecordBlock(ctx context.Context, number uint64, hash string) error {
	_, err := s.db.ExecContext(ctx,
		`INSERT INTO blocks (number, hash) VALUES (?, ?) ON CONFLICT(number) DO UPDATE SET hash = excluded.hash`,
		number, hash)
	return err
}

// BlockHash returns the stored hash for a block ("" when unknown).
func (s *Store) BlockHash(ctx context.Context, number uint64) (string, error) {
	var h string
	err := s.db.QueryRowContext(ctx, `SELECT hash FROM blocks WHERE number = ?`, number).Scan(&h)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	return h, err
}

// RecordedBlock is a block number with the hash seen when it was indexed.
type RecordedBlock struct {
	Number uint64
	Hash   string
}

// RecordedBlocks returns recorded blocks at or below maxBlock, newest first.
func (s *Store) RecordedBlocks(ctx context.Context, maxBlock uint64, limit int) ([]RecordedBlock, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT number, hash FROM blocks WHERE number <= ? ORDER BY number DESC LIMIT ?`,
		maxBlock, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []RecordedBlock
	for rows.Next() {
		var b RecordedBlock
		if err := rows.Scan(&b.Number, &b.Hash); err != nil {
			return nil, err
		}
		out = append(out, b)
	}
	return out, rows.Err()
}

// Reset clears every indexed table. Used when the indexer detects a different
// deployment (e.g. a restarted local Hardhat node with fresh contracts).
func (s *Store) Reset(ctx context.Context) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for _, t := range append([]string{"events", "blocks", "report_cache", "meta"}, projectionTables...) {
		if _, err := tx.ExecContext(ctx, "DELETE FROM "+t); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// ---------------------------------------------------------------------------
// Ingestion
// ---------------------------------------------------------------------------

// IngestResult summarizes one ingestion batch.
type IngestResult struct {
	Inserted   int
	Duplicates int
	Removed    int
	Rebuilt    []string
}

// Ingest stores events idempotently and updates projections in one transaction.
//   - A new canonical event is inserted and applied to the projections.
//   - A repeated delivery (same dedup key) is ignored.
//   - A removed log marks the stored event non-canonical and rebuilds that LC.
//   - A previously removed event delivered again as canonical is restored.
func (s *Store) Ingest(ctx context.Context, events []domain.Event) (IngestResult, error) {
	var res IngestResult
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return res, err
	}
	defer tx.Rollback()

	rebuild := map[string]bool{}
	for _, ev := range events {
		payloadJSON, err := json.Marshal(ev.Payload)
		if err != nil {
			return res, fmt.Errorf("encode payload: %w", err)
		}
		key := ev.EventKey
		key.ContractAddress = strings.ToLower(key.ContractAddress)
		key.TxHash = strings.ToLower(key.TxHash)

		if ev.Removed {
			r, err := tx.ExecContext(ctx, `UPDATE events SET removed = 1
				WHERE chain_id = ? AND contract_address = ? AND tx_hash = ? AND log_index = ? AND removed = 0`,
				key.ChainID, key.ContractAddress, key.TxHash, key.LogIndex)
			if err != nil {
				return res, err
			}
			if n, _ := r.RowsAffected(); n > 0 {
				res.Removed++
				rebuild[ev.LCID] = true
			}
			continue
		}

		r, err := tx.ExecContext(ctx, `INSERT OR IGNORE INTO events
			(chain_id, contract_address, tx_hash, log_index, block_number, block_hash, tx_index, removed, lc_id, event_name, timestamp, payload)
			VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
			key.ChainID, key.ContractAddress, key.TxHash, key.LogIndex, ev.BlockNumber, strings.ToLower(ev.BlockHash),
			ev.TxIndex, ev.LCID, ev.Name, ev.Timestamp, string(payloadJSON))
		if err != nil {
			return res, err
		}
		if n, _ := r.RowsAffected(); n == 0 {
			// Duplicate delivery; restore it if it had been orphaned earlier.
			r2, err := tx.ExecContext(ctx, `UPDATE events SET removed = 0, block_number = ?, block_hash = ?
				WHERE chain_id = ? AND contract_address = ? AND tx_hash = ? AND log_index = ? AND removed = 1`,
				ev.BlockNumber, strings.ToLower(ev.BlockHash), key.ChainID, key.ContractAddress, key.TxHash, key.LogIndex)
			if err != nil {
				return res, err
			}
			if n2, _ := r2.RowsAffected(); n2 > 0 {
				rebuild[ev.LCID] = true
			}
			res.Duplicates++
			continue
		}
		res.Inserted++
		if rebuild[ev.LCID] {
			continue // the LC is rebuilt from scratch below
		}
		stored, err := decodePayload(payloadJSON)
		if err != nil {
			return res, err
		}
		ev.Payload = stored
		ev.EventKey = key
		if err := apply(ctx, tx, ev); err != nil {
			return res, fmt.Errorf("project %s: %w", ev.Name, err)
		}
	}

	for lcID := range rebuild {
		if err := rebuildLC(ctx, tx, lcID); err != nil {
			return res, fmt.Errorf("rebuild %s: %w", lcID, err)
		}
		res.Rebuilt = append(res.Rebuilt, lcID)
	}
	return res, tx.Commit()
}

// RemoveFromBlock marks every canonical event at or above block as removed and
// rebuilds the affected LCs. Used when the indexer detects a reorg or reset.
func (s *Store) RemoveFromBlock(ctx context.Context, block uint64) ([]string, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	rows, err := tx.QueryContext(ctx, `SELECT DISTINCT lc_id FROM events WHERE block_number >= ? AND removed = 0`, block)
	if err != nil {
		return nil, err
	}
	var affected []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return nil, err
		}
		affected = append(affected, id)
	}
	rows.Close()
	if _, err := tx.ExecContext(ctx, `UPDATE events SET removed = 1 WHERE block_number >= ?`, block); err != nil {
		return nil, err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM blocks WHERE number >= ?`, block); err != nil {
		return nil, err
	}
	for _, id := range affected {
		if err := rebuildLC(ctx, tx, id); err != nil {
			return nil, err
		}
	}
	return affected, tx.Commit()
}

// rebuildLC deletes one LC's projections and replays its canonical events.
func rebuildLC(ctx context.Context, tx *sql.Tx, lcID string) error {
	for _, t := range projectionTables {
		if _, err := tx.ExecContext(ctx, "DELETE FROM "+t+" WHERE lc_id = ?", lcID); err != nil {
			return err
		}
	}
	rows, err := tx.QueryContext(ctx, `SELECT chain_id, contract_address, tx_hash, log_index, block_number, block_hash,
		tx_index, event_name, timestamp, payload FROM events
		WHERE lc_id = ? AND removed = 0 ORDER BY block_number, tx_index, log_index`, lcID)
	if err != nil {
		return err
	}
	var events []domain.Event
	for rows.Next() {
		var ev domain.Event
		var payload string
		if err := rows.Scan(&ev.ChainID, &ev.ContractAddress, &ev.TxHash, &ev.LogIndex, &ev.BlockNumber,
			&ev.BlockHash, &ev.TxIndex, &ev.Name, &ev.Timestamp, &payload); err != nil {
			rows.Close()
			return err
		}
		ev.LCID = lcID
		if ev.Payload, err = decodePayload([]byte(payload)); err != nil {
			rows.Close()
			return err
		}
		events = append(events, ev)
	}
	rows.Close()
	for _, ev := range events {
		if err := apply(ctx, tx, ev); err != nil {
			return err
		}
	}
	return nil
}

func decodePayload(raw []byte) (map[string]any, error) {
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.UseNumber()
	var m map[string]any
	if err := dec.Decode(&m); err != nil {
		return nil, fmt.Errorf("decode payload: %w", err)
	}
	if m == nil {
		m = map[string]any{}
	}
	return m, nil
}

// ---------------------------------------------------------------------------
// Report cache
// ---------------------------------------------------------------------------

// CachedReport returns a previously verified report body.
func (s *Store) CachedReport(ctx context.Context, reportHash string) ([]byte, error) {
	var body []byte
	err := s.db.QueryRowContext(ctx, `SELECT body FROM report_cache WHERE report_hash = ?`, reportHash).Scan(&body)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	return body, err
}

// CacheReport stores a report whose hash has been verified.
func (s *Store) CacheReport(ctx context.Context, reportHash, uri string, body []byte) error {
	_, err := s.db.ExecContext(ctx, `INSERT OR REPLACE INTO report_cache (report_hash, report_uri, body, fetched_at)
		VALUES (?, ?, ?, ?)`, reportHash, uri, body, time.Now().Unix())
	return err
}

// Package indexer polls TradeChainLC logs and feeds them into the store.
//
// Polling eth_getLogs (instead of a websocket subscription) makes restarts
// trivial: the cursor lives in SQLite, so after a crash the indexer resumes at
// the next unindexed block and re-delivered logs are deduplicated by the store.
package indexer

import (
	"context"
	"fmt"
	"log/slog"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/ethereum/go-ethereum/common"

	"github.com/ewfx/codeiton26-uc03-t11/code/indexer/internal/chain"
	"github.com/ewfx/codeiton26-uc03-t11/code/indexer/internal/domain"
	"github.com/ewfx/codeiton26-uc03-t11/code/indexer/internal/store"
)

const (
	metaCursor      = "cursor_block"
	metaFingerprint = "deployment_fingerprint"
)

// Options configure one indexer instance.
type Options struct {
	Contract      common.Address
	StartBlock    uint64
	Fingerprint   string
	Confirmations uint64
	BatchSize     uint64
	PollInterval  time.Duration
}

// Status is reported on /api/indexer/status.
type Status struct {
	ChainID     int64     `json:"chain_id"`
	Contract    string    `json:"contract_address"`
	CursorBlock uint64    `json:"cursor_block"`
	HeadBlock   uint64    `json:"head_block"`
	LastError   string    `json:"last_error,omitempty"`
	LastSyncAt  time.Time `json:"last_sync_at"`
	Reorgs      int       `json:"reorgs_handled"`
}

// Indexer syncs one contract into the store.
type Indexer struct {
	client  chain.Client
	store   *store.Store
	decoder *chain.Decoder
	opts    Options
	log     *slog.Logger

	mu     sync.RWMutex
	status Status
}

// New prepares an indexer; Prepare must run before Sync.
func New(client chain.Client, st *store.Store, decoder *chain.Decoder, opts Options, log *slog.Logger) *Indexer {
	if opts.BatchSize == 0 {
		opts.BatchSize = 2000
	}
	return &Indexer{client: client, store: st, decoder: decoder, opts: opts, log: log,
		status: Status{Contract: strings.ToLower(opts.Contract.Hex())}}
}

// Status returns a snapshot of sync progress.
func (ix *Indexer) Status() Status {
	ix.mu.RLock()
	defer ix.mu.RUnlock()
	return ix.status
}

// Prepare resets the database when the deployment changed (e.g. the local
// Hardhat node restarted with fresh contracts), so stale LCs never mix in.
func (ix *Indexer) Prepare(ctx context.Context) error {
	stored, err := ix.store.GetMeta(ctx, metaFingerprint)
	if err != nil {
		return err
	}
	if stored != ix.opts.Fingerprint {
		if stored != "" {
			ix.log.Warn("deployment changed; resetting index", "old", stored, "new", ix.opts.Fingerprint)
		}
		if err := ix.store.Reset(ctx); err != nil {
			return err
		}
		if err := ix.store.SetMeta(ctx, metaFingerprint, ix.opts.Fingerprint); err != nil {
			return err
		}
	}
	chainID, err := ix.client.ChainID(ctx)
	if err != nil {
		return fmt.Errorf("chain id: %w", err)
	}
	ix.mu.Lock()
	ix.status.ChainID = chainID
	ix.mu.Unlock()
	return nil
}

// Run syncs until ctx is cancelled, retrying transient RPC errors.
func (ix *Indexer) Run(ctx context.Context) {
	ticker := time.NewTicker(ix.opts.PollInterval)
	defer ticker.Stop()
	for {
		if err := ix.Sync(ctx); err != nil && ctx.Err() == nil {
			ix.log.Error("sync failed", "err", err)
			ix.mu.Lock()
			ix.status.LastError = err.Error()
			ix.mu.Unlock()
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func (ix *Indexer) cursor(ctx context.Context) (uint64, bool, error) {
	v, err := ix.store.GetMeta(ctx, metaCursor)
	if err != nil || v == "" {
		return 0, false, err
	}
	n, err := strconv.ParseUint(v, 10, 64)
	return n, err == nil, err
}

// Sync indexes every confirmed block after the cursor.
func (ix *Indexer) Sync(ctx context.Context) error {
	head, err := ix.client.BlockNumber(ctx)
	if err != nil {
		return fmt.Errorf("block number: %w", err)
	}
	if head < ix.opts.Confirmations {
		return nil
	}
	safeHead := head - ix.opts.Confirmations

	cursor, hasCursor, err := ix.cursor(ctx)
	if err != nil {
		return err
	}
	if hasCursor {
		if cursor, err = ix.handleReorg(ctx, cursor, safeHead); err != nil {
			return err
		}
	}
	from := ix.opts.StartBlock
	if hasCursor && cursor+1 > from {
		from = cursor + 1
	}

	for from <= safeHead {
		to := min(from+ix.opts.BatchSize-1, safeHead)
		if err := ix.indexRange(ctx, from, to); err != nil {
			return err
		}
		from = to + 1
	}

	ix.mu.Lock()
	ix.status.HeadBlock = head
	if c, ok, _ := ix.cursor(ctx); ok {
		ix.status.CursorBlock = c
	}
	ix.status.LastSyncAt = time.Now().UTC()
	ix.status.LastError = ""
	ix.mu.Unlock()
	return nil
}

// handleReorg compares stored block hashes with the node. On mismatch it walks
// back to the last matching block, marks later events removed and rebuilds the
// affected LC projections. It returns the (possibly rewound) cursor.
func (ix *Indexer) handleReorg(ctx context.Context, cursor, safeHead uint64) (uint64, error) {
	fork := cursor + 1 // "no reorg"
	check := cursor
	if cursor > safeHead {
		// The chain got shorter: everything above the new head is gone.
		fork, check = safeHead+1, safeHead
	}
	// Walk recorded blocks newest-first until one still matches the node.
	recorded, err := ix.store.RecordedBlocks(ctx, check, 128)
	if err != nil {
		return cursor, err
	}
	for _, b := range recorded {
		actual, _, err := ix.client.BlockHeader(ctx, b.Number)
		if err != nil {
			return cursor, err
		}
		if strings.EqualFold(b.Hash, actual) {
			break
		}
		fork = b.Number
	}
	if fork > cursor {
		return cursor, nil
	}
	affected, err := ix.store.RemoveFromBlock(ctx, fork)
	if err != nil {
		return cursor, err
	}
	newCursor := uint64(0)
	if fork > 0 {
		newCursor = fork - 1
	}
	if err := ix.store.SetMeta(ctx, metaCursor, strconv.FormatUint(newCursor, 10)); err != nil {
		return cursor, err
	}
	ix.log.Warn("reorg detected; rolled back", "fork_block", fork, "affected_lcs", affected)
	ix.mu.Lock()
	ix.status.Reorgs++
	ix.mu.Unlock()
	return newCursor, nil
}

func (ix *Indexer) indexRange(ctx context.Context, from, to uint64) error {
	logs, err := ix.client.Logs(ctx, ix.opts.Contract, from, to)
	if err != nil {
		return fmt.Errorf("logs %d-%d: %w", from, to, err)
	}
	blockTimes := map[uint64]int64{}
	blockHashes := map[uint64]string{}
	events := make([]domain.Event, 0, len(logs))
	for _, l := range logs {
		if _, ok := blockTimes[l.BlockNumber]; !ok {
			hash, ts, err := ix.client.BlockHeader(ctx, l.BlockNumber)
			if err != nil {
				return err
			}
			blockTimes[l.BlockNumber], blockHashes[l.BlockNumber] = ts, hash
		}
		ev, ok, err := ix.decoder.Decode(l, blockTimes[l.BlockNumber])
		if err != nil {
			return err
		}
		if !ok {
			continue
		}
		if err := ix.enrich(ctx, &ev); err != nil {
			return err
		}
		events = append(events, ev)
	}
	if len(events) > 0 {
		res, err := ix.store.Ingest(ctx, events)
		if err != nil {
			return err
		}
		ix.log.Info("indexed", "from", from, "to", to, "inserted", res.Inserted, "duplicates", res.Duplicates)
	}
	// Remember hashes of blocks with events plus the range end for reorg checks.
	if _, ok := blockHashes[to]; !ok {
		hash, _, err := ix.client.BlockHeader(ctx, to)
		if err != nil {
			return err
		}
		blockHashes[to] = hash
	}
	for n, h := range blockHashes {
		if err := ix.store.RecordBlock(ctx, n, strings.ToLower(h)); err != nil {
			return err
		}
	}
	return ix.store.SetMeta(ctx, metaCursor, strconv.FormatUint(to, 10))
}

// enrich attaches vault data that the event itself does not carry: the full
// LC terms on creation and the document manifest (CIDs, hashes) on submission.
// Reads are pinned to the event's block so replays are consistent.
func (ix *Indexer) enrich(ctx context.Context, ev *domain.Event) error {
	switch ev.Name {
	case "LCCreated":
		terms, err := ix.client.LCTerms(ctx, ev.LCID, ev.BlockNumber)
		if err != nil {
			return fmt.Errorf("enrich terms %s: %w", ev.LCID, err)
		}
		ev.Payload["_terms"] = terms
	case "DocumentsSubmitted":
		version, _ := ev.Payload["submissionVersion"].(uint64)
		docs, err := ix.client.SubmissionDocuments(ctx, ev.LCID, version, ev.BlockNumber)
		if err != nil {
			return fmt.Errorf("enrich documents %s v%d: %w", ev.LCID, version, err)
		}
		ev.Payload["_documents"] = docs
	}
	return nil
}

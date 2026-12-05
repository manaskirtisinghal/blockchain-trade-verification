package indexer

import (
	"context"
	"io"
	"log/slog"
	"math/big"
	"path/filepath"
	"testing"
	"time"

	"github.com/ethereum/go-ethereum/accounts/abi"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core/types"
	"github.com/ethereum/go-ethereum/crypto"

	"github.com/ewfx/codeiton26-uc03-t11/code/indexer/internal/chain"
	"github.com/ewfx/codeiton26-uc03-t11/code/indexer/internal/store"
)

var (
	contract = common.HexToAddress("0x5fc8d32690cc91d4c39d9d3abcbd16989f875707")
	importer = common.HexToAddress("0x70997970c51812dc3a010c7d01b50e0d17dc79c8")
	token    = common.HexToAddress("0x5fbdb2315678afecb367f032d93f642f64180aa3")
)

// fakeChain serves pre-built logs and mutable block hashes.
type fakeChain struct {
	head   uint64
	hashes map[uint64]string
	logs   []types.Log
}

func (f *fakeChain) ChainID(context.Context) (int64, error)      { return 31337, nil }
func (f *fakeChain) BlockNumber(context.Context) (uint64, error) { return f.head, nil }
func (f *fakeChain) BlockHeader(_ context.Context, n uint64) (string, int64, error) {
	h, ok := f.hashes[n]
	if !ok {
		h = common.BigToHash(big.NewInt(int64(n))).Hex()
	}
	return h, 1_700_000_000 + int64(n), nil
}
func (f *fakeChain) Logs(_ context.Context, _ common.Address, from, to uint64) ([]types.Log, error) {
	var out []types.Log
	for _, l := range f.logs {
		if l.BlockNumber >= from && l.BlockNumber <= to {
			l.BlockHash = common.HexToHash(f.hashes[l.BlockNumber])
			out = append(out, l)
		}
	}
	return out, nil
}
func (f *fakeChain) LCTerms(context.Context, string, uint64) (map[string]any, error) {
	return map[string]any{"parties": map[string]any{"advisingBank": "0xadv"}}, nil
}
func (f *fakeChain) SubmissionDocuments(context.Context, string, uint64, uint64) ([]any, error) {
	return nil, nil
}

func packLog(t *testing.T, a abi.ABI, name string, block uint64, logIndex uint, topics []common.Hash, data ...any) types.Log {
	t.Helper()
	ev := a.Events[name]
	payload, err := ev.Inputs.NonIndexed().Pack(data...)
	if err != nil {
		t.Fatalf("pack %s: %v", name, err)
	}
	return types.Log{
		Address: contract, Topics: append([]common.Hash{ev.ID}, topics...), Data: payload,
		BlockNumber: block, TxHash: crypto.Keccak256Hash([]byte(name), big.NewInt(int64(block)).Bytes()), Index: logIndex,
	}
}

func transition(t *testing.T, a abi.ABI, lcID, action string, from, to uint8, block uint64) types.Log {
	return packLog(t, a, "LCLifecycleTransition", block, 1,
		[]common.Hash{crypto.Keccak256Hash([]byte(lcID)), common.BytesToHash(importer.Bytes())},
		lcID, action, from, to, uint8(1), uint64(1_700_000_000+block), "rationale "+action)
}

func setup(t *testing.T) (*Indexer, *store.Store, *fakeChain, abi.ABI) {
	t.Helper()
	st, err := store.Open(filepath.Join(t.TempDir(), "ix.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	dec, err := chain.NewDecoder(31337)
	if err != nil {
		t.Fatal(err)
	}
	fc := &fakeChain{hashes: map[uint64]string{}}
	for b := uint64(0); b <= 20; b++ {
		fc.hashes[b] = common.BigToHash(big.NewInt(int64(b) + 1000)).Hex()
	}
	ix := New(fc, st, dec, Options{Contract: contract, Fingerprint: "fp-1", PollInterval: time.Second},
		slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err := ix.Prepare(context.Background()); err != nil {
		t.Fatal(err)
	}
	return ix, st, fc, dec.ABI()
}

func TestSyncDecodesFundingAndIsIdempotent(t *testing.T) {
	ix, st, fc, a := setup(t)
	ctx := context.Background()
	lcID := "TC2600001"
	fc.logs = []types.Log{
		transition(t, a, lcID, "create", 0, 0, 2),
		transition(t, a, lcID, "issue", 0, 1, 3),
		packLog(t, a, "LCFunded", 4, 0,
			[]common.Hash{crypto.Keccak256Hash([]byte(lcID)), common.BytesToHash(importer.Bytes()), common.BytesToHash(token.Bytes())},
			lcID, big.NewInt(105_000_000_000), uint64(1_700_000_004)),
		transition(t, a, lcID, "fund", 1, 2, 4),
	}
	fc.head = 5
	if err := ix.Sync(ctx); err != nil {
		t.Fatal(err)
	}
	lc, err := st.GetLC(ctx, lcID)
	if err != nil {
		t.Fatal(err)
	}
	if lc.State != "FUNDED" || lc.EscrowUnits != "105000000000" {
		t.Fatalf("projection: state=%s escrow=%s", lc.State, lc.EscrowUnits)
	}
	hist, _ := st.History(ctx, lcID)
	if len(hist) != 3 || hist[2].ActorRole != "IMPORTER" || hist[2].Rationale != "rationale fund" {
		t.Fatalf("history: %+v", hist)
	}
	// Simulate an indexer restart that re-reads the same blocks.
	if err := st.SetMeta(ctx, metaCursor, "0"); err != nil {
		t.Fatal(err)
	}
	if err := ix.Sync(ctx); err != nil {
		t.Fatal(err)
	}
	stats, _ := st.GetStats(ctx)
	if stats.CanonicalEvents != 4 {
		t.Fatalf("events after replay = %d, want 4", stats.CanonicalEvents)
	}
	if got := ix.Status(); got.CursorBlock != 5 || got.ChainID != 31337 {
		t.Fatalf("status: %+v", got)
	}
}

func TestSyncRollsBackOrphanedBlocks(t *testing.T) {
	ix, st, fc, a := setup(t)
	ctx := context.Background()
	lcID := "TC2600002"
	fc.logs = []types.Log{
		transition(t, a, lcID, "create", 0, 0, 2),
		transition(t, a, lcID, "issue", 0, 1, 3),
	}
	fc.head = 3
	if err := ix.Sync(ctx); err != nil {
		t.Fatal(err)
	}
	if lc, _ := st.GetLC(ctx, lcID); lc.State != "ISSUED" {
		t.Fatalf("state before reorg = %s", lc.State)
	}
	// Block 3 is replaced by a fork that does not contain the issue event.
	fc.hashes[3] = common.HexToHash("0xdead").Hex()
	fc.logs = fc.logs[:1]
	if err := ix.Sync(ctx); err != nil {
		t.Fatal(err)
	}
	lc, _ := st.GetLC(ctx, lcID)
	if lc.State != "DRAFT" {
		t.Fatalf("state after reorg = %s, want DRAFT", lc.State)
	}
	if ix.Status().Reorgs != 1 {
		t.Fatalf("reorgs = %d", ix.Status().Reorgs)
	}
	audit, _ := st.AuditEvents(ctx, lcID)
	if len(audit) != 2 || !audit[1].Removed {
		t.Fatalf("audit should keep the orphaned event flagged removed: %+v", audit)
	}
}

func TestPrepareResetsOnNewDeployment(t *testing.T) {
	ix, st, fc, a := setup(t)
	ctx := context.Background()
	fc.logs = []types.Log{transition(t, a, "TC2600003", "create", 0, 0, 1)}
	fc.head = 1
	if err := ix.Sync(ctx); err != nil {
		t.Fatal(err)
	}
	ix.opts.Fingerprint = "fp-2"
	if err := ix.Prepare(ctx); err != nil {
		t.Fatal(err)
	}
	if _, err := st.GetLC(ctx, "TC2600003"); err != store.ErrNotFound {
		t.Fatalf("expected reset, got %v", err)
	}
}

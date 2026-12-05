package chain

import (
	"context"
	"fmt"
	"math/big"

	"github.com/ethereum/go-ethereum"
	"github.com/ethereum/go-ethereum/accounts/abi"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core/types"
	"github.com/ethereum/go-ethereum/ethclient"
)

// Client is the subset of node access the indexer needs. It is an interface
// so the indexer loop can be tested without a node.
type Client interface {
	ChainID(ctx context.Context) (int64, error)
	BlockNumber(ctx context.Context) (uint64, error)
	BlockHeader(ctx context.Context, number uint64) (hash string, timestamp int64, err error)
	Logs(ctx context.Context, contract common.Address, from, to uint64) ([]types.Log, error)
	// LCTerms and SubmissionDocuments read the vault at a block for enrichment.
	LCTerms(ctx context.Context, lcID string, block uint64) (map[string]any, error)
	SubmissionDocuments(ctx context.Context, lcID string, version uint64, block uint64) ([]any, error)
}

// RPCClient implements Client over JSON-RPC.
type RPCClient struct {
	eth   *ethclient.Client
	vault common.Address
	vabi  abi.ABI
}

// Dial connects to an RPC endpoint.
func Dial(ctx context.Context, url string, vault common.Address) (*RPCClient, error) {
	eth, err := ethclient.DialContext(ctx, url)
	if err != nil {
		return nil, err
	}
	vabi, err := LoadABI("TradeChainDocumentVault.json")
	if err != nil {
		return nil, err
	}
	return &RPCClient{eth: eth, vault: vault, vabi: vabi}, nil
}

// Close releases the connection.
func (c *RPCClient) Close() { c.eth.Close() }

func (c *RPCClient) ChainID(ctx context.Context) (int64, error) {
	id, err := c.eth.ChainID(ctx)
	if err != nil {
		return 0, err
	}
	return id.Int64(), nil
}

func (c *RPCClient) BlockNumber(ctx context.Context) (uint64, error) { return c.eth.BlockNumber(ctx) }

func (c *RPCClient) BlockHeader(ctx context.Context, number uint64) (string, int64, error) {
	h, err := c.eth.HeaderByNumber(ctx, new(big.Int).SetUint64(number))
	if err != nil {
		return "", 0, err
	}
	return h.Hash().Hex(), int64(h.Time), nil
}

func (c *RPCClient) Logs(ctx context.Context, contract common.Address, from, to uint64) ([]types.Log, error) {
	return c.eth.FilterLogs(ctx, ethereum.FilterQuery{
		FromBlock: new(big.Int).SetUint64(from),
		ToBlock:   new(big.Int).SetUint64(to),
		Addresses: []common.Address{contract},
	})
}

func (c *RPCClient) callVault(ctx context.Context, block uint64, method string, args ...any) ([]any, error) {
	data, err := c.vabi.Pack(method, args...)
	if err != nil {
		return nil, err
	}
	out, err := c.eth.CallContract(ctx, ethereum.CallMsg{To: &c.vault, Data: data}, new(big.Int).SetUint64(block))
	if err != nil {
		return nil, fmt.Errorf("vault.%s: %w", method, err)
	}
	return c.vabi.Unpack(method, out)
}

func (c *RPCClient) LCTerms(ctx context.Context, lcID string, block uint64) (map[string]any, error) {
	res, err := c.callVault(ctx, block, "getLCTerms", lcID)
	if err != nil || len(res) == 0 {
		return nil, err
	}
	m, _ := Normalize(res[0]).(map[string]any)
	return m, nil
}

func (c *RPCClient) SubmissionDocuments(ctx context.Context, lcID string, version, block uint64) ([]any, error) {
	res, err := c.callVault(ctx, block, "getSubmissionDocuments", lcID, uint32(version))
	if err != nil || len(res) == 0 {
		return nil, err
	}
	list, _ := Normalize(res[0]).([]any)
	return list, nil
}

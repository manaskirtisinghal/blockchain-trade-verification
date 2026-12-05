// Package chain talks to the EVM node: it decodes TradeChainLC logs and reads
// the document vault for enrichment. ABIs are synced from code/blockchain/abi.
package chain

import (
	"bytes"
	"embed"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"math/big"
	"reflect"
	"strings"

	"github.com/ethereum/go-ethereum/accounts/abi"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core/types"

	"github.com/ewfx/codeiton26-uc03-t11/code/indexer/internal/domain"
)

//go:embed abi/*.json
var abiFiles embed.FS

// LoadABI parses an embedded Hardhat-style ABI file ({"abi": [...]}).
func LoadABI(name string) (abi.ABI, error) {
	raw, err := abiFiles.ReadFile("abi/" + name)
	if err != nil {
		return abi.ABI{}, err
	}
	var wrapper struct {
		ABI json.RawMessage `json:"abi"`
	}
	if err := json.Unmarshal(raw, &wrapper); err != nil {
		return abi.ABI{}, fmt.Errorf("parse %s: %w", name, err)
	}
	return abi.JSON(bytes.NewReader(wrapper.ABI))
}

// Decoder turns raw TradeChainLC logs into domain events.
type Decoder struct {
	abi     abi.ABI
	chainID int64
}

// NewDecoder loads the TradeChainLC ABI.
func NewDecoder(chainID int64) (*Decoder, error) {
	a, err := LoadABI("TradeChainLC.json")
	if err != nil {
		return nil, err
	}
	return &Decoder{abi: a, chainID: chainID}, nil
}

// ABI exposes the parsed contract ABI (used by tests to build logs).
func (d *Decoder) ABI() abi.ABI { return d.abi }

// Decode converts a log. ok=false means the log is not a known TradeChain event.
// blockTime is used when the event carries no timestamp of its own.
func (d *Decoder) Decode(l types.Log, blockTime int64) (domain.Event, bool, error) {
	if len(l.Topics) == 0 {
		return domain.Event{}, false, nil
	}
	ev, err := d.abi.EventByID(l.Topics[0])
	if err != nil {
		return domain.Event{}, false, nil
	}
	values := map[string]any{}
	if err := d.abi.UnpackIntoMap(values, ev.Name, l.Data); err != nil {
		return domain.Event{}, false, fmt.Errorf("unpack %s: %w", ev.Name, err)
	}
	var indexed abi.Arguments
	for _, in := range ev.Inputs {
		if in.Indexed {
			indexed = append(indexed, in)
		}
	}
	if err := abi.ParseTopicsIntoMap(values, indexed, l.Topics[1:]); err != nil {
		return domain.Event{}, false, fmt.Errorf("topics %s: %w", ev.Name, err)
	}

	payload := map[string]any{}
	for k, v := range values {
		payload[k] = Normalize(v)
	}
	lcID, _ := payload["lcId"].(string)
	if lcID == "" {
		return domain.Event{}, false, nil // every TradeChain event carries lcId
	}
	ts := blockTime
	for _, key := range []string{"timestamp", "issuedAt", "advisedAt", "fundedAt", "submittedAt", "attestedAt",
		"startedAt", "verifiedAt", "approvedAt", "disputedAt", "proposedAt", "consentedAt", "executedAt",
		"settledAt", "expiredAt"} {
		if v, ok := payload[key].(uint64); ok && v > 0 {
			ts = int64(v)
			break
		}
	}
	return domain.Event{
		EventKey: domain.EventKey{
			ChainID:         d.chainID,
			ContractAddress: strings.ToLower(l.Address.Hex()),
			TxHash:          strings.ToLower(l.TxHash.Hex()),
			LogIndex:        l.Index,
		},
		BlockNumber: l.BlockNumber,
		BlockHash:   strings.ToLower(l.BlockHash.Hex()),
		TxIndex:     l.TxIndex,
		Removed:     l.Removed,
		LCID:        lcID,
		Name:        ev.Name,
		Timestamp:   ts,
		Payload:     payload,
	}, true, nil
}

// Normalize converts ABI-decoded Go values into JSON-safe values: big integers
// become decimal strings (no float precision loss), addresses lowercase hex,
// fixed bytes 0x-hex, structs maps keyed by their ABI component names.
func Normalize(v any) any {
	switch t := v.(type) {
	case nil:
		return nil
	case *big.Int:
		return t.String()
	case common.Address:
		return strings.ToLower(t.Hex())
	case common.Hash:
		return strings.ToLower(t.Hex())
	case [32]byte:
		return "0x" + hex.EncodeToString(t[:])
	case []byte:
		return "0x" + hex.EncodeToString(t)
	case string, bool:
		return t
	case uint8:
		return uint64(t)
	case uint16:
		return uint64(t)
	case uint32:
		return uint64(t)
	case uint64:
		return t
	case int8, int16, int32, int64, int:
		return reflect.ValueOf(t).Int()
	}
	rv := reflect.ValueOf(v)
	switch rv.Kind() {
	case reflect.Slice, reflect.Array:
		out := make([]any, rv.Len())
		for i := range out {
			out[i] = Normalize(rv.Index(i).Interface())
		}
		return out
	case reflect.Struct:
		out := map[string]any{}
		rt := rv.Type()
		for i := 0; i < rt.NumField(); i++ {
			f := rt.Field(i)
			if !f.IsExported() {
				continue
			}
			name := strings.Split(f.Tag.Get("json"), ",")[0]
			if name == "" {
				name = strings.ToLower(f.Name[:1]) + f.Name[1:]
			}
			out[name] = Normalize(rv.Field(i).Interface())
		}
		return out
	case reflect.Pointer:
		if rv.IsNil() {
			return nil
		}
		return Normalize(rv.Elem().Interface())
	}
	return fmt.Sprint(v)
}

// EventNames lists decodable events (for diagnostics).
func (d *Decoder) EventNames() []string {
	names := make([]string, 0, len(d.abi.Events))
	for name := range d.abi.Events {
		names = append(names, name)
	}
	return names
}

// Ensure domain enums agree with the ABI version (cheap compile-time anchor).
var _ = domain.LCStates

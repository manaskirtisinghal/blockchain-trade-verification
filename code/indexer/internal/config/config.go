// Package config loads indexer settings from environment variables and the
// shared deployment manifest written by code/blockchain/scripts/deploy.ts.
package config

import (
	"encoding/json"
	"fmt"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/ethereum/go-ethereum/common"
)

// Config holds runtime settings.
type Config struct {
	RPCURL         string
	DeploymentFile string
	DBPath         string
	HTTPAddr       string
	IPFSGatewayURL string
	PollInterval   time.Duration
	Confirmations  uint64
	BatchSize      uint64
	CORSOrigins    []string
	// Optional explicit overrides of the manifest values.
	LCAddress    string
	VaultAddress string
}

// Load reads the environment, applying safe local defaults.
func Load() (Config, error) {
	c := Config{
		RPCURL:         env("RPC_URL", "http://127.0.0.1:8545"),
		DeploymentFile: env("DEPLOYMENT_FILE", "../blockchain/deployments/localhost.json"),
		DBPath:         env("DB_PATH", "data/indexer.db"),
		HTTPAddr:       env("HTTP_ADDR", "0.0.0.0:8081"),
		IPFSGatewayURL: strings.TrimRight(env("IPFS_GATEWAY_URL", "http://127.0.0.1:8080"), "/"),
		LCAddress:      os.Getenv("TRADECHAIN_LC_ADDRESS"),
		VaultAddress:   os.Getenv("TRADECHAIN_DOCUMENT_VAULT_ADDRESS"),
	}
	var err error
	if c.PollInterval, err = time.ParseDuration(env("POLL_INTERVAL", "2s")); err != nil || c.PollInterval <= 0 {
		return c, fmt.Errorf("POLL_INTERVAL must be a positive duration")
	}
	if c.Confirmations, err = strconv.ParseUint(env("CONFIRMATIONS", "0"), 10, 64); err != nil {
		return c, fmt.Errorf("CONFIRMATIONS must be a non-negative integer")
	}
	if c.BatchSize, err = strconv.ParseUint(env("BATCH_SIZE", "2000"), 10, 64); err != nil || c.BatchSize == 0 {
		return c, fmt.Errorf("BATCH_SIZE must be a positive integer")
	}
	for _, o := range strings.Split(env("CORS_ORIGINS", "*"), ",") {
		if o = strings.TrimSpace(o); o != "" {
			c.CORSOrigins = append(c.CORSOrigins, o)
		}
	}
	for _, a := range []string{c.LCAddress, c.VaultAddress} {
		if a != "" && !common.IsHexAddress(a) {
			return c, fmt.Errorf("invalid contract address override %q", a)
		}
	}
	return c, nil
}

func env(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

// Deployment mirrors the manifest written by scripts/deploy.ts.
type Deployment struct {
	Network         string `json:"network"`
	ChainID         int64  `json:"chainId"`
	DeployedAtBlock uint64 `json:"deployedAtBlock"`
	DeployedAtISO   string `json:"deployedAtIso"`
	TokenDecimals   int    `json:"tokenDecimals"`
	Contracts       struct {
		TradeChainLC            string            `json:"TradeChainLC"`
		TradeChainDocumentVault string            `json:"TradeChainDocumentVault"`
		TradeChainRegistry      string            `json:"TradeChainRegistry"`
		Tokens                  map[string]string `json:"tokens"`
	} `json:"contracts"`
	Actors map[string]string `json:"actors"`
}

// Fingerprint identifies one deployment; a change means a fresh chain/contract set.
func (d Deployment) Fingerprint() string {
	return strings.ToLower(fmt.Sprintf("%d:%s:%s:%d", d.ChainID, d.Contracts.TradeChainLC, d.DeployedAtISO, d.DeployedAtBlock))
}

// LoadDeployment reads and validates the manifest, applying env overrides.
func (c Config) LoadDeployment() (Deployment, error) {
	var d Deployment
	raw, err := os.ReadFile(c.DeploymentFile)
	if err != nil {
		return d, fmt.Errorf("read deployment manifest: %w", err)
	}
	if err := json.Unmarshal(raw, &d); err != nil {
		return d, fmt.Errorf("parse deployment manifest: %w", err)
	}
	if c.LCAddress != "" {
		d.Contracts.TradeChainLC = c.LCAddress
	}
	if c.VaultAddress != "" {
		d.Contracts.TradeChainDocumentVault = c.VaultAddress
	}
	if !common.IsHexAddress(d.Contracts.TradeChainLC) || !common.IsHexAddress(d.Contracts.TradeChainDocumentVault) {
		return d, fmt.Errorf("deployment manifest is missing TradeChainLC/TradeChainDocumentVault addresses")
	}
	return d, nil
}

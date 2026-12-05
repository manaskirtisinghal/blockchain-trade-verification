// Command indexer indexes TradeChainLC events into SQLite and serves the REST API.
package main

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"github.com/ethereum/go-ethereum/common"
	"github.com/gin-gonic/gin"

	"github.com/ewfx/codeiton26-uc03-t11/code/indexer/internal/chain"
	"github.com/ewfx/codeiton26-uc03-t11/code/indexer/internal/config"
	"github.com/ewfx/codeiton26-uc03-t11/code/indexer/internal/httpapi"
	"github.com/ewfx/codeiton26-uc03-t11/code/indexer/internal/indexer"
	"github.com/ewfx/codeiton26-uc03-t11/code/indexer/internal/reports"
	"github.com/ewfx/codeiton26-uc03-t11/code/indexer/internal/store"
)

func main() {
	log := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	if err := run(log); err != nil {
		log.Error("indexer stopped", "err", err)
		os.Exit(1)
	}
}

func run(log *slog.Logger) error {
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	sigCtx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	ctx, cancel := context.WithCancelCause(sigCtx)
	defer cancel(nil)

	// The chain container publishes the manifest after deploying; wait for it.
	deployment, err := waitForDeployment(ctx, cfg, log)
	if err != nil {
		return err
	}
	if dir := filepath.Dir(cfg.DBPath); dir != "." {
		if err := os.MkdirAll(dir, 0o750); err != nil {
			return err
		}
	}
	st, err := store.Open(cfg.DBPath)
	if err != nil {
		return err
	}
	defer st.Close()

	client, err := chain.Dial(ctx, cfg.RPCURL, common.HexToAddress(deployment.Contracts.TradeChainDocumentVault))
	if err != nil {
		return err
	}
	defer client.Close()
	chainID, err := client.ChainID(ctx)
	if err != nil {
		return err
	}
	decoder, err := chain.NewDecoder(chainID)
	if err != nil {
		return err
	}
	ix := indexer.New(client, st, decoder, indexer.Options{
		Contract:      common.HexToAddress(deployment.Contracts.TradeChainLC),
		StartBlock:    0,
		Fingerprint:   deployment.Fingerprint(),
		Confirmations: cfg.Confirmations,
		BatchSize:     cfg.BatchSize,
		PollInterval:  cfg.PollInterval,
	}, log)
	if err := ix.Prepare(ctx); err != nil {
		return err
	}
	go ix.Run(ctx)
	go watchDeployment(ctx, cancel, cfg, deployment.Fingerprint(), log)

	gin.SetMode(gin.ReleaseMode)
	router := httpapi.NewRouter(httpapi.Deps{
		Store:       st,
		Reports:     reports.NewFetcher(cfg.IPFSGatewayURL),
		Status:      ix.Status,
		Deployment:  func() any { return deployment },
		CORSOrigins: cfg.CORSOrigins,
	})
	srv := &http.Server{Addr: cfg.HTTPAddr, Handler: router, ReadHeaderTimeout: 5 * time.Second}
	go func() {
		<-ctx.Done()
		shutdown, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = srv.Shutdown(shutdown)
	}()
	log.Info("indexer API listening", "addr", cfg.HTTPAddr, "contract", deployment.Contracts.TradeChainLC, "chain_id", chainID)
	if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	if cause := context.Cause(ctx); errors.Is(cause, errDeploymentChanged) {
		return cause // non-zero exit: the supervisor restarts us and Prepare resets the database
	}
	return nil
}

var errDeploymentChanged = errors.New("deployment manifest changed; restart to re-index the new deployment")

// watchDeployment stops the indexer when the chain is redeployed (e.g. the
// local chain container restarted), instead of indexing a stale contract.
func watchDeployment(ctx context.Context, cancel context.CancelCauseFunc, cfg config.Config, fingerprint string,
	log *slog.Logger) {
	ticker := time.NewTicker(5 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			d, err := cfg.LoadDeployment()
			if err != nil {
				continue // the manifest is briefly absent while the chain redeploys
			}
			if d.Fingerprint() != fingerprint {
				log.Warn("deployment changed", "old", fingerprint, "new", d.Fingerprint())
				cancel(errDeploymentChanged)
				return
			}
		}
	}
}

func waitForDeployment(ctx context.Context, cfg config.Config, log *slog.Logger) (config.Deployment, error) {
	for {
		d, err := cfg.LoadDeployment()
		if err == nil {
			return d, nil
		}
		log.Info("waiting for deployment manifest", "file", cfg.DeploymentFile, "reason", err.Error())
		select {
		case <-ctx.Done():
			return d, ctx.Err()
		case <-time.After(2 * time.Second):
		}
	}
}

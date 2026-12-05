// Package reports retrieves off-chain verification reports from IPFS and
// verifies them against the reportHash recorded on-chain.
package reports

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"strings"
	"time"
)

// MaxReportBytes bounds the size of a fetched report.
const MaxReportBytes = 5 << 20

var (
	// ErrHashMismatch means the stored content does not match the on-chain hash.
	ErrHashMismatch = errors.New("report content does not match on-chain reportHash")
	// ErrUnsupportedURI means the report URI is not an ipfs:// reference.
	ErrUnsupportedURI = errors.New("unsupported report URI")

	cidPattern = regexp.MustCompile(`^[A-Za-z0-9]{10,128}$`)
)

// Fetcher downloads reports through an IPFS HTTP gateway.
type Fetcher struct {
	gateway string
	http    *http.Client
}

// NewFetcher creates a fetcher for a gateway such as http://ipfs:8080.
func NewFetcher(gateway string) *Fetcher {
	return &Fetcher{gateway: strings.TrimRight(gateway, "/"), http: &http.Client{Timeout: 15 * time.Second}}
}

// Fetch downloads uri and returns its bytes only if sha256(bytes) equals expectedHex.
func (f *Fetcher) Fetch(ctx context.Context, uri, expectedHex string) ([]byte, error) {
	rest, ok := strings.CutPrefix(uri, "ipfs://")
	if !ok {
		return nil, ErrUnsupportedURI
	}
	cid, path, _ := strings.Cut(rest, "/")
	if !cidPattern.MatchString(cid) || strings.Contains(path, "..") {
		return nil, ErrUnsupportedURI
	}
	target := f.gateway + "/ipfs/" + cid
	if path != "" {
		target += "/" + path
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, target, nil)
	if err != nil {
		return nil, err
	}
	resp, err := f.http.Do(req)
	if err != nil {
		return nil, fmt.Errorf("ipfs gateway: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("ipfs gateway returned %d", resp.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, MaxReportBytes+1))
	if err != nil {
		return nil, err
	}
	if len(body) > MaxReportBytes {
		return nil, fmt.Errorf("report exceeds %d bytes", MaxReportBytes)
	}
	if !HashMatches(body, expectedHex) {
		return nil, ErrHashMismatch
	}
	return body, nil
}

// HashMatches compares sha256(body) with a hex digest (with or without 0x).
func HashMatches(body []byte, expectedHex string) bool {
	sum := sha256.Sum256(body)
	return strings.EqualFold(hex.EncodeToString(sum[:]), strings.TrimPrefix(strings.ToLower(expectedHex), "0x"))
}

package store

// schema is idempotent. Indexes target the API's access paths: LC lookups by
// state/party, per-LC ordered history, documents by version and by hash
// (duplicate detection), verifications by version.
const schema = `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Append-only audit log of every decoded contract event.
CREATE TABLE IF NOT EXISTS events (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  chain_id         INTEGER NOT NULL,
  contract_address TEXT    NOT NULL,
  tx_hash          TEXT    NOT NULL,
  log_index        INTEGER NOT NULL,
  block_number     INTEGER NOT NULL,
  block_hash       TEXT    NOT NULL,
  tx_index         INTEGER NOT NULL,
  removed          INTEGER NOT NULL DEFAULT 0,
  lc_id            TEXT    NOT NULL,
  event_name       TEXT    NOT NULL,
  timestamp        INTEGER NOT NULL,
  payload          TEXT    NOT NULL,
  UNIQUE (chain_id, contract_address, tx_hash, log_index)
);
CREATE INDEX IF NOT EXISTS idx_events_lc_order ON events (lc_id, removed, block_number, log_index);
CREATE INDEX IF NOT EXISTS idx_events_block ON events (block_number);

CREATE TABLE IF NOT EXISTS lcs (
  lc_id                   TEXT PRIMARY KEY,
  state                   TEXT NOT NULL,
  importer                TEXT NOT NULL DEFAULT '',
  exporter                TEXT NOT NULL DEFAULT '',
  issuing_bank            TEXT NOT NULL DEFAULT '',
  advising_bank           TEXT NOT NULL DEFAULT '',
  currency                TEXT NOT NULL DEFAULT '',
  settlement_token        TEXT NOT NULL DEFAULT '',
  amount_units            TEXT NOT NULL DEFAULT '0',
  maximum_claim_units     TEXT NOT NULL DEFAULT '0',
  deposited_units         TEXT NOT NULL DEFAULT '0',
  escrow_units            TEXT NOT NULL DEFAULT '0',
  approved_payout_units   TEXT NOT NULL DEFAULT '0',
  exporter_released_units TEXT NOT NULL DEFAULT '0',
  importer_refunded_units TEXT NOT NULL DEFAULT '0',
  expiry_timestamp        INTEGER NOT NULL DEFAULT 0,
  advised                 INTEGER NOT NULL DEFAULT 0,
  current_version         INTEGER NOT NULL DEFAULT 0,
  verification_outcome    TEXT NOT NULL DEFAULT 'NONE',
  dispute_count           INTEGER NOT NULL DEFAULT 0,
  amendment_count         INTEGER NOT NULL DEFAULT 0,
  created_at              INTEGER NOT NULL DEFAULT 0,
  updated_at              INTEGER NOT NULL DEFAULT 0,
  terms                   TEXT
);
CREATE INDEX IF NOT EXISTS idx_lcs_state ON lcs (state);
CREATE INDEX IF NOT EXISTS idx_lcs_importer ON lcs (importer);
CREATE INDEX IF NOT EXISTS idx_lcs_exporter ON lcs (exporter);
CREATE INDEX IF NOT EXISTS idx_lcs_issuing ON lcs (issuing_bank);
CREATE INDEX IF NOT EXISTS idx_lcs_advising ON lcs (advising_bank);
CREATE INDEX IF NOT EXISTS idx_lcs_updated ON lcs (updated_at DESC);

CREATE TABLE IF NOT EXISTS transitions (
  lc_id        TEXT NOT NULL,
  action       TEXT NOT NULL,
  from_state   TEXT NOT NULL,
  to_state     TEXT NOT NULL,
  actor        TEXT NOT NULL,
  actor_role   TEXT NOT NULL,
  timestamp    INTEGER NOT NULL,
  rationale    TEXT NOT NULL,
  tx_hash      TEXT NOT NULL,
  block_number INTEGER NOT NULL,
  log_index    INTEGER NOT NULL,
  PRIMARY KEY (tx_hash, log_index)
);
CREATE INDEX IF NOT EXISTS idx_transitions_lc ON transitions (lc_id, block_number, log_index);

CREATE TABLE IF NOT EXISTS documents (
  lc_id              TEXT NOT NULL,
  submission_version INTEGER NOT NULL,
  document_id        TEXT NOT NULL,
  document_type      TEXT NOT NULL,
  storage_uri        TEXT NOT NULL,
  cid                TEXT NOT NULL,
  mime_type          TEXT NOT NULL,
  sha256             TEXT NOT NULL,
  width_px           INTEGER NOT NULL,
  height_px          INTEGER NOT NULL,
  submitted_by       TEXT NOT NULL,
  submitted_at       INTEGER NOT NULL,
  bundle_hash        TEXT NOT NULL,
  tx_hash            TEXT NOT NULL,
  position           INTEGER NOT NULL,
  PRIMARY KEY (lc_id, submission_version, position)
);
CREATE INDEX IF NOT EXISTS idx_documents_sha ON documents (sha256);
CREATE INDEX IF NOT EXISTS idx_documents_cid ON documents (cid);

CREATE TABLE IF NOT EXISTS verifications (
  lc_id               TEXT NOT NULL,
  submission_version  INTEGER NOT NULL,
  bundle_hash         TEXT NOT NULL,
  outcome             TEXT NOT NULL,
  invoice_claim_units TEXT NOT NULL,
  discrepancy_codes   TEXT NOT NULL,
  report_hash         TEXT NOT NULL,
  report_uri          TEXT NOT NULL,
  ai_summary_hash     TEXT NOT NULL,
  ai_confidence_bps   INTEGER NOT NULL,
  verifier            TEXT NOT NULL,
  verified_at         INTEGER NOT NULL,
  tx_hash             TEXT NOT NULL,
  PRIMARY KEY (lc_id, submission_version, tx_hash)
);
CREATE INDEX IF NOT EXISTS idx_verifications_lc ON verifications (lc_id, submission_version, verified_at);

CREATE TABLE IF NOT EXISTS disputes (
  lc_id              TEXT NOT NULL,
  submission_version INTEGER NOT NULL,
  dispute_index      INTEGER NOT NULL,
  discrepancy_codes  TEXT NOT NULL,
  rationale          TEXT NOT NULL,
  disputed_by        TEXT NOT NULL,
  disputed_at        INTEGER NOT NULL,
  tx_hash            TEXT NOT NULL,
  PRIMARY KEY (lc_id, dispute_index)
);

CREATE TABLE IF NOT EXISTS amendments (
  lc_id              TEXT NOT NULL,
  amendment_id       INTEGER NOT NULL,
  proposed_by        TEXT NOT NULL DEFAULT '',
  rationale          TEXT NOT NULL DEFAULT '',
  importer_consented INTEGER NOT NULL DEFAULT 0,
  exporter_consented INTEGER NOT NULL DEFAULT 0,
  executed           INTEGER NOT NULL DEFAULT 0,
  proposed_at        INTEGER NOT NULL DEFAULT 0,
  executed_at        INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (lc_id, amendment_id)
);

-- Verified copies of off-chain reports (sha256 matched the on-chain reportHash).
CREATE TABLE IF NOT EXISTS report_cache (
  report_hash TEXT PRIMARY KEY,
  report_uri  TEXT NOT NULL,
  body        BLOB NOT NULL,
  fetched_at  INTEGER NOT NULL
);

-- Block hashes seen while indexing, used to detect reorgs/chain resets.
CREATE TABLE IF NOT EXISTS blocks (
  number INTEGER PRIMARY KEY,
  hash   TEXT NOT NULL
);
`

// projectionTables are derived purely from canonical events and can be rebuilt.
var projectionTables = []string{"lcs", "transitions", "documents", "verifications", "disputes", "amendments"}

# TradeChain — Blockchain Layer (Team Arthorithm · UC03)

Decentralized Letter of Credit (LC) smart contract suite built with **Solidity 0.8.39**, **Hardhat 3**, **viem**, **Node.js native test runner (`node:test`)**, and **OpenZeppelin Contracts v5**.

Verified against all 16 official hackathon lifecycle fixtures (`LIFE-001` through `LIFE-016`), the UC03 field schemas (`case_input.schema.json`, `verification_output.schema.json`), and the Go indexer event specifications (`lifecycle-event-template.json`, `indexer_events.jsonl`).

---

## 1. Folder Structure

```text
code/blockchain/
├── abi/                                    # Committed ABIs & enum/role constants for Go, Python & Frontend
│   ├── TradeChainLC.json                   # Enriched with all custom errors for full revert decoding
│   ├── TradeChainDocumentVault.json
│   ├── TradeChainRegistry.json
│   ├── TradeStablecoin.json
│   └── constants.json                      # Canonical LCState, ActorRole, DocumentType & RoleHashes
├── contracts/
│   ├── TradeChainLC.sol                    # Unified LC state machine, escrow vault & audit event emitter
│   ├── TradeChainDocumentVault.sol         # Versioned document manifests, AI verifications, disputes & amendments
│   ├── TradeChainRegistry.sol              # 5-role AccessControl, 6-decimal currency registry & emergency pause
│   ├── TradeStablecoin.sol                 # 6-decimal mock trade currency ERC-20 (mUSD, mEUR, mGBP)
│   ├── Counter.sol / Counter.t.sol         # Preserved starter contracts
│   ├── interfaces/
│   │   ├── ITradeChainLC.sol
│   │   └── ITradeChainRegistry.sol
│   ├── libraries/
│   │   ├── TradeChainTypes.sol             # Structs & enums mapped 1-to-1 to Docs/Data schemas
│   │   └── TradeChainErrors.sol            # Custom errors mapped to LIFE-001..016 error codes
│   └── test/
│       └── MaliciousReentrantToken.sol     # Test-only reentrancy attack token
├── deployments/
│   ├── default.json                        # Latest simulated deployment manifest
│   └── localhost.example.json              # Deterministic Hardhat local node (31337) addresses
├── ignition/modules/
│   ├── Counter.ts
│   └── TradeChain.ts                       # Hardhat Ignition deployment module
├── integration/
│   └── viemClientExample.ts                # Ready-to-use viem client bindings & unit converters
├── scripts/
│   ├── deploy.ts                           # Deploys contracts, registers currencies, grants roles & seeds balances
│   ├── demo-flow.ts                        # Runs Happy Path + TRN-003 Dispute/Amendment/Resubmission demo
│   └── export-abi.ts                       # Exports clean ABIs to code/blockchain/abi/
├── test/
│   ├── helpers/setupTradeChain.ts
│   ├── TradeChain.roles-lifecycle.test.ts  # RBAC, currencies, pause, LC creation & consented amendments
│   ├── TradeChain.escrow-docs-verify.test.ts # Escrow, document versions, AI separation, disputes & reentrancy
│   ├── TradeChain.fixtures-indexer.test.ts # Executes all 16 official LIFE-001..016 dataset traces + indexer checks
│   └── TradeChain.deployment.test.ts       # Ignition deployment & exported ABI verification
├── .env.example
├── hardhat.config.ts
└── package.json
```

---

## 2. Smart Contract Architecture & Responsibilities

All deployed contracts stay comfortably within the 24,576-byte EIP-170 contract code size limit while exposing **`TradeChainLC`** as the single write entry-point and single event-emission address:

1. **`TradeChainLC.sol` (~24.4 KB)**
   - **Single Write & Event Facade:** All participant and service actions (`createLC`, `issueLC`, `adviseLC`, `fundLC`, `submitDocuments`, `attestDocumentPresentation`, `beginReview`, `recordVerification`, `approveLC`, `disputeLC`, `proposeAmendment`, `consentAmendment`, `executeAmendment`, `settleLC`, `expireLC`) execute here and emit events from this single contract address.
   - **Conditional Escrow Vault:** Uses OpenZeppelin `ReentrancyGuard`, `SafeERC20`, and strict Checks-Effects-Interactions (CEI) to lock `maximumClaimUnits`, release `approvedPayoutUnits` to the verified beneficiary, refund residual tolerance balances to the importer, and return unreleased escrow strictly after expiry.
   - **Read Summary:** `getLCOverview`, `getEscrowStatus`, `getAllLCIds`, `getLCCount`, `lcExists`, `calculateMaximumClaimUnits`.

2. **`TradeChainDocumentVault.sol` (~16.3 KB)**
   - **Authorized Data Store:** Write-restricted (`onlyController`) to `TradeChainLC`. Stores full `Docs/Data` LC trade terms, append-only versioned `SubmittedDocument[]` manifests, deterministic `bundleHash`es, Advising Bank presentation attestations, `VerificationRecord`s, `DisputeRecord`s, and `AmendmentRecord`s.
   - **Direct Read Queries (by `string lcId`):** `getLCTerms(lcId)`, `getSubmission(lcId, version)`, `getSubmissionDocuments(lcId, version)`, `checkDocumentCompleteness(lcId, version)`, `getVerification(lcId, version)`, `getActiveVerification(lcId)`, `getDisputes(lcId)`, `getAmendmentCount(lcId)`, `getAmendment(lcId, amendmentId)`.

3. **`TradeChainRegistry.sol` (~3.8 KB)**
   - **Role-Based Access Control (`AccessControl`):** Manages the 4 business roles (`IMPORTER_ROLE`, `EXPORTER_ROLE`, `ISSUING_BANK_ROLE`, `ADVISING_BANK_ROLE`) plus the separate `VERIFIER_ROLE` service identity and `DEFAULT_ADMIN_ROLE`.
   - **Currency Registry:** Maps `"USD"`, `"EUR"`, and `"GBP"` to verified 6-decimal ERC-20 settlement tokens (`decimals() == 6` enforced on registration).
   - **System Pause (`Pausable`):** Emergency `pause()` / `unpause()` circuit breaker respected across `TradeChainLC`.

4. **`TradeStablecoin.sol` (~3.3 KB)**
   - **6-Decimal Settlement Token (`ERC20` + `AccessControl`):** Implements `mUSD`, `mEUR`, and `mGBP` with `decimals() = 6` per `FAQ.md` Q34 (`105,000.00` = `105_000_000_000`), authorized `MINTER_ROLE` minting, and an optional local-chain `claimDemoFunds` faucet controlled by `faucetEnabled`.

---

## 3. LC Lifecycle & Role-Permission Matrix

### Lifecycle State Machine (`LCState`)

```text
  [DRAFT] ──(issueLC: Issuing Bank)──► [ISSUED] ──(fundLC: Importer)──► [FUNDED]
     │                                    │                                │
     │                                    │                         (submitDocuments:
     │                                    │                             Exporter)
     │                                    │                                ▼
     │                                    │                     [DOCUMENTS_SUBMITTED]
     │                                    │                                │
     │                                    │                     (beginReview: Issuing Bank)
     │                                    │                                ▼
     │                                    │                        [UNDER_REVIEW] ◄──(recordVerification: Verifier
     │                                    │                          │        │        keeps state UNDER_REVIEW)
     │                                    │             (approveLC:  │        │ (disputeLC:
     │                                    │             Issuing Bank,│        │  Issuing Bank)
     │                                    │             needs PASS)  ▼        ▼
     │                                    │                     [APPROVED] [DISPUTED] ──(propose/consent/executeAmendment
     │                                    │                          │        │          + submitDocuments V+1)
     │                                    │              (settleLC:  │        └───────────────► [DOCUMENTS_SUBMITTED]
     │                                    │             Issuing Bank)▼
     │                                    │                      [SETTLED] (Terminal: atomic exporter payout + residual refund)
     │                                    │
     └────────────────────┴───────────────┴───(expireLC after block.timestamp > expiryTimestamp
                                               from DRAFT/ISSUED/FUNDED/DOCUMENTS_SUBMITTED/UNDER_REVIEW/DISPUTED)
                                                                       ▼
                                                                   [EXPIRED] (Terminal: refunds unreleased escrow to importer)
```

### Role-Permission Mapping

Every LC action checks **both** global role membership in `TradeChainRegistry` **and** per-LC counterparty wallet assignment (`lc.importer`, `lc.exporter`, `lc.issuingBank`, `lc.advisingBank`):

| Function | `IMPORTER` | `EXPORTER` | `ISSUING_BANK` | `ADVISING_BANK` | `VERIFIER` | Valid LC State(s) |
|---|:---:|:---:|:---:|:---:|:---:|---|
| `createLC` | Assigned | - | Assigned | - | - | New `lcId` -> `DRAFT` |
| `issueLC` | - | - | Assigned | - | - | `DRAFT -> ISSUED` |
| `adviseLC` | - | - | - | Assigned | - | `ISSUED` or `FUNDED` (once) |
| `fundLC` | Assigned | - | - | - | - | `ISSUED -> FUNDED` |
| `submitDocuments` | - | Assigned | - | - | - | `FUNDED` or `DISPUTED -> DOCUMENTS_SUBMITTED` |
| `attestDocumentPresentation` | - | - | - | Assigned | - | `DOCUMENTS_SUBMITTED` or `UNDER_REVIEW` |
| `beginReview` | - | - | Assigned | - | - | `DOCUMENTS_SUBMITTED -> UNDER_REVIEW` |
| `recordVerification` | - | - | - | - | Service Role | `UNDER_REVIEW -> UNDER_REVIEW` |
| `approveLC` | - | - | Assigned | - | - | `UNDER_REVIEW -> APPROVED` (requires `PASS`) |
| `disputeLC` | - | - | Assigned | - | - | `UNDER_REVIEW -> DISPUTED` |
| `proposeAmendment` | Assigned | Assigned | Assigned | - | - | `ISSUED`, `FUNDED`, or `DISPUTED` |
| `consentAmendment` | Assigned | Assigned | - | - | - | `ISSUED`, `FUNDED`, or `DISPUTED` |
| `executeAmendment` | - | - | Assigned | - | - | `ISSUED`, `FUNDED`, or `DISPUTED` (both consented) |
| `settleLC` | - | - | Assigned | - | - | `APPROVED -> SETTLED` |
| `expireLC` | Assigned | - | Assigned | - | - | Pre-approval states when `now > expiryTimestamp` |

---

## 4. Data Fields, Monetary Scale & Validation Rules (`Docs/Data` & `Faqs`)

- **Monetary & Token Scale (`FAQ.md` Q34, `How_To_Use_Data.md`):**
  - Invoice/LC amounts in JSON have up to 2 decimal places (`1201027.75`), whereas on-chain settlement tokens use **6 decimals** (`1_000_000` units = `1.00`, `10_000` units = `0.01`).
  - Tolerances are stored in **basis points** (`1% = 100 bps`, `2% = 200 bps`, `5% = 500 bps`).
  - Maximum claim capacity uses **exact cent-level half-up rounding** matching `How_To_Use_Data.md` Rule 2 (`round(amount * (1 + tol/100), 2)`):
    - `100,000.00 USD` + `5%` (`500 bps`) -> `105,000.00 USD` = `105_000_000_000` units (`LIFE-001`).
    - `1,201,027.75 GBP` + `2%` (`200 bps`) -> `1,225,048.31 GBP` = `1_225_048_310_000` units (`TRN-003`).
- **Escrow Rules:**
  - `fundLC` requires `amountUnits == maximumClaimUnits` (`FundingAmountMismatch` otherwise) and `block.timestamp <= expiryTimestamp` (`LCExpired` otherwise).
  - `approveLC` requires `block.timestamp <= expiryTimestamp`, active submission version verified as `VerificationOutcome.PASS` (`VerificationNotPass` otherwise), and `0 < payoutUnits <= min(escrowUnits, maximumClaimUnits)`.
  - `settleLC` verifies `beneficiary == lc.exporter` (`BeneficiaryMismatch` otherwise) and atomically transfers `payoutUnits` to `exporter` and `escrowUnits - payoutUnits` residual escrow back to `importer`. Already-approved claims may settle after `expiryTimestamp` per `How_To_Use_Data.md`.
  - `expireLC` requires strict inequality `block.timestamp > expiryTimestamp` (`NotExpired` when `==`, `LIFE-012`) and reverts with `InvalidState` on `APPROVED`, `SETTLED`, or already-`EXPIRED` LCs (`LIFE-016`).
- **Documents & AI Verification Separation:**
  - Raw PDFs/PNGs/JPEGs never touch on-chain storage; `SubmittedDocument` stores `documentId`, `docType`, `storageUri`, `mimeType`, `sha256Hash` (`bytes32`), and raster `widthPx`/`heightPx`.
  - Re-submitting documents increments `currentSubmissionVersion` (1-based), computes a fresh `bundleHash`, and resets active verification to `NONE` (`LIFE-014`) while retaining all historical versions and verification records.
  - `VerificationRecord` stores deterministic rule outputs (`outcome`, `invoiceClaimUnits`, `discrepancyCodes`, `reportHash`, `reportUri`) strictly separate from AI narrative metadata (`aiSummaryHash`, `aiConfidenceBps`). Recording `PASS` never auto-approves or releases funds.
- **Consented Amendments (`LIFE-002`, `LIFE-015`):**
  - Update non-amount, non-expiry trade terms (`latestShipmentDate`, `presentationDays`, `goods.description`, `acceptedAliases`, `shipment` ports/partialShipments) only after **both** `lc.importer` and `lc.exporter` record on-chain consent (`MissingAmendmentConsent` otherwise).

---

## 5. Events & Cross-Service Integration

### A. Go Event Indexer Integration (`go-ethereum`)

- **ABI & Constants:** Load `code/blockchain/abi/TradeChainLC.json` and `code/blockchain/abi/constants.json`.
- **Single Subscription Address:** Filter logs on `TradeChainLC` (`deployments/<network>.json -> contracts.TradeChainLC`) over `ws://127.0.0.1:8545` or `http://127.0.0.1:8545` (`chainId = 31337`).
- **Canonical Audit Event (`LCLifecycleTransition`):**
  ```solidity
  event LCLifecycleTransition(
      bytes32 indexed lcIdHash,
      string lcId,
      string action,
      TradeChainTypes.LCState fromState,
      TradeChainTypes.LCState toState,
      address indexed actor,
      TradeChainTypes.ActorRole actorRole,
      uint64 timestamp,
      string rationale
  );
  ```
  Every lifecycle transition emits both `indexed bytes32 lcIdHash` (for topic filtering) and plain `string lcId` (human-readable `"LC-LIFECYCLE-001"` / `"TC2600003"`), plus `action` (`"create"`, `"issue"`, `"advise"`, `"fund"`, `"submit_documents"`, `"attest_documents"`, `"begin_review"`, `"record_verification"`, `"approve"`, `"dispute"`, `"amend"`, `"settle"`, `"expire"`), `fromState`, `toState`, `actor`, `actorRole`, `timestamp`, and `rationale` — mapping directly to `docs/Data and FAQs/lifecycle-event-template.json`.
- **Domain Events:** `LCCreated`, `LCIssued`, `LCAdvised`, `LCFunded`, `DocumentsSubmitted`, `DocumentPresentationAttested`, `ReviewStarted`, `VerificationRecorded`, `LCApproved`, `LCDisputed`, `AmendmentProposed`, `AmendmentConsented`, `LCAmended`, `LCSettled`, `LCExpiredEvent`.
- **Deduplication & Reorgs:** Use `(chain_id, contract_address, transaction_hash, log_index)` as the primary deduplication key and discard/rebuild projections when `log.Removed == true` (per `indexer_test_vectors.json`).

### B. Python GenAI Verification Service Integration (`web3.py`)

1. Load `code/blockchain/abi/TradeChainLC.json` and `code/blockchain/abi/TradeChainDocumentVault.json` plus addresses from `deployments/localhost.json` (or `.env`).
2. When an LC enters `UNDER_REVIEW`, read:
   - `overview = lc.functions.getLCOverview(lc_id).call()` -> `currentSubmissionVersion`
   - `terms = vault.functions.getLCTerms(lc_id).call()`
   - `submission = vault.functions.getSubmission(lc_id, version).call()` -> `bundleHash`
   - `docs = vault.functions.getSubmissionDocuments(lc_id, version).call()` -> verify off-chain file SHA-256 matches `sha256Hash`.
3. Persist full compliance output JSON off-chain (matching `schema/verification_output.schema.json`), compute `reportHash = sha256(report_json_bytes)` and `aiSummaryHash = sha256(ai_summary_utf8)`, map `recommended_decision` (`APPROVE -> 1 (PASS)`, `DISPUTE -> 2 (FAIL)`, `MANUAL_REVIEW -> 3 (REVIEW)`), and submit `TradeChainLC.recordVerification(params, rationale)` signed by the `VERIFIER_PRIVATE_KEY` account (Account `#5` on local Hardhat node).

### C. Frontend Integration (React + `viem`)

- Use `code/blockchain/integration/viemClientExample.ts` and `code/blockchain/abi/*.json`.
- Convert UI decimal amounts (`"100000.00"`) via `decimalAmountToUnits("100000.00")` -> `100_000_000_000n` and format on-chain balances via `unitsToDecimalAmount(units)`.
- Query `registry.read.getActorRoles([connectedAddress])` to render role-specific actions (`IMPORTER`, `EXPORTER`, `ISSUING_BANK`, `ADVISING_BANK`, `VERIFIER`).
- Before `fundLC`, call `token.write.approve([tradeChainLCAddress, overview.escrow.maximumClaimUnits])` from the Importer wallet.

---

## 6. Setup, Testing & Local Deployment

### Prerequisites & Configuration

```bash
cd code/blockchain
cp .env.example .env
# Dependencies are already locked in package-lock.json:
npm ci
```

### Compile & Export ABIs

```bash
npm run compile
npm run export-abi
```

### Run Full Test Suite (Solidity + `node:test` + All 16 `LIFE` Fixtures)

```bash
npm test
```

### Local Node Deployment & Live Demo Walkthrough

Run against an in-process simulated Hardhat EVM:

```bash
npm run deploy:sim
npm run demo:sim
```

Or run a persistent local JSON-RPC node (`http://127.0.0.1:8545`, `chainId = 31337`) for Go, Python, and Frontend integration:

```bash
# Terminal 1: start local EVM node
npm run node

# Terminal 2: deploy contracts + seed roles/tokens (writes deployments/localhost.json)
npm run deploy:local

# Optional: run end-to-end happy path + TRN-003 dispute/amendment demo against localhost
npm run demo:local
```

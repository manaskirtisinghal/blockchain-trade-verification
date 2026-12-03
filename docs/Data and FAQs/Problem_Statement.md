# UC03 · TradeChain: Decentralized Letter of Credit

Theme: Blockchain and GenAI for trade finance automation.

## What to build

Build an auditable letter-of-credit prototype. An importer requests an LC and locks funds in escrow. The exporter submits trade documents. A GenAI document service extracts their fields and compares them with LC terms. The issuing bank reviews the assessment and approves or disputes it. Approved claims settle to the beneficiary. Unfulfilled credits expire and return escrow to the importer.

Use Solidity on an EVM local chain or testnet for the contract, Go for an event indexer and REST API, and a document-verification service with PDF/image extraction. Provide a simple web UI or CLI.

## Required capabilities

1. Support DRAFT, ISSUED, FUNDED, DOCUMENTS_SUBMITTED, UNDER_REVIEW, APPROVED, DISPUTED, SETTLED and EXPIRED.
2. Enforce applicant, beneficiary, currency, amount, expiry, required documents and latest shipment date. Keep escrow release conditional and prevent repeated payouts.
3. Support importer, exporter, issuing-bank and advising-bank roles with distinct permissions. A verification service may have a separately authorized service role.
4. Accept commercial invoices, packing lists, bills of lading and certificates of origin as PDFs or images. Extract key amounts, parties, dates, goods and shipping fields. Produce field-level checks and discrepancy explanations.
5. Keep AI narrative and confidence separate from deterministic rule results. The bank records the approval or dispute decision.
6. Index chain events into SQLite or PostgreSQL. Expose LC list, LC details, history/audit and verification results through REST endpoints.
7. Preserve timestamps, actors, document hashes, transitions and decision rationales in the chain or indexed audit trail.
8. Demonstrate one happy path through settlement and one discrepancy/dispute with correction or amendment.

## Data supplied

`UC03_TradeChain_Sample_Data.zip` contains 30 labeled training cases, 12 unlabeled challenge cases, four document types, schemas, examples, 16 lifecycle fixtures, and indexer replay examples. Read `How_To_Use_Data.md` for the challenge's explicit simplifications and field rules. Organizer-only validation is distributed separately.

## Deliverables and evaluation

Submit the prototype and source, reproducible setup instructions (Docker Compose preferred), an architecture diagram, a README explaining assumptions and limitations, and a five-minute live or recorded demo. Include the LC terms, documents and verification reports used in the demo.

| Criterion from the supplied statement | Weight |
|---|---:|
| Smart-contract correctness, security and lifecycle coverage | 25% |
| Document verification accuracy and explainability | 20% |
| End-to-end integration and demo | 20% |
| Architecture, code quality and modularity | 15% |
| Audit trail and dispute handling | 10% |
| Innovation, UX and applicability | 10% |

The optional dataset scorer measures only the document-verification component. It does not replace these overall judging weights.

## Constraints and source

Use synthetic data, a local/test chain, and open-source tools. If a proprietary API is used, provide a local/offline fallback. Do not use mainnet funds or real customer information.

This is a concise adaptation of the four images supplied by the problem owner, not a new set of event rules. Their original statement takes precedence. The images originally said teams should generate their own data; this owner-supplied pack replaces that data-availability sentence for UC03. UC03's Solidity, Go and GenAI requirements remain unchanged. Rules from other use cases do not override them.

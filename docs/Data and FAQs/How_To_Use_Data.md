# How to use the TradeChain data

Version 1.1.0. All records and trade counterparties are fictional. Geography and currency codes provide familiar context. These are explicit hackathon rules, not an implementation or certification of UCP 600 or SWIFT MT700.

## Quick start

1. Extract `UC03_TradeChain_Sample_Data.zip`.
2. Read `public_train/cases/TRN-003/input.json`, then its documents. The invoice is one cent above the permitted amount boundary.
3. Compare your result with `sample_io/sample_output.json`. Other labeled training answers are in `public_train/gold_verification.jsonl`.
4. Process every case listed in `public_challenge/catalog.json`. Produce one JSON result per line in `submission.jsonl`, matching `schema/verification_output.schema.json`.
5. Load `lifecycle/catalog.json` to exercise the contract and use `lifecycle/indexer_events.jsonl` to test your Go indexer. The fixtures are data, not deployed contracts or authentic blockchain receipts.

## Files and joins

| Location | Contents and join rule |
|---|---|
| `public_train/cases/TRN-xxx/input.json` | Case ID, presentation date, submitted state, LC terms and file manifest |
| `public_train/cases/TRN-xxx/documents/` | PDF, PNG or JPEG trade documents; paths in input are relative to this case folder |
| `public_train/catalog.json` | Thirty labeled cases with expected recommendation and discrepancy codes |
| `public_train/gold_verification.jsonl` | Full extraction truth and rule checks keyed by `case_id`; use for development only |
| `public_challenge/` | Twelve current cases with the same structure; answers omitted |
| `schema/` | Case/output JSON Schemas, machine-readable field dictionary and discrepancy-code catalog |
| `sample_io/` | A complete sample request/response for TRN-003; source document paths refer back to that case folder |
| `submission_template.jsonl` | Twelve placeholder result rows; replace all example APPROVE values and empty extractions |
| `lifecycle/fixtures/` | Sixteen independent lifecycle tests, including expected accepted/rejected actions and balances |
| `lifecycle/actors.json` | Four business roles plus a verifier service role, example addresses, no keys |
| `lifecycle/indexer_events.jsonl` | Synthetic canonical logs for the happy lifecycle |
| `lifecycle/indexer_test_vectors.json` | Duplicate delivery and removed-log examples with expected projections |
| `lifecycle/api_examples.json` | Illustrative REST routes and response shapes, not a required endpoint naming convention |
| `manifest.json` | Per-file hashes, file sizes and record counts; it excludes itself |

Every case is independent. `case_id` joins the input to the output. `lc.lc_number` must appear on every submitted document. `documents[].document_id` is the evidence identifier. Duplicate IDs are deliberately present in one training example. Do not assume ID ordering, file format or counterparties imply an answer.

## Document input and extraction fields

`input.json` supplies LC terms. Document fields must be extracted from the actual PDF/image. Unlabeled cases do not include extracted text sidecars. The complete key/type dictionary is `schema/field_dictionary.json`.

| Group | Fields |
|---|---|
| Case | `case_id`, `submission_date`, `lifecycle_state`, `lc`, `documents` |
| LC | `lc_number`, `issue_date`, `expiry_date`, `latest_shipment_date`, `presentation_days`, `applicant`, `beneficiary`, `issuing_bank`, `advising_bank`, `currency`, `amount`, `amount_tolerance_pct`, `quantity_tolerance_pct`, `goods`, `shipment`, `required_documents`, `special_conditions` |
| Party | `name`, `country` |
| LC goods | `description`, `accepted_aliases`, `hs_code`, `quantity`, `unit`, `unit_price`, `country_of_origin` |
| LC shipment | `port_of_loading`, `port_of_discharge`, `incoterm`, `partial_shipments`, `transshipment` |
| Document manifest | `document_id`, `document_type`, `file_name`, `mime_type`, `sha256`; images also have `width_px`, `height_px` |
| Every extracted document | `document_id`, `lc_number`, `issue_date`, `goods_description` |
| Invoice | `invoice_number`, `seller`, `buyer`, `currency`, `hs_code`, `quantity`, `unit`, `unit_price`, `subtotal`, `adjustment_amount`, `total_amount`, `incoterm` |
| Packing list | `packing_list_number`, `exporter`, `consignee`, `quantity`, `unit`, `packages`, `net_weight_kg`, `gross_weight_kg` |
| Bill of lading | `bl_number`, `carrier`, `vessel_voyage`, `shipper`, `consignee`, `port_of_loading`, `port_of_discharge`, `shipped_on_board_date`, `originals_issued`, `freight_terms`, `is_partial` |
| Certificate of origin | `certificate_number`, `exporter`, `consignee`, `country_of_origin`, `quantity`, `unit`, `issuing_authority` |

HS codes and business names are text. Monetary values use decimal arithmetic at two places with half-up rounding; quantities use the stated units. Signed `adjustment_amount` explicitly records a price surcharge or discount, so `subtotal = round(quantity × unit_price, 2)` and `total_amount = subtotal + adjustment_amount`. Price adjustments are allowed in this simplified pack; only the resulting claim amount is capped by the LC.

## Deterministic rule contract

1. Count every required document type against its `minimum_count`. A missing document fails `MISSING_REQUIRED_DOCUMENT`. Dependent checks become SKIP, rather than generating another origin or date mismatch for absent data.
2. The inclusive claim cap is `round(lc.amount × (1 + amount_tolerance_pct/100), 2)`. A greater amount fails `AMOUNT_EXCEEDS_TOLERANCE`. Currency must match exactly (`CURRENCY_MISMATCH`). No FX conversion is required.
3. Complete-shipment quantity must lie in the inclusive plus/minus percentage interval. An allowed partial shipment may be smaller than its lower bound but must be positive and below its upper bound. `is_partial=true` under NOT_ALLOWED fails `PARTIAL_SHIPMENT_NOT_ALLOWED`; suppress the lower-quantity failure caused solely by that same prohibited partial shipment. Other out-of-range quantities fail `QUANTITY_OUTSIDE_TOLERANCE`.
4. Match invoice goods against the LC primary description or one explicitly provided alias (`GOODS_DESCRIPTION_MISMATCH`). Normalize Unicode NFKC, whitespace and case. Do not invent equivalents for another legal entity or a different product.
5. The shipped-on-board date must be no later than the latest shipment date (`LATE_SHIPMENT`). Ports must match (`PORT_OF_LOADING_MISMATCH`, `PORT_OF_DISCHARGE_MISMATCH`).
6. Seller, shipper and exporters must match the beneficiary; buyer and consignees must match the applicant (`BENEFICIARY_MISMATCH`, `APPLICANT_MISMATCH`). Use the same normalization.
7. A bill of lading must show at least three originals (`INSUFFICIENT_BL_ORIGINALS`). Certified origin must match `lc.goods.country_of_origin` (`COUNTRY_OF_ORIGIN_MISMATCH`).
8. Presentation must be on/after shipment and no later than `shipment_date + presentation_days` (`LATE_PRESENTATION`). Presentation must also be on/before expiry (`PRESENTED_AFTER_EXPIRY`). All dates are UTC calendar dates and limits are inclusive.
9. Every document must quote the same LC (`LC_REFERENCE_MISMATCH`). Invoice arithmetic must reconcile (`INVOICE_TOTAL_MISMATCH`).
10. In this sample's quality policy, any raster image narrower than 900 px OR shorter than 1200 px requires `LOW_DOCUMENT_QUALITY` manual review. Dimensions are a transparent quality proxy, not a claim that image resolution proves OCR accuracy. Duplicate document IDs require `DUPLICATE_DOCUMENT` manual review.

Any major failed check produces DISPUTE. Otherwise any quality/duplicate warning produces MANUAL_REVIEW. Otherwise recommend APPROVE. A recommendation is a document-assessment result; it does not itself change the LC state or release money. Only the issuing bank authorizes the relevant on-chain action.

The supplied fixtures keep packing quantities and other document context consistent except for specified tests. Additional semantic or cross-document checks are welcome but should be reported separately from the scored rule codes. No sanctions, KYC, insurance, fraud authenticity, transshipment or full UCP evaluation is scored here.

## Output

Each JSONL object requires `case_id`, `recommended_decision`, `discrepancy_codes`, `extracted_fields`. Optional `checks` preserve rule ID, field, expected, actual, PASS/FAIL/REVIEW/SKIP, severity, discrepancy code and explanation. Optional `evidence` identifies document/page/field/quote. Optional `ai_assessment` holds narrative and confidence separately from checks. Do not put the bank's final decision into the AI recommendation field.

## Lifecycle and escrow fixtures

The 16 LIFE fixtures are independent of the TRN/PUB document cases. They specify sample behavior for repeatable contract testing. Roles, timestamps, actions, expected state/error and balances are explicit in every trace. Map actions to your implementation; error names and event names are illustrative.

The sample LC has a 100,000 USD base claim, 5% positive tolerance and 105,000 mock units of funded currency. All token quantities are integer strings at six decimals, so 105,000 units is `105000000000`. Fund the maximum claim capacity rather than releasing an unfunded tolerance amount. Approval marks eligibility; settlement atomically pays the claim and refunds residual escrow. An implementation that combines approval and settlement can demonstrate the equivalent final balances. Never release twice. These addresses, transaction hashes and USD labels are mock data only.

New/revised documents clear the old verification result. The sample amendment action requires both trading parties' consent and does not change amount or expiry. A production amendment protocol is outside this pack. Expiry triggers strictly after the timestamp, and refunds only unreleased escrow. Approvals must occur before/on expiry. Already-approved claims may settle later under this fixture policy.

`indexer_events.jsonl` uses `(chain_id, contract_address, transaction_hash, log_index)` as its deduplication key. Use block hashes and removed logs to discard orphaned events and rebuild affected projections. These examples exercise replay and deduplication but do not test a deployed contract, cryptographic signatures, real consensus or actual token transfers.

## Validation and scoring

Organizers have 36 additional private cases and public-challenge answer keys in a separate archive. The optional verification score uses decision accuracy (40%), discrepancy micro-F1 (35%) and critical-field accuracy (25%). Missing predictions score zero at case level. Invalid, duplicate or unknown case IDs are rejected. This is an internal component score, separate from the six judging weights in `Problem_Statement.md`.

Version 1.1 corrects the LC reference/origin omissions, gives partial shipments actual partial quantities, reconciles invoice arithmetic, calculates labels from actual rule checks, adds explicit boundary cases and lifecycle fixtures, and validates the saved files. The original version 1.0 archives are superseded for this repository upload.

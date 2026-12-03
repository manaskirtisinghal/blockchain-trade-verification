# UC03 · TradeChain: Participant FAQ

Read [Problem_Statement.md](Problem_Statement.md) for the challenge requirements and [How_To_Use_Data.md](How_To_Use_Data.md) for the sample data conventions. This FAQ explains the business process, implementation choices, demonstration expectations and supplied data. If guidance conflicts, the original problem statement and organizer clarifications take precedence.

## 1. Understanding the challenge

### Q1. What are we building in one sentence?

A prototype that manages a letter of credit using a smart contract, checks submitted trade documents with a GenAI-assisted service, lets a bank review the result, and records the process in an auditable application.

### Q2. What is a letter of credit, or LC, in this challenge?

Think of it as a set of payment conditions agreed for a trade. The importer funds escrow, and the exporter must present documents that satisfy the LC terms before the bank authorizes payment. The prototype models this process with synthetic data and mock funds.

### Q3. Who are the four business participants?

The **importer/applicant** requests the LC and provides funds. The **exporter/beneficiary** supplies the goods and submits documents. The **issuing bank** issues the LC and makes approval or dispute decisions. The **advising bank** communicates or advises the LC to the exporter and participates within the permissions assigned to it. Show distinct permissions for all four roles. A document-verification service can have a separate service identity.

### Q4. What problem should the solution demonstrate solving?

Show how document extraction, consistent checks, shared workflow state and a traceable history can reduce repetitive document review and make payment decisions easier to verify. Explain discrepancies clearly enough that a bank reviewer can act on them.

### Q5. Do we need prior banking or blockchain expertise?

You need enough understanding to explain your design and implement the supplied workflow. Start with the LC terms, the four roles and the sample trade documents. You are not expected to reproduce an entire bank's trade-finance platform.

### Q6. Are we implementing full international trade-finance standards?

The sample pack uses explicit, simplified hackathon rules. It does not implement or certify UCP 600, SWIFT MT700 or a bank's complete examination process. You may research those references for context, but distinguish additional assumptions from the rules actually demonstrated by your prototype.

## 2. Scope and technology choices

### Q7. Which technology choices are required, and which are flexible?

The UC03 statement specifies **Solidity/EVM** for the smart-contract layer, **Go** for the event indexer and REST API, and a **GenAI-powered document-verification service**. You may choose your permitted frameworks, frontend, OCR tools and the language of the verification service. Do not copy the unrestricted technology guidance from another use case into UC03.

### Q8. Should we start with the frontend, AI model or smart contract?

Choose your own development sequence. A practical starting point is one complete flow: create an LC, fund it, submit a document set, verify it, record bank approval and settle. Once the components communicate, add a dispute path and negative tests. A large interface is less useful than a working end-to-end flow.

### Q9. Do we need a public blockchain, real cryptocurrency or a real bank integration?

Use a local EVM chain or testnet, as required by the statement. Local accounts, mock tokens and synthetic bank roles are sufficient for the demonstration. No real bank, SWIFT, shipment-tracking or mainnet integration is required.

### Q10. Can we use cloud services or a commercial LLM?

The statement requires open-source tools and permits proprietary APIs only when a local/offline fallback is available. Explain which components depend on a hosted service and demonstrate how the prototype remains usable if that service is unavailable.

### Q11. Is a rules-only document checker sufficient?

Deterministic rules are appropriate for amounts, dates and other explicit conditions, but UC03 also calls for a GenAI document-verification component. Show how AI contributes to document understanding or assessment, and keep its narrative separate from the deterministic checks. A rules-only implementation would omit that requested component.

### Q12. Do we have to train or fine-tune a model?

The statement does not require model training or fine-tuning. An existing permitted model, OCR and prompt-based extraction can be used. Explain how you validate extracted fields and prevent unsupported conclusions from affecting the workflow.

### Q13. Is a web application mandatory?

The statement permits a simple web interface **or CLI** showing LC status, verification results and transaction history. Choose an interface that lets the reviewer follow both the happy path and a dispute without manually editing unrelated files.

### Q14. What does the Go indexer need to do?

Listen for your contract's events, persist the relevant history in SQLite or PostgreSQL, and expose REST endpoints for LC lists, details, history/audit and verification results. Your event names and route names can differ from the examples if they provide the required information.

### Q15. Do we have to put the full documents or AI output on-chain?

The statement does not prescribe storing complete documents on-chain. You can keep documents and detailed reports off-chain while recording hashes, references, decisions and lifecycle events needed for auditability. Explain how a reviewer links a stored document to its verification report and on-chain action.

## 3. Workflow, decisions and exceptions

### Q16. Which lifecycle states should we cover?

The statement lists DRAFT, ISSUED, FUNDED, DOCUMENTS_SUBMITTED, UNDER_REVIEW, APPROVED, DISPUTED, SETTLED and EXPIRED. Explain which actions move between them and which roles can perform those actions. Internal naming may differ if the mapping is clear.

### Q17. Can an AI recommendation automatically release the funds?

The intended flow has the issuing bank review the AI assessment and approve or dispute it on-chain. The smart contract then enforces the authorized payment conditions. Keep the document recommendation, bank decision and actual settlement distinguishable in your demonstration.

### Q18. What is the difference between a discrepancy, a dispute and manual review?

A **discrepancy** is a finding, such as a late shipment or mismatched currency. A **dispute** is a bank workflow decision requiring resolution. **Manual review** means a person needs to resolve uncertainty, such as an unreadable scan or duplicate submission. Show the evidence and next action instead of using a status without explanation.

### Q19. What should happen when documents are missing or unreadable?

Distinguish absence from extraction uncertainty. A missing mandatory document is an explicit compliance failure in the sample rules. An image that fails the sample quality policy requires manual review. Do not invent a missing amount, date or party name. Record which evidence is missing or uncertain.

### Q20. How should we demonstrate a dispute and its resolution?

Submit a document set with a discrepancy, show the verification finding, and let the bank record a dispute. Then demonstrate a correction, re-submission or permitted amendment, followed by a fresh review. Preserve the earlier evidence and rationale so the history explains why the decision changed.

### Q21. Can we reuse an old verification after changing documents?

A result must refer to the document version it assessed. New or revised documents should invalidate the earlier result and trigger another verification. The supplied lifecycle fixtures explicitly test that an old result cannot authorize a new submission.

### Q22. What should happen to unused or expired escrow?

Your implementation must account for funds throughout the lifecycle. The sample fixtures refund residual escrow when an approved claim settles and return unreleased escrow when an eligible LC expires. Explain your policy, preserve the balance trail, and prevent a second settlement or expiry from paying the same funds again.

### Q23. What kinds of failure cases are useful to test?

Examples include an unauthorized role attempting approval, insufficient funding, submission before funding, approval without a valid verification, a wrong payment recipient, expired terms and repeated settlement. Also consider operational failures such as a verification timeout or an indexer restart. Show what remains pending and how the user can recover.

### Q24. What should an audit trail let a reviewer reconstruct?

At minimum, the relevant LC terms, document version/hash, extracted values, checks, actor, timestamp, bank rationale, state transitions and payment outcome. A reviewer should be able to trace a decision back to its supporting evidence, rather than seeing only a transaction hash or an AI summary.

## 4. Using the supplied dataset

### Q25. What data is provided, and where do we start?

Extract `UC03_TradeChain_Sample_Data.zip`. It contains 30 labeled training cases, 12 unlabeled challenge cases, 167 trade-document files, schemas, worked examples and 16 lifecycle fixtures. Read its usage guide, then work through the TRN-003 example in `sample_io/`. Document paths for that example resolve against `public_train/cases/TRN-003/`.

### Q26. What are the four document types?

A **commercial invoice** records the seller's claim and goods details. A **packing list** describes quantities, packages and weights. A **bill of lading** supplies transport details, including ports and the shipped-on-board date. A **certificate of origin** states where the goods originated. For this exercise, compare the fields supplied by each document with the LC requirements.

### Q27. Are the documents all clean, text-based PDFs?

No. The pack includes PDFs, PNG images and JPEG images, with quality and exception cases. Your application should handle the supplied upload formats and expose extraction uncertainty. The manifest contains file hashes and raster-image dimensions so integrity and the sample quality rule can be checked consistently.

### Q28. Are training answers available? Can we hard-code the challenge answers?

The training catalog and `public_train/gold_verification.jsonl` provide development examples. The public challenge answers are omitted. Use training labels to check your implementation, not as a lookup table for current cases. Your results should follow from the submitted documents and LC terms, including when those values change.

### Q29. Must we use exact string matching for goods and party names?

Apply the documented normalization for Unicode, case and whitespace. The LC also lists accepted goods aliases. For scored checks, use those explicit equivalents rather than treating a different product or legal entity as a match. You can show richer semantic analysis separately with its reasoning and uncertainty.

### Q30. How should we handle tolerances, dates and partial shipments?

Use the explicit rules in `How_To_Use_Data.md`. Amount and quantity boundaries are inclusive. Shipment and presentation dates have separate limits, and presentation must also meet expiry. Allowed partial shipments can have a smaller quantity; prohibited partial shipments produce the designated discrepancy. Use decimal arithmetic for money and document any additional policies.

### Q31. What output should our document-verification component produce?

For the dataset format, return `case_id`, `recommended_decision`, `discrepancy_codes` and `extracted_fields`. The allowed recommendations are APPROVE, DISPUTE and MANUAL_REVIEW. Optional field-level checks, document evidence and a separate AI assessment make the result easier to explain. See `verification-output-template.json` and the output schema inside the data ZIP.

### Q32. Does the submission template mean every case should be approved?

No. Its APPROVE values and empty extractions are placeholders. Replace them with your actual predictions. Training gold uses the key `expected_discrepancy_codes`; participant result objects use `discrepancy_codes`.

### Q33. Are the lifecycle fixtures already a smart contract or a running blockchain?

No. They are independent test scenarios with expected actions, states, errors and balances. Use them to test your implementation. Their example addresses, transaction hashes and mock token units do not represent actual transactions. The TRN/PUB document cases and LIFE lifecycle fixtures use separate identifiers.

### Q34. Why are mock token balances large integer strings?

The lifecycle examples use six token decimals and store quantities as integer strings. For example, 105,000 mock currency units becomes `105000000000`. This avoids floating-point ambiguity and supports EVM-style integer accounting. Keep the token scale separate from invoice amounts, which use two decimal places.

### Q35. Can we extend the data, change the rules or use our own result format?

You may add synthetic cases and features to demonstrate your design. Preserve the supplied inputs for comparable evaluation, and clearly distinguish extensions from the baseline rules. If you use the optional dataset scorer, export results in the supplied output format. Explain how your application's internal format maps to it.

### Q36. What should we do if we find an apparent data error?

Report the case ID, filename, field or rule, and the inconsistency to the organizers. Include the observed value and what you expected under the published rules. Ask for a format or rule clarification; do not rely on obtaining private challenge labels.

## 5. Demonstration and judging

### Q37. What should our five-minute demonstration show?

Show the connected flow: LC creation and funding, document submission, extraction and verification, bank review, settlement and history. Also show at least one discrepancy/dispute and a correction or amendment. Make the roles and resulting balances visible. Use a focused sequence that the reviewer can follow.

### Q38. What should we submit with the prototype?

The statement requests source code, reproducible setup instructions, an architecture diagram, a README explaining assumptions and limitations, a live or recorded demo, and the sample LC terms, documents and verification reports used. Docker Compose is preferred for setup, not an additional mandatory technology.

### Q39. How will the overall solution be judged?

The statement weights contract correctness/security/lifecycle at 25%, document accuracy/explainability at 20%, integration/demo at 20%, architecture/code quality at 15%, audit/dispute handling at 10%, and innovation/UX/applicability at 10%. The optional dataset verification scorer is a separate component metric; it does not replace that rubric.

### Q40. Which optional features should we prioritize?

Useful additions include clearer evidence navigation, amendment history, resilient event replay, better uncertainty handling and a smoother reviewer experience. Choose additions that strengthen the demonstrated workflow. Extra features do not replace the required stack, lifecycle, bank review or end-to-end demonstration.

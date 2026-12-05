// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/**
 * @title TradeChainTypes
 * @notice Canonical enums and data structures for UC03 TradeChain Letters of Credit,
 *         derived directly from Problem_Statement.md, How_To_Use_Data.md,
 *         schema/case_input.schema.json, schema/verification_output.schema.json,
 *         and lifecycle/fixtures/LIFE-001..016.json.
 */
library TradeChainTypes {
    /// @notice Mandatory 9-state LC lifecycle.
    enum LCState {
        DRAFT,                // 0: Requested on-chain by Importer with LC terms
        ISSUED,               // 1: Approved and issued on-chain by Issuing Bank
        FUNDED,               // 2: Importer locked maximumClaimUnits into escrow
        DOCUMENTS_SUBMITTED,  // 3: Exporter registered trade document manifests/hashes
        UNDER_REVIEW,         // 4: Issuing Bank started review; AI Verifier records check outcome
        APPROVED,             // 5: Issuing Bank approved claim payout (requires PASS on active version)
        DISPUTED,             // 6: Issuing Bank disputed discrepancies (awaits amendment/resubmission)
        SETTLED,              // 7: Final state after atomic beneficiary payout + residual importer refund
        EXPIRED               // 8: Terminal state strictly after expiryTimestamp; unreleased escrow refunded
    }

    /// @notice Four business participant roles plus the separate GenAI verification service role.
    enum ActorRole {
        NONE,          // 0
        IMPORTER,      // 1: Applicant
        EXPORTER,      // 2: Beneficiary
        ISSUING_BANK,  // 3: Applicant's bank (issues, reviews, approves/disputes, settles)
        ADVISING_BANK, // 4: Beneficiary's bank (authenticates/advises LC, attests presentation)
        VERIFIER       // 5: Authorized Python GenAI document verification service
    }

    /// @notice Supported trade document types from schema/case_input.schema.json.
    enum DocumentType {
        COMMERCIAL_INVOICE,    // 0: commercial_invoice
        PACKING_LIST,          // 1: packing_list
        BILL_OF_LADING,        // 2: bill_of_lading
        CERTIFICATE_OF_ORIGIN  // 3: certificate_of_origin
    }

    /// @notice Deterministic compliance check result recorded by VERIFIER (never auto-settles).
    enum VerificationOutcome {
        NONE,   // 0: No verification recorded for the active submission version
        PASS,   // 1: Deterministic rules satisfied (maps to dataset APPROVE recommendation)
        FAIL,   // 2: Major rule discrepancy detected (maps to dataset DISPUTE recommendation)
        REVIEW  // 3: Warning/uncertainty requiring manual review (maps to dataset MANUAL_REVIEW)
    }

    struct Parties {
        address importer;
        string applicantName;
        string applicantCountry;
        address exporter;
        string beneficiaryName;
        string beneficiaryCountry;
        address issuingBank;
        string issuingBankName;
        address advisingBank;
        string advisingBankName;
    }

    /// @notice Monetary amounts use 6 token decimals (e.g. 105,000.00 = 105_000_000_000);
    ///         tolerances use basis points (e.g. 5% = 500 bps, 2% = 200 bps).
    struct FinancialTerms {
        string currency;
        address settlementToken;
        uint256 amountUnits;
        uint16 amountToleranceBps;
        uint16 quantityToleranceBps;
    }

    struct GoodsTerms {
        string description;
        string[] acceptedAliases;
        string hsCode;
        uint256 quantity;
        string unit;
        uint256 unitPriceUnits;
        string countryOfOrigin;
    }

    struct ShipmentTerms {
        string portOfLoading;
        string portOfDischarge;
        string incoterm;
        bool partialShipmentsAllowed;
        bool transshipmentAllowed;
    }

    struct TimelineTerms {
        uint64 issueDate;
        uint64 latestShipmentDate;
        uint64 expiryTimestamp;
        uint16 presentationDays;
    }

    struct RequiredDocumentSpec {
        DocumentType docType;
        uint8 minimumCount;
        uint8 minimumOriginals;
    }

    struct CreateLCParams {
        string lcId;
        Parties parties;
        FinancialTerms financials;
        GoodsTerms goods;
        ShipmentTerms shipment;
        TimelineTerms timeline;
        RequiredDocumentSpec[] requiredDocuments;
        string[] specialConditions;
    }

    struct EscrowAccounting {
        uint256 maximumClaimUnits;
        uint256 depositedUnits;
        uint256 escrowUnits;
        uint256 approvedPayoutUnits;
        uint256 exporterReleasedUnits;
        uint256 importerRefundedUnits;
    }

    struct LCOverview {
        string lcId;
        LCState state;
        address importer;
        address exporter;
        address issuingBank;
        address advisingBank;
        string currency;
        address settlementToken;
        uint256 amountUnits;
        uint16 amountToleranceBps;
        uint64 latestShipmentDate;
        uint64 expiryTimestamp;
        bool advised;
        uint64 advisedAt;
        uint32 currentSubmissionVersion;
        VerificationOutcome currentVerificationOutcome;
        uint32 amendmentCount;
        uint32 disputeCount;
        uint64 createdAt;
        uint64 updatedAt;
        EscrowAccounting escrow;
    }

    struct LCTermsView {
        string lcId;
        Parties parties;
        FinancialTerms financials;
        GoodsTerms goods;
        ShipmentTerms shipment;
        TimelineTerms timeline;
        RequiredDocumentSpec[] requiredDocuments;
        string[] specialConditions;
    }

    /// @notice Off-chain trade document metadata & SHA-256 content hash.
    ///         Full PDF/PNG/JPEG bytes remain off-chain.
    struct SubmittedDocument {
        string documentId;
        DocumentType docType;
        string storageUri;
        string mimeType;
        bytes32 sha256Hash;
        uint32 widthPx;
        uint32 heightPx;
    }

    struct DocumentSubmissionView {
        uint32 version;
        uint64 submittedAt;
        address submittedBy;
        bytes32 bundleHash;
        uint256 documentCount;
        bool attestedByAdvisingBank;
        uint64 attestedAt;
        string advisingBankNotes;
    }

    /// @notice Verification payload separating deterministic compliance outcome/discrepancy codes
    ///         from AI narrative summary hash and confidence score.
    struct RecordVerificationParams {
        string lcId;
        uint32 submissionVersion;
        bytes32 bundleHash;
        VerificationOutcome outcome;
        uint256 invoiceClaimUnits;
        string[] discrepancyCodes;
        bytes32 reportHash;
        string reportUri;
        bytes32 aiSummaryHash;
        uint16 aiConfidenceBps;
    }

    struct VerificationRecord {
        uint32 submissionVersion;
        bytes32 bundleHash;
        VerificationOutcome outcome;
        uint256 invoiceClaimUnits;
        string[] discrepancyCodes;
        bytes32 reportHash;
        string reportUri;
        bytes32 aiSummaryHash;
        uint16 aiConfidenceBps;
        address verifier;
        uint64 verifiedAt;
    }

    struct DisputeRecord {
        uint32 submissionVersion;
        string[] discrepancyCodes;
        string rationale;
        address disputedBy;
        uint64 disputedAt;
    }

    /// @notice Non-amount, non-expiry amendment proposal requiring dual trade-party consent.
    struct ProposeAmendmentParams {
        uint64 newLatestShipmentDate;
        uint16 newPresentationDays;
        string newGoodsDescription;
        string newAcceptedAlias;
        string newPortOfLoading;
        string newPortOfDischarge;
        bool newPartialShipmentsAllowed;
        string rationale;
    }

    struct AmendmentView {
        uint32 amendmentId;
        uint64 newLatestShipmentDate;
        uint16 newPresentationDays;
        string newGoodsDescription;
        string newAcceptedAlias;
        string newPortOfLoading;
        string newPortOfDischarge;
        bool newPartialShipmentsAllowed;
        string rationale;
        address proposedBy;
        uint64 proposedAt;
        bool importerConsented;
        bool exporterConsented;
        bool executed;
        uint64 executedAt;
    }
}

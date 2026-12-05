// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {TradeChainTypes} from "../libraries/TradeChainTypes.sol";

/**
 * @title ITradeChainLC
 * @notice External interface and canonical events for TradeChain Letters of Credit.
 *         All write operations and lifecycle/domain events are emitted on TradeChainLC;
 *         detailed document, verification, dispute, and amendment records are stored and
 *         queried on TradeChainDocumentVault (`documentVault()`).
 */
interface ITradeChainLC {
    // -------------------------------------------------------------------------
    // Events
    // -------------------------------------------------------------------------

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

    event LCCreated(
        bytes32 indexed lcIdHash,
        string lcId,
        address indexed importer,
        address indexed exporter,
        address issuingBank,
        string currency,
        address settlementToken,
        uint256 amountUnits,
        uint256 maximumClaimUnits,
        uint64 expiryTimestamp
    );

    event LCIssued(
        bytes32 indexed lcIdHash,
        string lcId,
        address indexed issuingBank,
        uint64 issuedAt
    );

    event LCAdvised(
        bytes32 indexed lcIdHash,
        string lcId,
        address indexed advisingBank,
        uint64 advisedAt,
        string rationale
    );

    event LCFunded(
        bytes32 indexed lcIdHash,
        string lcId,
        address indexed importer,
        address indexed settlementToken,
        uint256 amountUnits,
        uint64 fundedAt
    );

    event DocumentsSubmitted(
        bytes32 indexed lcIdHash,
        string lcId,
        address indexed exporter,
        uint32 indexed submissionVersion,
        bytes32 bundleHash,
        uint256 documentCount,
        uint64 submittedAt
    );

    event DocumentPresentationAttested(
        bytes32 indexed lcIdHash,
        string lcId,
        address indexed advisingBank,
        uint32 indexed submissionVersion,
        uint64 attestedAt,
        string notes
    );

    event ReviewStarted(
        bytes32 indexed lcIdHash,
        string lcId,
        address indexed issuingBank,
        uint32 indexed submissionVersion,
        uint64 startedAt
    );

    event VerificationRecorded(
        bytes32 indexed lcIdHash,
        string lcId,
        address indexed verifier,
        uint32 indexed submissionVersion,
        bytes32 bundleHash,
        TradeChainTypes.VerificationOutcome outcome,
        uint256 invoiceClaimUnits,
        string[] discrepancyCodes,
        bytes32 reportHash,
        string reportUri,
        bytes32 aiSummaryHash,
        uint16 aiConfidenceBps,
        uint64 verifiedAt
    );

    event LCApproved(
        bytes32 indexed lcIdHash,
        string lcId,
        address indexed issuingBank,
        uint32 indexed submissionVersion,
        uint256 payoutUnits,
        uint64 approvedAt,
        string rationale
    );

    event LCDisputed(
        bytes32 indexed lcIdHash,
        string lcId,
        address indexed issuingBank,
        uint32 indexed submissionVersion,
        uint32 disputeIndex,
        string[] discrepancyCodes,
        uint64 disputedAt,
        string rationale
    );

    event AmendmentProposed(
        bytes32 indexed lcIdHash,
        string lcId,
        uint32 indexed amendmentId,
        address indexed proposedBy,
        bool importerConsented,
        bool exporterConsented,
        uint64 proposedAt,
        string rationale
    );

    event AmendmentConsented(
        bytes32 indexed lcIdHash,
        string lcId,
        uint32 indexed amendmentId,
        address indexed actor,
        TradeChainTypes.ActorRole actorRole,
        bool importerConsented,
        bool exporterConsented,
        uint64 consentedAt
    );

    event LCAmended(
        bytes32 indexed lcIdHash,
        string lcId,
        uint32 indexed amendmentId,
        address indexed issuingBank,
        uint64 newLatestShipmentDate,
        uint16 newPresentationDays,
        uint64 executedAt,
        string rationale
    );

    event LCSettled(
        bytes32 indexed lcIdHash,
        string lcId,
        address indexed issuingBank,
        address indexed exporter,
        address importer,
        uint256 exporterPaidUnits,
        uint256 importerRefundedUnits,
        uint64 settledAt,
        string rationale
    );

    event LCExpiredEvent(
        bytes32 indexed lcIdHash,
        string lcId,
        address indexed triggeredBy,
        address indexed importer,
        uint256 importerRefundedUnits,
        uint64 expiredAt,
        string rationale
    );

    // -------------------------------------------------------------------------
    // Core Write Operations
    // -------------------------------------------------------------------------

    function createLC(
        TradeChainTypes.CreateLCParams calldata params,
        string calldata rationale
    ) external;

    function issueLC(string calldata lcId, string calldata rationale) external;

    function adviseLC(string calldata lcId, string calldata rationale) external;

    function fundLC(string calldata lcId, uint256 amountUnits, string calldata rationale) external;

    function submitDocuments(
        string calldata lcId,
        TradeChainTypes.SubmittedDocument[] calldata documents,
        string calldata rationale
    ) external returns (uint32 submissionVersion, bytes32 bundleHash);

    function attestDocumentPresentation(
        string calldata lcId,
        uint32 submissionVersion,
        string calldata notes
    ) external;

    function beginReview(string calldata lcId, string calldata rationale) external;

    function recordVerification(
        TradeChainTypes.RecordVerificationParams calldata params,
        string calldata rationale
    ) external;

    function approveLC(
        string calldata lcId,
        uint256 payoutUnits,
        string calldata rationale
    ) external;

    function disputeLC(
        string calldata lcId,
        string[] calldata discrepancyCodes,
        string calldata rationale
    ) external;

    function proposeAmendment(
        string calldata lcId,
        TradeChainTypes.ProposeAmendmentParams calldata params
    ) external returns (uint32 amendmentId);

    function consentAmendment(string calldata lcId, uint32 amendmentId) external;

    function executeAmendment(
        string calldata lcId,
        uint32 amendmentId,
        string calldata rationale
    ) external;

    function settleLC(
        string calldata lcId,
        address beneficiary,
        string calldata rationale
    ) external;

    function expireLC(string calldata lcId, string calldata rationale) external;

    // -------------------------------------------------------------------------
    // Core View Operations
    // -------------------------------------------------------------------------

    function calculateMaximumClaimUnits(
        uint256 amountUnits,
        uint16 amountToleranceBps
    ) external pure returns (uint256);

    function getLCCount() external view returns (uint256);

    function getAllLCIds() external view returns (string[] memory);

    function lcExists(string calldata lcId) external view returns (bool);

    function getLCOverview(string calldata lcId) external view returns (TradeChainTypes.LCOverview memory);

    function getEscrowStatus(string calldata lcId) external view returns (TradeChainTypes.EscrowAccounting memory);
}

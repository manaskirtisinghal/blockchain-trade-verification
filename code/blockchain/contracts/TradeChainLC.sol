// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

import {ITradeChainLC} from "./interfaces/ITradeChainLC.sol";
import {ITradeChainRegistry} from "./interfaces/ITradeChainRegistry.sol";
import {TradeChainDocumentVault} from "./TradeChainDocumentVault.sol";
import {TradeChainTypes} from "./libraries/TradeChainTypes.sol";
import {TradeChainErrors} from "./libraries/TradeChainErrors.sol";

/**
 * @title TradeChainLC
 * @notice Unified Letter of Credit (LC) controller, conditional escrow vault, and canonical
 *         audit-event emitter for UC03 TradeChain.
 *         Coordinates participant roles & currency tokens via TradeChainRegistry and
 *         full LC terms, versioned document manifests, AI/rule verification records,
 *         amendments, and disputes via TradeChainDocumentVault.
 */
contract TradeChainLC is ITradeChainLC, ReentrancyGuard {
    using SafeERC20 for IERC20;

    uint16 public constant MAX_BPS = 10_000;

    ITradeChainRegistry public immutable registry;
    TradeChainDocumentVault public immutable documentVault;

    struct LetterOfCreditRecord {
        bool exists;
        string lcId;
        TradeChainTypes.LCState state;
        address importer;
        address exporter;
        address issuingBank;
        address advisingBank;
        string currency;
        address settlementToken;
        uint256 amountUnits;
        uint16 amountToleranceBps;
        uint64 issueDate;
        uint64 latestShipmentDate;
        uint64 expiryTimestamp;
        uint16 presentationDays;
        TradeChainTypes.EscrowAccounting escrow;
        bool advised;
        uint64 advisedAt;
        uint32 currentSubmissionVersion;
        uint32 amendmentCount;
        uint64 createdAt;
        uint64 updatedAt;
    }

    mapping(bytes32 => LetterOfCreditRecord) private _lcs;
    string[] private _lcIds;

    modifier whenNotPaused() {
        if (registry.paused()) {
            revert Pausable.EnforcedPause();
        }
        _;
    }

    constructor(address registry_, address documentVault_) {
        if (registry_ == address(0)) {
            revert TradeChainErrors.InvalidPartyAddress("registry", registry_);
        }
        if (documentVault_ == address(0)) {
            revert TradeChainErrors.InvalidPartyAddress("documentVault", documentVault_);
        }
        registry = ITradeChainRegistry(registry_);
        documentVault = TradeChainDocumentVault(documentVault_);
    }

    // -------------------------------------------------------------------------
    // Core LC Lifecycle Actions
    // -------------------------------------------------------------------------

    /// @inheritdoc ITradeChainLC
    function createLC(
        TradeChainTypes.CreateLCParams calldata params,
        string calldata rationale
    ) external override whenNotPaused {
        if (bytes(params.lcId).length == 0) {
            revert TradeChainErrors.EmptyIdentifier("lcId");
        }
        bytes32 lcKey = _lcKey(params.lcId);
        if (_lcs[lcKey].exists) {
            revert TradeChainErrors.LCAlreadyExists(params.lcId);
        }

        TradeChainTypes.ActorRole callerRole;
        if (
            msg.sender == params.parties.importer &&
            registry.hasParticipantRole(msg.sender, TradeChainTypes.ActorRole.IMPORTER)
        ) {
            callerRole = TradeChainTypes.ActorRole.IMPORTER;
        } else if (
            msg.sender == params.parties.issuingBank &&
            registry.hasParticipantRole(msg.sender, TradeChainTypes.ActorRole.ISSUING_BANK)
        ) {
            callerRole = TradeChainTypes.ActorRole.ISSUING_BANK;
        } else {
            revert TradeChainErrors.UnauthorizedRole(msg.sender, TradeChainTypes.ActorRole.IMPORTER);
        }

        address resolvedToken = _validateAndResolveFinancials(params.financials);
        uint256 maxClaim = calculateMaximumClaimUnits(
            params.financials.amountUnits,
            params.financials.amountToleranceBps
        );
        uint64 nowTs = uint64(block.timestamp);

        {
            _validateParties(params.parties);
            _validateTimeline(params.timeline);
            documentVault.storeTerms(lcKey, params, resolvedToken);

            LetterOfCreditRecord storage lc = _lcs[lcKey];
            lc.exists = true;
            lc.lcId = params.lcId;
            lc.state = TradeChainTypes.LCState.DRAFT;
            lc.importer = params.parties.importer;
            lc.exporter = params.parties.exporter;
            lc.issuingBank = params.parties.issuingBank;
            lc.advisingBank = params.parties.advisingBank;
            lc.currency = params.financials.currency;
            lc.settlementToken = resolvedToken;
            lc.amountUnits = params.financials.amountUnits;
            lc.amountToleranceBps = params.financials.amountToleranceBps;
            lc.issueDate = params.timeline.issueDate;
            lc.latestShipmentDate = params.timeline.latestShipmentDate;
            lc.expiryTimestamp = params.timeline.expiryTimestamp;
            lc.presentationDays = params.timeline.presentationDays;
            lc.escrow.maximumClaimUnits = maxClaim;
            lc.createdAt = nowTs;
            lc.updatedAt = nowTs;
            _lcIds.push(params.lcId);
        }

        emit LCCreated(
            lcKey,
            params.lcId,
            params.parties.importer,
            params.parties.exporter,
            params.parties.issuingBank,
            params.financials.currency,
            resolvedToken,
            params.financials.amountUnits,
            maxClaim,
            params.timeline.expiryTimestamp
        );

        _emitTransition(
            lcKey,
            params.lcId,
            "create",
            TradeChainTypes.LCState.DRAFT,
            TradeChainTypes.LCState.DRAFT,
            callerRole,
            nowTs,
            rationale
        );
    }

    /// @inheritdoc ITradeChainLC
    function issueLC(
        string calldata lcId,
        string calldata rationale
    ) external override whenNotPaused {
        (bytes32 lcKey, LetterOfCreditRecord storage lc) = _getLC(lcId);
        _requireIssuingBank(lc);

        if (lc.state != TradeChainTypes.LCState.DRAFT) {
            revert TradeChainErrors.InvalidState(lc.state);
        }
        uint64 nowTs = _requireNotExpired(lc.expiryTimestamp);

        lc.state = TradeChainTypes.LCState.ISSUED;
        if (lc.issueDate == 0) {
            lc.issueDate = nowTs;
            documentVault.syncIssueDate(lcKey, nowTs);
        }
        lc.updatedAt = nowTs;

        emit LCIssued(lcKey, lcId, msg.sender, nowTs);
        _emitTransition(
            lcKey,
            lcId,
            "issue",
            TradeChainTypes.LCState.DRAFT,
            TradeChainTypes.LCState.ISSUED,
            TradeChainTypes.ActorRole.ISSUING_BANK,
            nowTs,
            rationale
        );
    }

    /// @inheritdoc ITradeChainLC
    function adviseLC(
        string calldata lcId,
        string calldata rationale
    ) external override whenNotPaused {
        (bytes32 lcKey, LetterOfCreditRecord storage lc) = _getLC(lcId);
        _requireAdvisingBank(lc);

        if (
            lc.state != TradeChainTypes.LCState.ISSUED &&
            lc.state != TradeChainTypes.LCState.FUNDED
        ) {
            revert TradeChainErrors.InvalidState(lc.state);
        }
        if (lc.advised) {
            revert TradeChainErrors.AlreadyAdvised(lcId);
        }
        uint64 nowTs = _requireNotExpired(lc.expiryTimestamp);

        lc.advised = true;
        lc.advisedAt = nowTs;
        lc.updatedAt = nowTs;

        emit LCAdvised(lcKey, lcId, msg.sender, nowTs, rationale);
        _emitTransition(
            lcKey,
            lcId,
            "advise",
            lc.state,
            lc.state,
            TradeChainTypes.ActorRole.ADVISING_BANK,
            nowTs,
            rationale
        );
    }

    /// @inheritdoc ITradeChainLC
    function fundLC(
        string calldata lcId,
        uint256 amountUnits,
        string calldata rationale
    ) external override whenNotPaused nonReentrant {
        (bytes32 lcKey, LetterOfCreditRecord storage lc) = _getLC(lcId);
        _requireImporter(lc);

        if (lc.state != TradeChainTypes.LCState.ISSUED) {
            revert TradeChainErrors.InvalidState(lc.state);
        }
        uint64 nowTs = _requireNotExpired(lc.expiryTimestamp);

        if (amountUnits != lc.escrow.maximumClaimUnits) {
            revert TradeChainErrors.FundingAmountMismatch(
                lc.escrow.maximumClaimUnits,
                amountUnits
            );
        }

        lc.state = TradeChainTypes.LCState.FUNDED;
        lc.escrow.depositedUnits = amountUnits;
        lc.escrow.escrowUnits = amountUnits;
        lc.updatedAt = nowTs;

        IERC20(lc.settlementToken).safeTransferFrom(
            msg.sender,
            address(this),
            amountUnits
        );

        emit LCFunded(
            lcKey,
            lcId,
            msg.sender,
            lc.settlementToken,
            amountUnits,
            nowTs
        );
        _emitTransition(
            lcKey,
            lcId,
            "fund",
            TradeChainTypes.LCState.ISSUED,
            TradeChainTypes.LCState.FUNDED,
            TradeChainTypes.ActorRole.IMPORTER,
            nowTs,
            rationale
        );
    }

    /// @inheritdoc ITradeChainLC
    function submitDocuments(
        string calldata lcId,
        TradeChainTypes.SubmittedDocument[] calldata documents,
        string calldata rationale
    ) external override whenNotPaused returns (uint32 submissionVersion, bytes32 bundleHash) {
        (bytes32 lcKey, LetterOfCreditRecord storage lc) = _getLC(lcId);
        _requireExporter(lc);

        TradeChainTypes.LCState prevState = lc.state;
        if (
            prevState != TradeChainTypes.LCState.FUNDED &&
            prevState != TradeChainTypes.LCState.DISPUTED
        ) {
            revert TradeChainErrors.InvalidState(prevState);
        }
        uint64 nowTs = _requireNotExpired(lc.expiryTimestamp);

        (submissionVersion, bundleHash) = documentVault.recordSubmission(
            lcKey,
            msg.sender,
            nowTs,
            documents
        );

        lc.currentSubmissionVersion = submissionVersion;
        lc.state = TradeChainTypes.LCState.DOCUMENTS_SUBMITTED;
        lc.updatedAt = nowTs;

        emit DocumentsSubmitted(
            lcKey,
            lcId,
            msg.sender,
            submissionVersion,
            bundleHash,
            documents.length,
            nowTs
        );
        _emitTransition(
            lcKey,
            lcId,
            "submit_documents",
            prevState,
            TradeChainTypes.LCState.DOCUMENTS_SUBMITTED,
            TradeChainTypes.ActorRole.EXPORTER,
            nowTs,
            rationale
        );
    }

    /// @inheritdoc ITradeChainLC
    function attestDocumentPresentation(
        string calldata lcId,
        uint32 submissionVersion,
        string calldata notes
    ) external override whenNotPaused {
        (bytes32 lcKey, LetterOfCreditRecord storage lc) = _getLC(lcId);
        _requireAdvisingBank(lc);

        if (
            lc.state != TradeChainTypes.LCState.DOCUMENTS_SUBMITTED &&
            lc.state != TradeChainTypes.LCState.UNDER_REVIEW
        ) {
            revert TradeChainErrors.InvalidState(lc.state);
        }
        uint64 nowTs = _requireNotExpired(lc.expiryTimestamp);

        documentVault.attestSubmission(lcKey, lcId, submissionVersion, nowTs, notes);
        lc.updatedAt = nowTs;

        emit DocumentPresentationAttested(
            lcKey,
            lcId,
            msg.sender,
            submissionVersion,
            nowTs,
            notes
        );
        _emitTransition(
            lcKey,
            lcId,
            "attest_documents",
            lc.state,
            lc.state,
            TradeChainTypes.ActorRole.ADVISING_BANK,
            nowTs,
            notes
        );
    }

    /// @inheritdoc ITradeChainLC
    function beginReview(
        string calldata lcId,
        string calldata rationale
    ) external override whenNotPaused {
        (bytes32 lcKey, LetterOfCreditRecord storage lc) = _getLC(lcId);
        _requireIssuingBank(lc);

        if (lc.state != TradeChainTypes.LCState.DOCUMENTS_SUBMITTED) {
            revert TradeChainErrors.InvalidState(lc.state);
        }
        uint64 nowTs = _requireNotExpired(lc.expiryTimestamp);

        lc.state = TradeChainTypes.LCState.UNDER_REVIEW;
        lc.updatedAt = nowTs;

        emit ReviewStarted(lcKey, lcId, msg.sender, lc.currentSubmissionVersion, nowTs);
        _emitTransition(
            lcKey,
            lcId,
            "begin_review",
            TradeChainTypes.LCState.DOCUMENTS_SUBMITTED,
            TradeChainTypes.LCState.UNDER_REVIEW,
            TradeChainTypes.ActorRole.ISSUING_BANK,
            nowTs,
            rationale
        );
    }

    /// @inheritdoc ITradeChainLC
    function recordVerification(
        TradeChainTypes.RecordVerificationParams calldata params,
        string calldata rationale
    ) external override whenNotPaused {
        if (!registry.hasParticipantRole(msg.sender, TradeChainTypes.ActorRole.VERIFIER)) {
            revert TradeChainErrors.UnauthorizedRole(msg.sender, TradeChainTypes.ActorRole.VERIFIER);
        }

        (bytes32 lcKey, LetterOfCreditRecord storage lc) = _getLC(params.lcId);
        if (lc.state != TradeChainTypes.LCState.UNDER_REVIEW) {
            revert TradeChainErrors.InvalidState(lc.state);
        }
        uint64 nowTs = _requireNotExpired(lc.expiryTimestamp);

        (uint32 activeVersion, bytes32 activeBundleHash) = documentVault.storeVerification(
            lcKey,
            msg.sender,
            nowTs,
            params
        );

        lc.updatedAt = nowTs;

        emit VerificationRecorded(
            lcKey,
            params.lcId,
            msg.sender,
            activeVersion,
            activeBundleHash,
            params.outcome,
            params.invoiceClaimUnits,
            params.discrepancyCodes,
            params.reportHash,
            params.reportUri,
            params.aiSummaryHash,
            params.aiConfidenceBps,
            nowTs
        );
        _emitTransition(
            lcKey,
            params.lcId,
            "record_verification",
            TradeChainTypes.LCState.UNDER_REVIEW,
            TradeChainTypes.LCState.UNDER_REVIEW,
            TradeChainTypes.ActorRole.VERIFIER,
            nowTs,
            rationale
        );
    }

    /// @inheritdoc ITradeChainLC
    function approveLC(
        string calldata lcId,
        uint256 payoutUnits,
        string calldata rationale
    ) external override whenNotPaused {
        (bytes32 lcKey, LetterOfCreditRecord storage lc) = _getLC(lcId);
        _requireIssuingBank(lc);

        if (lc.state != TradeChainTypes.LCState.UNDER_REVIEW) {
            revert TradeChainErrors.InvalidState(lc.state);
        }
        uint64 nowTs = _requireNotExpired(lc.expiryTimestamp);

        (TradeChainTypes.VerificationOutcome currentOutcome, uint256 verifiedClaim) = documentVault
            .getActiveClaimByKey(lcKey);
        if (currentOutcome != TradeChainTypes.VerificationOutcome.PASS) {
            revert TradeChainErrors.VerificationNotPass(currentOutcome);
        }

        // Payout can never exceed escrow, the LC claim cap, or the invoice claim the verifier confirmed.
        uint256 maxAllowed = lc.escrow.escrowUnits < lc.escrow.maximumClaimUnits
            ? lc.escrow.escrowUnits
            : lc.escrow.maximumClaimUnits;
        if (verifiedClaim < maxAllowed) {
            maxAllowed = verifiedClaim;
        }
        if (payoutUnits == 0 || payoutUnits > maxAllowed) {
            revert TradeChainErrors.InvalidPayoutAmount(payoutUnits, maxAllowed);
        }

        lc.state = TradeChainTypes.LCState.APPROVED;
        lc.escrow.approvedPayoutUnits = payoutUnits;
        lc.updatedAt = nowTs;

        emit LCApproved(
            lcKey,
            lcId,
            msg.sender,
            lc.currentSubmissionVersion,
            payoutUnits,
            nowTs,
            rationale
        );
        _emitTransition(
            lcKey,
            lcId,
            "approve",
            TradeChainTypes.LCState.UNDER_REVIEW,
            TradeChainTypes.LCState.APPROVED,
            TradeChainTypes.ActorRole.ISSUING_BANK,
            nowTs,
            rationale
        );
    }

    /// @inheritdoc ITradeChainLC
    function disputeLC(
        string calldata lcId,
        string[] calldata discrepancyCodes,
        string calldata rationale
    ) external override whenNotPaused {
        (bytes32 lcKey, LetterOfCreditRecord storage lc) = _getLC(lcId);
        _requireIssuingBank(lc);

        if (lc.state != TradeChainTypes.LCState.UNDER_REVIEW) {
            revert TradeChainErrors.InvalidState(lc.state);
        }
        uint64 nowTs = _requireNotExpired(lc.expiryTimestamp);

        uint32 disputeIndex = documentVault.recordDispute(
            lcKey,
            lc.currentSubmissionVersion,
            msg.sender,
            nowTs,
            discrepancyCodes,
            rationale
        );

        lc.state = TradeChainTypes.LCState.DISPUTED;
        lc.updatedAt = nowTs;

        emit LCDisputed(
            lcKey,
            lcId,
            msg.sender,
            lc.currentSubmissionVersion,
            disputeIndex,
            discrepancyCodes,
            nowTs,
            rationale
        );
        _emitTransition(
            lcKey,
            lcId,
            "dispute",
            TradeChainTypes.LCState.UNDER_REVIEW,
            TradeChainTypes.LCState.DISPUTED,
            TradeChainTypes.ActorRole.ISSUING_BANK,
            nowTs,
            rationale
        );
    }

    // -------------------------------------------------------------------------
    // Consented Amendments (Non-Amount, Non-Expiry)
    // -------------------------------------------------------------------------

    /// @inheritdoc ITradeChainLC
    function proposeAmendment(
        string calldata lcId,
        TradeChainTypes.ProposeAmendmentParams calldata params
    ) external override whenNotPaused returns (uint32 amendmentId) {
        (bytes32 lcKey, LetterOfCreditRecord storage lc) = _getLC(lcId);
        _requireAmendableState(lc.state);
        uint64 nowTs = _requireNotExpired(lc.expiryTimestamp);

        bool isImporter = (
            msg.sender == lc.importer &&
            registry.hasParticipantRole(msg.sender, TradeChainTypes.ActorRole.IMPORTER)
        );
        bool isExporter = (
            msg.sender == lc.exporter &&
            registry.hasParticipantRole(msg.sender, TradeChainTypes.ActorRole.EXPORTER)
        );
        bool isIssuingBank = (
            msg.sender == lc.issuingBank &&
            registry.hasParticipantRole(msg.sender, TradeChainTypes.ActorRole.ISSUING_BANK)
        );
        if (!isImporter && !isExporter && !isIssuingBank) {
            revert TradeChainErrors.UnauthorizedRole(msg.sender, TradeChainTypes.ActorRole.IMPORTER);
        }

        amendmentId = documentVault.createAmendmentProposal(
            lcKey,
            msg.sender,
            isImporter,
            isExporter,
            lc.issueDate,
            lc.expiryTimestamp,
            nowTs,
            params
        );

        lc.updatedAt = nowTs;

        emit AmendmentProposed(
            lcKey,
            lcId,
            amendmentId,
            msg.sender,
            isImporter,
            isExporter,
            nowTs,
            params.rationale
        );
    }

    /// @inheritdoc ITradeChainLC
    function consentAmendment(
        string calldata lcId,
        uint32 amendmentId
    ) external override whenNotPaused {
        (bytes32 lcKey, LetterOfCreditRecord storage lc) = _getLC(lcId);
        _requireAmendableState(lc.state);
        uint64 nowTs = _requireNotExpired(lc.expiryTimestamp);

        bool isImporter;
        TradeChainTypes.ActorRole actorRole;
        if (
            msg.sender == lc.importer &&
            registry.hasParticipantRole(msg.sender, TradeChainTypes.ActorRole.IMPORTER)
        ) {
            isImporter = true;
            actorRole = TradeChainTypes.ActorRole.IMPORTER;
        } else if (
            msg.sender == lc.exporter &&
            registry.hasParticipantRole(msg.sender, TradeChainTypes.ActorRole.EXPORTER)
        ) {
            isImporter = false;
            actorRole = TradeChainTypes.ActorRole.EXPORTER;
        } else {
            revert TradeChainErrors.UnauthorizedRole(msg.sender, TradeChainTypes.ActorRole.IMPORTER);
        }

        (bool impConsent, bool expConsent) = documentVault.recordAmendmentConsent(
            lcKey,
            amendmentId,
            isImporter
        );

        lc.updatedAt = nowTs;

        emit AmendmentConsented(
            lcKey,
            lcId,
            amendmentId,
            msg.sender,
            actorRole,
            impConsent,
            expConsent,
            nowTs
        );
    }

    /// @inheritdoc ITradeChainLC
    function executeAmendment(
        string calldata lcId,
        uint32 amendmentId,
        string calldata rationale
    ) external override whenNotPaused {
        (bytes32 lcKey, LetterOfCreditRecord storage lc) = _getLC(lcId);
        _requireIssuingBank(lc);
        _requireAmendableState(lc.state);
        uint64 nowTs = _requireNotExpired(lc.expiryTimestamp);

        (
            uint64 newLatestShipmentDate,
            uint16 newPresentationDays,
            string memory proposalRationale
        ) = documentVault.markAmendmentExecuted(lcKey, amendmentId, nowTs);

        lc.latestShipmentDate = newLatestShipmentDate;
        lc.presentationDays = newPresentationDays;
        lc.amendmentCount++;
        lc.updatedAt = nowTs;

        string memory effectiveRationale = bytes(rationale).length > 0
            ? string(rationale)
            : proposalRationale;

        emit LCAmended(
            lcKey,
            lcId,
            amendmentId,
            msg.sender,
            newLatestShipmentDate,
            newPresentationDays,
            nowTs,
            effectiveRationale
        );
        emit LCLifecycleTransition(
            lcKey,
            lcId,
            "amend",
            lc.state,
            lc.state,
            msg.sender,
            TradeChainTypes.ActorRole.ISSUING_BANK,
            nowTs,
            effectiveRationale
        );
    }

    // -------------------------------------------------------------------------
    // Settlement & Expiry
    // -------------------------------------------------------------------------

    /// @inheritdoc ITradeChainLC
    function settleLC(
        string calldata lcId,
        address beneficiary,
        string calldata rationale
    ) external override whenNotPaused nonReentrant {
        (bytes32 lcKey, LetterOfCreditRecord storage lc) = _getLC(lcId);
        _requireIssuingBank(lc);

        if (lc.state != TradeChainTypes.LCState.APPROVED) {
            revert TradeChainErrors.InvalidState(lc.state);
        }
        if (beneficiary != lc.exporter) {
            revert TradeChainErrors.BeneficiaryMismatch(lc.exporter, beneficiary);
        }

        uint256 payout = lc.escrow.approvedPayoutUnits;
        uint256 locked = lc.escrow.escrowUnits;
        if (payout == 0 || payout > locked) {
            revert TradeChainErrors.InvalidPayoutAmount(payout, locked);
        }
        uint256 refund = locked - payout;
        uint64 nowTs = uint64(block.timestamp);

        lc.state = TradeChainTypes.LCState.SETTLED;
        lc.escrow.escrowUnits = 0;
        lc.escrow.exporterReleasedUnits = payout;
        lc.escrow.importerRefundedUnits = refund;
        lc.updatedAt = nowTs;

        IERC20 token = IERC20(lc.settlementToken);
        token.safeTransfer(lc.exporter, payout);
        if (refund > 0) {
            token.safeTransfer(lc.importer, refund);
        }

        emit LCSettled(
            lcKey,
            lcId,
            msg.sender,
            lc.exporter,
            lc.importer,
            payout,
            refund,
            nowTs,
            rationale
        );
        _emitTransition(
            lcKey,
            lcId,
            "settle",
            TradeChainTypes.LCState.APPROVED,
            TradeChainTypes.LCState.SETTLED,
            TradeChainTypes.ActorRole.ISSUING_BANK,
            nowTs,
            rationale
        );
    }

    /// @inheritdoc ITradeChainLC
    function expireLC(
        string calldata lcId,
        string calldata rationale
    ) external override whenNotPaused nonReentrant {
        (bytes32 lcKey, LetterOfCreditRecord storage lc) = _getLC(lcId);

        TradeChainTypes.ActorRole callerRole;
        if (
            msg.sender == lc.importer &&
            registry.hasParticipantRole(msg.sender, TradeChainTypes.ActorRole.IMPORTER)
        ) {
            callerRole = TradeChainTypes.ActorRole.IMPORTER;
        } else if (
            msg.sender == lc.issuingBank &&
            registry.hasParticipantRole(msg.sender, TradeChainTypes.ActorRole.ISSUING_BANK)
        ) {
            callerRole = TradeChainTypes.ActorRole.ISSUING_BANK;
        } else {
            revert TradeChainErrors.UnauthorizedRole(msg.sender, TradeChainTypes.ActorRole.IMPORTER);
        }

        TradeChainTypes.LCState prevState = lc.state;
        if (
            prevState == TradeChainTypes.LCState.APPROVED ||
            prevState == TradeChainTypes.LCState.SETTLED ||
            prevState == TradeChainTypes.LCState.EXPIRED
        ) {
            revert TradeChainErrors.InvalidState(prevState);
        }

        uint64 nowTs = uint64(block.timestamp);
        if (nowTs <= lc.expiryTimestamp) {
            revert TradeChainErrors.NotExpired(lc.expiryTimestamp, nowTs);
        }

        uint256 refund = lc.escrow.escrowUnits;
        lc.state = TradeChainTypes.LCState.EXPIRED;
        lc.escrow.escrowUnits = 0;
        lc.escrow.importerRefundedUnits = refund;
        lc.updatedAt = nowTs;

        if (refund > 0) {
            IERC20(lc.settlementToken).safeTransfer(lc.importer, refund);
        }

        emit LCExpiredEvent(
            lcKey,
            lcId,
            msg.sender,
            lc.importer,
            refund,
            nowTs,
            rationale
        );
        _emitTransition(
            lcKey,
            lcId,
            "expire",
            prevState,
            TradeChainTypes.LCState.EXPIRED,
            callerRole,
            nowTs,
            rationale
        );
    }

    // -------------------------------------------------------------------------
    // Pure & View Helpers
    // -------------------------------------------------------------------------

    /// @inheritdoc ITradeChainLC
    function calculateMaximumClaimUnits(
        uint256 amountUnits,
        uint16 amountToleranceBps
    ) public pure override returns (uint256) {
        if (amountUnits % 10_000 == 0) {
            uint256 amountCents = amountUnits / 10_000;
            uint256 maxClaimCents = (amountCents * (10_000 + uint256(amountToleranceBps)) + 5_000) / 10_000;
            return maxClaimCents * 10_000;
        }
        return (amountUnits * (10_000 + uint256(amountToleranceBps)) + 5_000) / 10_000;
    }

    /// @inheritdoc ITradeChainLC
    function getLCCount() external view override returns (uint256) {
        return _lcIds.length;
    }

    /// @inheritdoc ITradeChainLC
    function getAllLCIds() external view override returns (string[] memory) {
        return _lcIds;
    }

    /// @inheritdoc ITradeChainLC
    function lcExists(string calldata lcId) external view override returns (bool) {
        return _lcs[_lcKey(lcId)].exists;
    }

    /// @inheritdoc ITradeChainLC
    function getLCOverview(
        string calldata lcId
    ) external view override returns (TradeChainTypes.LCOverview memory) {
        (bytes32 lcKey, LetterOfCreditRecord storage lc) = _getLC(lcId);
        TradeChainTypes.VerificationOutcome activeOutcome = documentVault.getActiveOutcomeByKey(
            lcKey
        );

        return TradeChainTypes.LCOverview({
            lcId: lc.lcId,
            state: lc.state,
            importer: lc.importer,
            exporter: lc.exporter,
            issuingBank: lc.issuingBank,
            advisingBank: lc.advisingBank,
            currency: lc.currency,
            settlementToken: lc.settlementToken,
            amountUnits: lc.amountUnits,
            amountToleranceBps: lc.amountToleranceBps,
            latestShipmentDate: lc.latestShipmentDate,
            expiryTimestamp: lc.expiryTimestamp,
            advised: lc.advised,
            advisedAt: lc.advisedAt,
            currentSubmissionVersion: lc.currentSubmissionVersion,
            currentVerificationOutcome: activeOutcome,
            amendmentCount: lc.amendmentCount,
            disputeCount: documentVault.getDisputeCountByKey(lcKey),
            createdAt: lc.createdAt,
            updatedAt: lc.updatedAt,
            escrow: lc.escrow
        });
    }

    /// @inheritdoc ITradeChainLC
    function getEscrowStatus(
        string calldata lcId
    ) external view override returns (TradeChainTypes.EscrowAccounting memory) {
        (, LetterOfCreditRecord storage lc) = _getLC(lcId);
        return lc.escrow;
    }

    // -------------------------------------------------------------------------
    // Internal Validation & Role Helpers
    // -------------------------------------------------------------------------

    function _lcKey(string calldata lcId) private pure returns (bytes32) {
        return keccak256(bytes(lcId));
    }

    function _getLC(
        string calldata lcId
    ) private view returns (bytes32 lcKey, LetterOfCreditRecord storage lc) {
        lcKey = _lcKey(lcId);
        lc = _lcs[lcKey];
        if (!lc.exists) {
            revert TradeChainErrors.LCNotFound(lcId);
        }
    }

    function _requireImporter(LetterOfCreditRecord storage lc) private view {
        if (
            msg.sender != lc.importer ||
            !registry.hasParticipantRole(msg.sender, TradeChainTypes.ActorRole.IMPORTER)
        ) {
            revert TradeChainErrors.UnauthorizedRole(msg.sender, TradeChainTypes.ActorRole.IMPORTER);
        }
    }

    function _requireExporter(LetterOfCreditRecord storage lc) private view {
        if (
            msg.sender != lc.exporter ||
            !registry.hasParticipantRole(msg.sender, TradeChainTypes.ActorRole.EXPORTER)
        ) {
            revert TradeChainErrors.UnauthorizedRole(msg.sender, TradeChainTypes.ActorRole.EXPORTER);
        }
    }

    function _requireIssuingBank(LetterOfCreditRecord storage lc) private view {
        if (
            msg.sender != lc.issuingBank ||
            !registry.hasParticipantRole(msg.sender, TradeChainTypes.ActorRole.ISSUING_BANK)
        ) {
            revert TradeChainErrors.UnauthorizedRole(
                msg.sender,
                TradeChainTypes.ActorRole.ISSUING_BANK
            );
        }
    }

    function _requireAdvisingBank(LetterOfCreditRecord storage lc) private view {
        if (
            msg.sender != lc.advisingBank ||
            !registry.hasParticipantRole(msg.sender, TradeChainTypes.ActorRole.ADVISING_BANK)
        ) {
            revert TradeChainErrors.UnauthorizedRole(
                msg.sender,
                TradeChainTypes.ActorRole.ADVISING_BANK
            );
        }
    }

    function _requireNotExpired(uint64 expiryTimestamp) private view returns (uint64 nowTs) {
        nowTs = uint64(block.timestamp);
        if (nowTs > expiryTimestamp) {
            revert TradeChainErrors.LCExpired(expiryTimestamp, nowTs);
        }
    }

    function _requireAmendableState(TradeChainTypes.LCState state) private pure {
        if (
            state != TradeChainTypes.LCState.ISSUED &&
            state != TradeChainTypes.LCState.FUNDED &&
            state != TradeChainTypes.LCState.DISPUTED
        ) {
            revert TradeChainErrors.InvalidState(state);
        }
    }

    function _validateParties(TradeChainTypes.Parties calldata p) private view {
        if (
            p.importer == address(0) ||
            !registry.hasParticipantRole(p.importer, TradeChainTypes.ActorRole.IMPORTER)
        ) {
            revert TradeChainErrors.InvalidPartyAddress("importer", p.importer);
        }
        if (
            p.exporter == address(0) ||
            !registry.hasParticipantRole(p.exporter, TradeChainTypes.ActorRole.EXPORTER)
        ) {
            revert TradeChainErrors.InvalidPartyAddress("exporter", p.exporter);
        }
        if (
            p.issuingBank == address(0) ||
            !registry.hasParticipantRole(p.issuingBank, TradeChainTypes.ActorRole.ISSUING_BANK)
        ) {
            revert TradeChainErrors.InvalidPartyAddress("issuingBank", p.issuingBank);
        }
        if (
            p.advisingBank == address(0) ||
            !registry.hasParticipantRole(p.advisingBank, TradeChainTypes.ActorRole.ADVISING_BANK)
        ) {
            revert TradeChainErrors.InvalidPartyAddress("advisingBank", p.advisingBank);
        }
        if (p.importer == p.exporter) {
            revert TradeChainErrors.DuplicateCounterparty(p.importer, p.exporter);
        }
        if (bytes(p.applicantName).length == 0 || bytes(p.applicantCountry).length == 0) {
            revert TradeChainErrors.EmptyIdentifier("applicant");
        }
        if (bytes(p.beneficiaryName).length == 0 || bytes(p.beneficiaryCountry).length == 0) {
            revert TradeChainErrors.EmptyIdentifier("beneficiary");
        }
        if (bytes(p.issuingBankName).length == 0 || bytes(p.advisingBankName).length == 0) {
            revert TradeChainErrors.EmptyIdentifier("bankName");
        }
    }

    function _validateAndResolveFinancials(
        TradeChainTypes.FinancialTerms calldata f
    ) private view returns (address resolvedToken) {
        if (bytes(f.currency).length == 0) {
            revert TradeChainErrors.EmptyIdentifier("currency");
        }
        resolvedToken = registry.getCurrencyToken(f.currency);
        if (resolvedToken == address(0)) {
            revert TradeChainErrors.UnsupportedCurrency(f.currency, f.settlementToken);
        }
        if (f.settlementToken != address(0) && f.settlementToken != resolvedToken) {
            revert TradeChainErrors.UnsupportedCurrency(f.currency, f.settlementToken);
        }
        if (f.amountUnits == 0) {
            revert TradeChainErrors.InvalidAmount(0);
        }
        if (f.amountToleranceBps > MAX_BPS) {
            revert TradeChainErrors.InvalidTolerance(f.amountToleranceBps);
        }
        if (f.quantityToleranceBps > MAX_BPS) {
            revert TradeChainErrors.InvalidTolerance(f.quantityToleranceBps);
        }
    }

    function _validateTimeline(TradeChainTypes.TimelineTerms calldata t) private view {
        if (
            t.latestShipmentDate == 0 ||
            t.expiryTimestamp == 0 ||
            t.latestShipmentDate > t.expiryTimestamp ||
            (t.issueDate != 0 && t.issueDate > t.latestShipmentDate) ||
            t.presentationDays == 0
        ) {
            revert TradeChainErrors.InvalidTimeline(
                t.issueDate,
                t.latestShipmentDate,
                t.expiryTimestamp,
                t.presentationDays
            );
        }
        if (uint64(block.timestamp) > t.expiryTimestamp) {
            revert TradeChainErrors.LCExpired(t.expiryTimestamp, uint64(block.timestamp));
        }
    }

    function _emitTransition(
        bytes32 lcKey,
        string calldata lcId,
        string memory action,
        TradeChainTypes.LCState fromState,
        TradeChainTypes.LCState toState,
        TradeChainTypes.ActorRole actorRole,
        uint64 timestamp,
        string calldata rationale
    ) private {
        emit LCLifecycleTransition(
            lcKey,
            lcId,
            action,
            fromState,
            toState,
            msg.sender,
            actorRole,
            timestamp,
            rationale
        );
    }
}

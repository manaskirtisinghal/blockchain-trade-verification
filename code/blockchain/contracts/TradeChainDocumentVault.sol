// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {TradeChainTypes} from "./libraries/TradeChainTypes.sol";
import {TradeChainErrors} from "./libraries/TradeChainErrors.sol";

/**
 * @title TradeChainDocumentVault
 * @notice Dedicated storage and query contract for versioned off-chain trade document manifests,
 *         advising-bank presentation attestations, GenAI/rule verification records, disputes,
 *         and two-party consented amendment proposals.
 *         All state mutations are restricted exclusively to the TradeChainLC controller contract;
 *         all view functions accept human-readable `lcId` strings directly.
 */
contract TradeChainDocumentVault is Ownable {
    uint16 public constant MAX_BPS = 10_000;

    address public lcController;

    struct DocumentSubmissionRecord {
        uint32 version;
        uint64 submittedAt;
        address submittedBy;
        bytes32 bundleHash;
        bool attestedByAdvisingBank;
        uint64 attestedAt;
        string advisingBankNotes;
    }

    struct AmendmentRecord {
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

    mapping(bytes32 => TradeChainTypes.LCTermsView) private _terms;

    mapping(bytes32 => uint32) private _latestVersion;
    mapping(bytes32 => mapping(uint32 => DocumentSubmissionRecord)) private _submissions;
    mapping(bytes32 => mapping(uint32 => TradeChainTypes.SubmittedDocument[])) private _submissionDocs;
    mapping(bytes32 => mapping(uint32 => TradeChainTypes.VerificationRecord)) private _verifications;

    mapping(bytes32 => TradeChainTypes.DisputeRecord[]) private _disputes;

    mapping(bytes32 => uint32) private _proposalCount;
    mapping(bytes32 => mapping(uint32 => AmendmentRecord)) private _amendments;

    event ControllerConfigured(address indexed controller, address indexed admin);

    modifier onlyController() {
        if (msg.sender != lcController) {
            revert TradeChainErrors.UnauthorizedRole(msg.sender, TradeChainTypes.ActorRole.NONE);
        }
        _;
    }

    constructor(address admin_) Ownable(admin_ == address(0) ? msg.sender : admin_) {}

    function setLCController(address controller_) external onlyOwner {
        if (controller_ == address(0)) {
            revert TradeChainErrors.InvalidPartyAddress("controller", controller_);
        }
        lcController = controller_;
        emit ControllerConfigured(controller_, msg.sender);
    }

    // -------------------------------------------------------------------------
    // Controller-Only Write Operations
    // -------------------------------------------------------------------------

    function storeTerms(
        bytes32 lcKey,
        TradeChainTypes.CreateLCParams calldata params,
        address resolvedToken
    ) external onlyController {
        _validateGoodsAndShipment(params.goods, params.shipment);
        _validateRequiredDocuments(params.requiredDocuments);

        TradeChainTypes.LCTermsView storage dst = _terms[lcKey];
        dst.lcId = params.lcId;
        dst.parties = params.parties;
        dst.financials = TradeChainTypes.FinancialTerms({
            currency: params.financials.currency,
            settlementToken: resolvedToken,
            amountUnits: params.financials.amountUnits,
            amountToleranceBps: params.financials.amountToleranceBps,
            quantityToleranceBps: params.financials.quantityToleranceBps
        });

        dst.goods.description = params.goods.description;
        delete dst.goods.acceptedAliases;
        for (uint256 i = 0; i < params.goods.acceptedAliases.length; i++) {
            dst.goods.acceptedAliases.push(params.goods.acceptedAliases[i]);
        }
        dst.goods.hsCode = params.goods.hsCode;
        dst.goods.quantity = params.goods.quantity;
        dst.goods.unit = params.goods.unit;
        dst.goods.unitPriceUnits = params.goods.unitPriceUnits;
        dst.goods.countryOfOrigin = params.goods.countryOfOrigin;

        dst.shipment = params.shipment;
        dst.timeline = params.timeline;

        delete dst.requiredDocuments;
        for (uint256 i = 0; i < params.requiredDocuments.length; i++) {
            dst.requiredDocuments.push(params.requiredDocuments[i]);
        }
        delete dst.specialConditions;
        for (uint256 i = 0; i < params.specialConditions.length; i++) {
            dst.specialConditions.push(params.specialConditions[i]);
        }
    }

    function syncIssueDate(bytes32 lcKey, uint64 issueDate) external onlyController {
        if (_terms[lcKey].timeline.issueDate == 0) {
            _terms[lcKey].timeline.issueDate = issueDate;
        }
    }

    function recordSubmission(
        bytes32 lcKey,
        address exporter,
        uint64 nowTs,
        TradeChainTypes.SubmittedDocument[] calldata documents
    ) external onlyController returns (uint32 submissionVersion, bytes32 bundleHash) {
        if (documents.length == 0) {
            revert TradeChainErrors.EmptyDocumentSubmission();
        }
        for (uint256 i = 0; i < documents.length; i++) {
            if (bytes(documents[i].documentId).length == 0) {
                revert TradeChainErrors.InvalidDocumentEntry(i, "empty documentId");
            }
            if (bytes(documents[i].storageUri).length == 0) {
                revert TradeChainErrors.InvalidDocumentEntry(i, "empty storageUri");
            }
            if (bytes(documents[i].mimeType).length == 0) {
                revert TradeChainErrors.InvalidDocumentEntry(i, "empty mimeType");
            }
            if (documents[i].sha256Hash == bytes32(0)) {
                revert TradeChainErrors.InvalidDocumentEntry(i, "zero sha256Hash");
            }
        }

        bundleHash = computeDocumentBundleHash(documents);
        submissionVersion = ++_latestVersion[lcKey];

        DocumentSubmissionRecord storage sub = _submissions[lcKey][submissionVersion];
        sub.version = submissionVersion;
        sub.submittedAt = nowTs;
        sub.submittedBy = exporter;
        sub.bundleHash = bundleHash;

        TradeChainTypes.SubmittedDocument[] storage storedDocs = _submissionDocs[lcKey][submissionVersion];
        for (uint256 i = 0; i < documents.length; i++) {
            storedDocs.push(documents[i]);
        }
    }

    function attestSubmission(
        bytes32 lcKey,
        string calldata lcId,
        uint32 submissionVersion,
        uint64 nowTs,
        string calldata notes
    ) external onlyController {
        uint32 latest = _latestVersion[lcKey];
        if (submissionVersion == 0 || submissionVersion != latest) {
            revert TradeChainErrors.SubmissionVersionNotFound(submissionVersion, latest);
        }
        DocumentSubmissionRecord storage sub = _submissions[lcKey][submissionVersion];
        if (sub.attestedByAdvisingBank) {
            revert TradeChainErrors.AlreadyAttested(lcId, submissionVersion);
        }
        sub.attestedByAdvisingBank = true;
        sub.attestedAt = nowTs;
        sub.advisingBankNotes = notes;
    }

    function storeVerification(
        bytes32 lcKey,
        address verifier,
        uint64 nowTs,
        TradeChainTypes.RecordVerificationParams calldata params
    ) external onlyController returns (uint32 activeVersion, bytes32 activeBundleHash) {
        // A PASS must state the verified invoice claim, which later caps the bank's approval.
        if (
            params.outcome == TradeChainTypes.VerificationOutcome.NONE ||
            (params.outcome == TradeChainTypes.VerificationOutcome.PASS && params.invoiceClaimUnits == 0)
        ) {
            revert TradeChainErrors.InvalidVerificationOutcome();
        }
        if (params.aiConfidenceBps > MAX_BPS) {
            revert TradeChainErrors.InvalidConfidenceBps(params.aiConfidenceBps);
        }
        if (params.reportHash == bytes32(0)) {
            revert TradeChainErrors.EmptyIdentifier("reportHash");
        }

        activeVersion = _latestVersion[lcKey];
        activeBundleHash = _submissions[lcKey][activeVersion].bundleHash;
        if (
            activeVersion == 0 ||
            params.submissionVersion != activeVersion ||
            params.bundleHash != activeBundleHash
        ) {
            revert TradeChainErrors.StaleSubmissionVerification(
                activeVersion,
                params.submissionVersion,
                activeBundleHash,
                params.bundleHash
            );
        }

        TradeChainTypes.VerificationRecord storage rec = _verifications[lcKey][activeVersion];
        rec.submissionVersion = activeVersion;
        rec.bundleHash = activeBundleHash;
        rec.outcome = params.outcome;
        rec.invoiceClaimUnits = params.invoiceClaimUnits;
        delete rec.discrepancyCodes;
        for (uint256 i = 0; i < params.discrepancyCodes.length; i++) {
            rec.discrepancyCodes.push(params.discrepancyCodes[i]);
        }
        rec.reportHash = params.reportHash;
        rec.reportUri = params.reportUri;
        rec.aiSummaryHash = params.aiSummaryHash;
        rec.aiConfidenceBps = params.aiConfidenceBps;
        rec.verifier = verifier;
        rec.verifiedAt = nowTs;
    }

    function recordDispute(
        bytes32 lcKey,
        uint32 submissionVersion,
        address disputedBy,
        uint64 nowTs,
        string[] calldata discrepancyCodes,
        string calldata rationale
    ) external onlyController returns (uint32 disputeIndex) {
        TradeChainTypes.DisputeRecord storage disp = _disputes[lcKey].push();
        disp.submissionVersion = submissionVersion;
        for (uint256 i = 0; i < discrepancyCodes.length; i++) {
            disp.discrepancyCodes.push(discrepancyCodes[i]);
        }
        disp.rationale = rationale;
        disp.disputedBy = disputedBy;
        disp.disputedAt = nowTs;
        disputeIndex = uint32(_disputes[lcKey].length - 1);
    }

    function createAmendmentProposal(
        bytes32 lcKey,
        address proposedBy,
        bool importerConsented,
        bool exporterConsented,
        uint64 issueDate,
        uint64 expiryTimestamp,
        uint64 nowTs,
        TradeChainTypes.ProposeAmendmentParams calldata params
    ) external onlyController returns (uint32 amendmentId) {
        if (
            params.newLatestShipmentDate == 0 ||
            params.newLatestShipmentDate > expiryTimestamp ||
            (issueDate != 0 && params.newLatestShipmentDate < issueDate) ||
            params.newPresentationDays == 0
        ) {
            revert TradeChainErrors.InvalidTimeline(
                issueDate,
                params.newLatestShipmentDate,
                expiryTimestamp,
                params.newPresentationDays
            );
        }
        if (bytes(params.newGoodsDescription).length == 0) {
            revert TradeChainErrors.EmptyIdentifier("newGoodsDescription");
        }
        if (bytes(params.newPortOfLoading).length == 0) {
            revert TradeChainErrors.EmptyIdentifier("newPortOfLoading");
        }
        if (bytes(params.newPortOfDischarge).length == 0) {
            revert TradeChainErrors.EmptyIdentifier("newPortOfDischarge");
        }

        amendmentId = ++_proposalCount[lcKey];
        AmendmentRecord storage rec = _amendments[lcKey][amendmentId];
        rec.amendmentId = amendmentId;
        rec.newLatestShipmentDate = params.newLatestShipmentDate;
        rec.newPresentationDays = params.newPresentationDays;
        rec.newGoodsDescription = params.newGoodsDescription;
        rec.newAcceptedAlias = params.newAcceptedAlias;
        rec.newPortOfLoading = params.newPortOfLoading;
        rec.newPortOfDischarge = params.newPortOfDischarge;
        rec.newPartialShipmentsAllowed = params.newPartialShipmentsAllowed;
        rec.rationale = params.rationale;
        rec.proposedBy = proposedBy;
        rec.proposedAt = nowTs;
        rec.importerConsented = importerConsented;
        rec.exporterConsented = exporterConsented;
    }

    function recordAmendmentConsent(
        bytes32 lcKey,
        uint32 amendmentId,
        bool isImporter
    ) external onlyController returns (bool importerConsented, bool exporterConsented) {
        if (amendmentId == 0 || amendmentId > _proposalCount[lcKey]) {
            revert TradeChainErrors.AmendmentNotFound(amendmentId);
        }
        AmendmentRecord storage rec = _amendments[lcKey][amendmentId];
        if (rec.executed) {
            revert TradeChainErrors.AmendmentAlreadyExecuted(amendmentId);
        }
        if (isImporter) {
            rec.importerConsented = true;
        } else {
            rec.exporterConsented = true;
        }
        return (rec.importerConsented, rec.exporterConsented);
    }

    function markAmendmentExecuted(
        bytes32 lcKey,
        uint32 amendmentId,
        uint64 nowTs
    )
        external
        onlyController
        returns (
            uint64 newLatestShipmentDate,
            uint16 newPresentationDays,
            string memory proposalRationale
        )
    {
        if (amendmentId == 0 || amendmentId > _proposalCount[lcKey]) {
            revert TradeChainErrors.AmendmentNotFound(amendmentId);
        }
        AmendmentRecord storage rec = _amendments[lcKey][amendmentId];
        if (rec.executed) {
            revert TradeChainErrors.AmendmentAlreadyExecuted(amendmentId);
        }
        if (!rec.importerConsented || !rec.exporterConsented) {
            revert TradeChainErrors.MissingAmendmentConsent(
                rec.importerConsented,
                rec.exporterConsented
            );
        }
        rec.executed = true;
        rec.executedAt = nowTs;

        TradeChainTypes.LCTermsView storage t = _terms[lcKey];
        t.timeline.latestShipmentDate = rec.newLatestShipmentDate;
        t.timeline.presentationDays = rec.newPresentationDays;
        t.goods.description = rec.newGoodsDescription;
        if (bytes(rec.newAcceptedAlias).length > 0) {
            t.goods.acceptedAliases.push(rec.newAcceptedAlias);
        }
        t.shipment.portOfLoading = rec.newPortOfLoading;
        t.shipment.portOfDischarge = rec.newPortOfDischarge;
        t.shipment.partialShipmentsAllowed = rec.newPartialShipmentsAllowed;

        return (rec.newLatestShipmentDate, rec.newPresentationDays, rec.rationale);
    }

    // -------------------------------------------------------------------------
    // Public View & Pure Helpers
    // -------------------------------------------------------------------------

    function computeDocumentBundleHash(
        TradeChainTypes.SubmittedDocument[] calldata documents
    ) public pure returns (bytes32) {
        bytes32[] memory itemHashes = new bytes32[](documents.length);
        for (uint256 i = 0; i < documents.length; i++) {
            itemHashes[i] = keccak256(
                abi.encode(
                    documents[i].documentId,
                    documents[i].docType,
                    documents[i].storageUri,
                    documents[i].mimeType,
                    documents[i].sha256Hash,
                    documents[i].widthPx,
                    documents[i].heightPx
                )
            );
        }
        return keccak256(abi.encodePacked(itemHashes));
    }

    function getActiveOutcomeByKey(
        bytes32 lcKey
    ) external view returns (TradeChainTypes.VerificationOutcome) {
        uint32 latest = _latestVersion[lcKey];
        if (latest == 0) {
            return TradeChainTypes.VerificationOutcome.NONE;
        }
        return _verifications[lcKey][latest].outcome;
    }

    /// @notice Active verification outcome plus the verified invoice claim, used to cap approvals.
    function getActiveClaimByKey(
        bytes32 lcKey
    ) external view returns (TradeChainTypes.VerificationOutcome outcome, uint256 invoiceClaimUnits) {
        uint32 latest = _latestVersion[lcKey];
        if (latest == 0) {
            return (TradeChainTypes.VerificationOutcome.NONE, 0);
        }
        TradeChainTypes.VerificationRecord storage rec = _verifications[lcKey][latest];
        return (rec.outcome, rec.invoiceClaimUnits);
    }

    function getDisputeCountByKey(bytes32 lcKey) external view returns (uint32) {
        return uint32(_disputes[lcKey].length);
    }

    function getSubmission(
        string calldata lcId,
        uint32 submissionVersion
    ) external view returns (TradeChainTypes.DocumentSubmissionView memory) {
        bytes32 lcKey = keccak256(bytes(lcId));
        uint32 latest = _latestVersion[lcKey];
        if (submissionVersion == 0 || submissionVersion > latest) {
            revert TradeChainErrors.SubmissionVersionNotFound(submissionVersion, latest);
        }
        DocumentSubmissionRecord storage sub = _submissions[lcKey][submissionVersion];
        return TradeChainTypes.DocumentSubmissionView({
            version: sub.version,
            submittedAt: sub.submittedAt,
            submittedBy: sub.submittedBy,
            bundleHash: sub.bundleHash,
            documentCount: _submissionDocs[lcKey][submissionVersion].length,
            attestedByAdvisingBank: sub.attestedByAdvisingBank,
            attestedAt: sub.attestedAt,
            advisingBankNotes: sub.advisingBankNotes
        });
    }

    function getSubmissionDocuments(
        string calldata lcId,
        uint32 submissionVersion
    ) external view returns (TradeChainTypes.SubmittedDocument[] memory) {
        bytes32 lcKey = keccak256(bytes(lcId));
        uint32 latest = _latestVersion[lcKey];
        if (submissionVersion == 0 || submissionVersion > latest) {
            revert TradeChainErrors.SubmissionVersionNotFound(submissionVersion, latest);
        }
        return _submissionDocs[lcKey][submissionVersion];
    }

    function getLCTerms(
        string calldata lcId
    ) external view returns (TradeChainTypes.LCTermsView memory) {
        bytes32 lcKey = keccak256(bytes(lcId));
        if (bytes(_terms[lcKey].lcId).length == 0) {
            revert TradeChainErrors.LCNotFound(lcId);
        }
        return _terms[lcKey];
    }

    function checkDocumentCompleteness(
        string calldata lcId,
        uint32 submissionVersion
    ) external view returns (bool allSatisfied, uint256[] memory observedCounts) {
        bytes32 lcKey = keccak256(bytes(lcId));
        if (bytes(_terms[lcKey].lcId).length == 0) {
            revert TradeChainErrors.LCNotFound(lcId);
        }
        uint32 latest = _latestVersion[lcKey];
        if (submissionVersion == 0 || submissionVersion > latest) {
            revert TradeChainErrors.SubmissionVersionNotFound(submissionVersion, latest);
        }
        TradeChainTypes.SubmittedDocument[] storage docs = _submissionDocs[lcKey][submissionVersion];
        TradeChainTypes.RequiredDocumentSpec[] storage requiredSpecs = _terms[lcKey].requiredDocuments;
        uint256 reqLen = requiredSpecs.length;
        observedCounts = new uint256[](reqLen);
        allSatisfied = true;

        for (uint256 i = 0; i < reqLen; i++) {
            TradeChainTypes.DocumentType targetType = requiredSpecs[i].docType;
            uint256 count = 0;
            for (uint256 j = 0; j < docs.length; j++) {
                if (docs[j].docType == targetType) {
                    count++;
                }
            }
            observedCounts[i] = count;
            if (count < requiredSpecs[i].minimumCount) {
                allSatisfied = false;
            }
        }
    }

    function getVerification(
        string calldata lcId,
        uint32 submissionVersion
    ) external view returns (TradeChainTypes.VerificationRecord memory) {
        bytes32 lcKey = keccak256(bytes(lcId));
        uint32 latest = _latestVersion[lcKey];
        if (submissionVersion == 0 || submissionVersion > latest) {
            revert TradeChainErrors.SubmissionVersionNotFound(submissionVersion, latest);
        }
        return _verifications[lcKey][submissionVersion];
    }

    function getActiveVerification(
        string calldata lcId
    ) external view returns (TradeChainTypes.VerificationRecord memory) {
        bytes32 lcKey = keccak256(bytes(lcId));
        uint32 latest = _latestVersion[lcKey];
        if (latest == 0) {
            TradeChainTypes.VerificationRecord memory empty;
            return empty;
        }
        return _verifications[lcKey][latest];
    }

    function getDisputes(
        string calldata lcId
    ) external view returns (TradeChainTypes.DisputeRecord[] memory) {
        return _disputes[keccak256(bytes(lcId))];
    }

    function getAmendmentCount(string calldata lcId) external view returns (uint32) {
        return _proposalCount[keccak256(bytes(lcId))];
    }

    function getAmendment(
        string calldata lcId,
        uint32 amendmentId
    ) external view returns (TradeChainTypes.AmendmentView memory) {
        bytes32 lcKey = keccak256(bytes(lcId));
        if (amendmentId == 0 || amendmentId > _proposalCount[lcKey]) {
            revert TradeChainErrors.AmendmentNotFound(amendmentId);
        }
        AmendmentRecord storage rec = _amendments[lcKey][amendmentId];
        return TradeChainTypes.AmendmentView({
            amendmentId: rec.amendmentId,
            newLatestShipmentDate: rec.newLatestShipmentDate,
            newPresentationDays: rec.newPresentationDays,
            newGoodsDescription: rec.newGoodsDescription,
            newAcceptedAlias: rec.newAcceptedAlias,
            newPortOfLoading: rec.newPortOfLoading,
            newPortOfDischarge: rec.newPortOfDischarge,
            newPartialShipmentsAllowed: rec.newPartialShipmentsAllowed,
            rationale: rec.rationale,
            proposedBy: rec.proposedBy,
            proposedAt: rec.proposedAt,
            importerConsented: rec.importerConsented,
            exporterConsented: rec.exporterConsented,
            executed: rec.executed,
            executedAt: rec.executedAt
        });
    }

    function _validateGoodsAndShipment(
        TradeChainTypes.GoodsTerms calldata g,
        TradeChainTypes.ShipmentTerms calldata s
    ) private pure {
        if (bytes(g.description).length == 0) {
            revert TradeChainErrors.EmptyIdentifier("goods.description");
        }
        if (g.quantity == 0) {
            revert TradeChainErrors.InvalidQuantity(0);
        }
        if (bytes(g.unit).length == 0 || bytes(g.countryOfOrigin).length == 0) {
            revert TradeChainErrors.EmptyIdentifier("goods.unitOrOrigin");
        }
        if (
            bytes(s.portOfLoading).length == 0 ||
            bytes(s.portOfDischarge).length == 0 ||
            bytes(s.incoterm).length == 0
        ) {
            revert TradeChainErrors.EmptyIdentifier("shipment");
        }
    }

    function _validateRequiredDocuments(
        TradeChainTypes.RequiredDocumentSpec[] calldata specs
    ) private pure {
        if (specs.length == 0) {
            revert TradeChainErrors.EmptyRequiredDocuments();
        }
        for (uint256 i = 0; i < specs.length; i++) {
            if (specs[i].minimumCount == 0) {
                revert TradeChainErrors.InvalidRequiredDocumentCount(specs[i].docType);
            }
        }
    }
}

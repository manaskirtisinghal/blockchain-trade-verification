// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {TradeChainTypes} from "./TradeChainTypes.sol";

/**
 * @title TradeChainErrors
 * @notice Custom errors for TradeChainLC and TradeStablecoin, mapped directly to
 *         the error codes specified in lifecycle/fixtures/LIFE-001..016.json.
 */
library TradeChainErrors {
    /// @dev Maps to fixture error_code: UNAUTHORIZED_ROLE
    error UnauthorizedRole(address caller, TradeChainTypes.ActorRole requiredRole);

    /// @dev Maps to fixture error_code: INVALID_STATE
    error InvalidState(TradeChainTypes.LCState currentState);

    error EmptyIdentifier(string field);
    error LCAlreadyExists(string lcId);
    error LCNotFound(string lcId);
    error InvalidPartyAddress(string partyField, address account);
    error DuplicateCounterparty(address importer, address exporter);
    error UnsupportedCurrency(string currency, address token);
    error InvalidTokenDecimals(address token, uint8 actualDecimals);
    error InvalidAmount(uint256 amount);
    error InvalidTolerance(uint16 toleranceBps);
    error InvalidQuantity(uint256 quantity);
    error InvalidTimeline(uint64 issueDate, uint64 latestShipmentDate, uint64 expiryTimestamp, uint16 presentationDays);
    error EmptyRequiredDocuments();
    error InvalidRequiredDocumentCount(TradeChainTypes.DocumentType docType);

    /// @dev Maps to fixture error_code: FUNDING_AMOUNT_MISMATCH
    error FundingAmountMismatch(uint256 expectedUnits, uint256 providedUnits);

    /// @dev Maps to fixture error_code: LC_EXPIRED
    error LCExpired(uint64 expiryTimestamp, uint64 currentTimestamp);

    /// @dev Maps to fixture error_code: NOT_EXPIRED
    error NotExpired(uint64 expiryTimestamp, uint64 currentTimestamp);

    error EmptyDocumentSubmission();
    error InvalidDocumentEntry(uint256 index, string reason);
    error SubmissionVersionNotFound(uint32 requestedVersion, uint32 latestVersion);
    error AlreadyAdvised(string lcId);
    error AlreadyAttested(string lcId, uint32 submissionVersion);

    error StaleSubmissionVerification(
        uint32 expectedVersion,
        uint32 providedVersion,
        bytes32 expectedBundleHash,
        bytes32 providedBundleHash
    );
    error InvalidVerificationOutcome();
    error InvalidConfidenceBps(uint16 confidenceBps);

    /// @dev Maps to fixture error_code: VERIFICATION_NOT_PASS
    error VerificationNotPass(TradeChainTypes.VerificationOutcome currentOutcome);

    error InvalidPayoutAmount(uint256 payoutUnits, uint256 maxAllowedUnits);

    /// @dev Maps to fixture error_code: BENEFICIARY_MISMATCH
    error BeneficiaryMismatch(address expectedBeneficiary, address providedPayee);

    error AmendmentNotFound(uint32 amendmentId);
    error AmendmentAlreadyExecuted(uint32 amendmentId);

    /// @dev Maps to fixture error_code: MISSING_AMENDMENT_CONSENT
    error MissingAmendmentConsent(bool importerConsented, bool exporterConsented);

    error FaucetDisabled();
}

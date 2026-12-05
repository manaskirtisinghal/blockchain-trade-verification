// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";

import {ITradeChainRegistry} from "./interfaces/ITradeChainRegistry.sol";
import {TradeChainTypes} from "./libraries/TradeChainTypes.sol";
import {TradeChainErrors} from "./libraries/TradeChainErrors.sol";

/**
 * @title TradeChainRegistry
 * @notice Manages TradeChain's 4 business roles (IMPORTER, EXPORTER, ISSUING_BANK, ADVISING_BANK),
 *         the separate GenAI VERIFIER service role, system pause controls, and 6-decimal settlement
 *         currency token mappings (USD, EUR, GBP).
 */
contract TradeChainRegistry is ITradeChainRegistry, AccessControl, Pausable {
    bytes32 public constant IMPORTER_ROLE = keccak256("IMPORTER_ROLE");
    bytes32 public constant EXPORTER_ROLE = keccak256("EXPORTER_ROLE");
    bytes32 public constant ISSUING_BANK_ROLE = keccak256("ISSUING_BANK_ROLE");
    bytes32 public constant ADVISING_BANK_ROLE = keccak256("ADVISING_BANK_ROLE");
    bytes32 public constant VERIFIER_ROLE = keccak256("VERIFIER_ROLE");

    uint8 public constant REQUIRED_TOKEN_DECIMALS = 6;

    mapping(bytes32 => address) private _currencyTokens;

    constructor(address admin_) {
        address resolvedAdmin = admin_ == address(0) ? msg.sender : admin_;
        _grantRole(DEFAULT_ADMIN_ROLE, resolvedAdmin);
    }

    function paused() public view override(ITradeChainRegistry, Pausable) returns (bool) {
        return super.paused();
    }

    function pause() external onlyRole(DEFAULT_ADMIN_ROLE) {
        _pause();
    }

    function unpause() external onlyRole(DEFAULT_ADMIN_ROLE) {
        _unpause();
    }

    /// @inheritdoc ITradeChainRegistry
    function registerCurrencyToken(
        string calldata currency,
        address token
    ) external override onlyRole(DEFAULT_ADMIN_ROLE) {
        if (bytes(currency).length == 0) {
            revert TradeChainErrors.EmptyIdentifier("currency");
        }
        if (token == address(0)) {
            revert TradeChainErrors.UnsupportedCurrency(currency, token);
        }
        uint8 actualDecimals = IERC20Metadata(token).decimals();
        if (actualDecimals != REQUIRED_TOKEN_DECIMALS) {
            revert TradeChainErrors.InvalidTokenDecimals(token, actualDecimals);
        }

        bytes32 currencyHash = keccak256(bytes(currency));
        _currencyTokens[currencyHash] = token;
        emit CurrencyTokenRegistered(currencyHash, currency, token, msg.sender);
    }

    /// @inheritdoc ITradeChainRegistry
    function getCurrencyToken(string calldata currency) external view override returns (address) {
        return _currencyTokens[keccak256(bytes(currency))];
    }

    /// @inheritdoc ITradeChainRegistry
    function grantParticipantRole(
        address account,
        TradeChainTypes.ActorRole role
    ) public override onlyRole(DEFAULT_ADMIN_ROLE) {
        if (account == address(0)) {
            revert TradeChainErrors.InvalidPartyAddress("account", account);
        }
        _grantRole(_roleToBytes32(role), account);
        emit ParticipantRoleGranted(account, role, msg.sender);
    }

    /// @inheritdoc ITradeChainRegistry
    function revokeParticipantRole(
        address account,
        TradeChainTypes.ActorRole role
    ) external override onlyRole(DEFAULT_ADMIN_ROLE) {
        if (account == address(0)) {
            revert TradeChainErrors.InvalidPartyAddress("account", account);
        }
        _revokeRole(_roleToBytes32(role), account);
        emit ParticipantRoleRevoked(account, role, msg.sender);
    }

    /// @inheritdoc ITradeChainRegistry
    function grantParticipantRoles(
        address[] calldata accounts,
        TradeChainTypes.ActorRole[] calldata roles
    ) external override onlyRole(DEFAULT_ADMIN_ROLE) {
        if (accounts.length != roles.length) {
            revert TradeChainErrors.InvalidAmount(accounts.length);
        }
        for (uint256 i = 0; i < accounts.length; i++) {
            grantParticipantRole(accounts[i], roles[i]);
        }
    }

    /// @inheritdoc ITradeChainRegistry
    function hasParticipantRole(
        address account,
        TradeChainTypes.ActorRole role
    ) external view override returns (bool) {
        return hasRole(_roleToBytes32(role), account);
    }

    /// @inheritdoc ITradeChainRegistry
    function getActorRoles(address account) external view override returns (bool[6] memory roles) {
        roles[0] = hasRole(DEFAULT_ADMIN_ROLE, account);
        roles[1] = hasRole(IMPORTER_ROLE, account);
        roles[2] = hasRole(EXPORTER_ROLE, account);
        roles[3] = hasRole(ISSUING_BANK_ROLE, account);
        roles[4] = hasRole(ADVISING_BANK_ROLE, account);
        roles[5] = hasRole(VERIFIER_ROLE, account);
    }

    function _roleToBytes32(TradeChainTypes.ActorRole role) private pure returns (bytes32) {
        if (role == TradeChainTypes.ActorRole.IMPORTER) return IMPORTER_ROLE;
        if (role == TradeChainTypes.ActorRole.EXPORTER) return EXPORTER_ROLE;
        if (role == TradeChainTypes.ActorRole.ISSUING_BANK) return ISSUING_BANK_ROLE;
        if (role == TradeChainTypes.ActorRole.ADVISING_BANK) return ADVISING_BANK_ROLE;
        if (role == TradeChainTypes.ActorRole.VERIFIER) return VERIFIER_ROLE;
        revert TradeChainErrors.UnauthorizedRole(address(0), role);
    }
}

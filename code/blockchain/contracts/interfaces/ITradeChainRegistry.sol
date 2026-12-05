// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {TradeChainTypes} from "../libraries/TradeChainTypes.sol";

/**
 * @title ITradeChainRegistry
 * @notice Interface for TradeChain role-based access control, pause state, and 6-decimal currency registry.
 */
interface ITradeChainRegistry {
    event CurrencyTokenRegistered(
        bytes32 indexed currencyHash,
        string currency,
        address indexed token,
        address indexed admin
    );

    event ParticipantRoleGranted(
        address indexed account,
        TradeChainTypes.ActorRole indexed role,
        address indexed admin
    );

    event ParticipantRoleRevoked(
        address indexed account,
        TradeChainTypes.ActorRole indexed role,
        address indexed admin
    );

    function paused() external view returns (bool);

    function registerCurrencyToken(string calldata currency, address token) external;

    function getCurrencyToken(string calldata currency) external view returns (address);

    function grantParticipantRole(address account, TradeChainTypes.ActorRole role) external;

    function revokeParticipantRole(address account, TradeChainTypes.ActorRole role) external;

    function grantParticipantRoles(
        address[] calldata accounts,
        TradeChainTypes.ActorRole[] calldata roles
    ) external;

    function hasParticipantRole(
        address account,
        TradeChainTypes.ActorRole role
    ) external view returns (bool);

    function getActorRoles(address account) external view returns (bool[6] memory roles);
}

// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {TradeChainErrors} from "./libraries/TradeChainErrors.sol";

/**
 * @title TradeStablecoin
 * @notice Synthetic 6-decimal settlement token (USD / EUR / GBP) for TradeChain escrow.
 *         Matches FAQ Q34 and How_To_Use_Data.md (`mock_token_decimals = 6`, so 105,000.00 = 105_000_000_000).
 */
contract TradeStablecoin is ERC20, AccessControl {
    bytes32 public constant MINTER_ROLE = keccak256("MINTER_ROLE");
    uint8 private constant TOKEN_DECIMALS = 6;
    uint256 public constant MAX_FAUCET_MINT = 10_000_000 * (10 ** TOKEN_DECIMALS);

    string public currencyCode;
    bool public faucetEnabled;

    event FaucetConfigUpdated(bool enabled, address indexed admin);

    constructor(
        string memory name_,
        string memory symbol_,
        string memory currencyCode_,
        address admin_,
        bool faucetEnabled_
    ) ERC20(name_, symbol_) {
        if (bytes(currencyCode_).length == 0) {
            revert TradeChainErrors.EmptyIdentifier("currencyCode");
        }
        address resolvedAdmin = admin_ == address(0) ? msg.sender : admin_;
        currencyCode = currencyCode_;
        faucetEnabled = faucetEnabled_;

        _grantRole(DEFAULT_ADMIN_ROLE, resolvedAdmin);
        _grantRole(MINTER_ROLE, resolvedAdmin);
    }

    function decimals() public pure override returns (uint8) {
        return TOKEN_DECIMALS;
    }

    /// @notice Authorized minting for test/demo treasury provisioning.
    function mint(address to, uint256 amountUnits) external onlyRole(MINTER_ROLE) {
        _mint(to, amountUnits);
    }

    /// @notice Optional local-chain demo faucet (can be disabled via constructor or admin).
    function claimDemoFunds(uint256 amountUnits) external {
        if (!faucetEnabled) {
            revert TradeChainErrors.FaucetDisabled();
        }
        if (amountUnits == 0 || amountUnits > MAX_FAUCET_MINT) {
            revert TradeChainErrors.InvalidAmount(amountUnits);
        }
        _mint(msg.sender, amountUnits);
    }

    function setFaucetEnabled(bool enabled) external onlyRole(DEFAULT_ADMIN_ROLE) {
        faucetEnabled = enabled;
        emit FaucetConfigUpdated(enabled, msg.sender);
    }
}

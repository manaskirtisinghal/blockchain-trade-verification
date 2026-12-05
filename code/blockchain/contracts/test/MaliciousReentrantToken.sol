// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ITradeChainLC} from "../interfaces/ITradeChainLC.sol";

/**
 * @title MaliciousReentrantToken
 * @notice Test-only 6-decimal ERC-20 token that attempts a reentrant call back into
 *         TradeChainLC during `transfer` to verify ReentrancyGuard + CEI protection.
 */
contract MaliciousReentrantToken is ERC20 {
    address public targetLC;
    string public targetLcId;
    address public targetBeneficiary;
    bool public attackOnTransfer;

    constructor() ERC20("Malicious Reentrant USD", "malUSD") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function configureAttack(
        address targetLC_,
        string calldata lcId_,
        address beneficiary_,
        bool enabled_
    ) external {
        targetLC = targetLC_;
        targetLcId = lcId_;
        targetBeneficiary = beneficiary_;
        attackOnTransfer = enabled_;
    }

    function transfer(address to, uint256 value) public override returns (bool) {
        if (attackOnTransfer && targetLC != address(0)) {
            attackOnTransfer = false;
            // Attempt reentrant settleLC during payout transfer
            ITradeChainLC(targetLC).settleLC(
                targetLcId,
                targetBeneficiary,
                "Reentrant attack attempt"
            );
        }
        return super.transfer(to, value);
    }
}

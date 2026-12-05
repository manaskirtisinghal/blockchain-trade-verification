// Chain access with viem. Signing uses the PUBLIC Hardhat development
// mnemonic and is enabled only on the local chain (31337) — this is a demo
// convenience, never a key-management design. Each role maps to the account
// the deploy script granted that role; the mapping is checked against the
// deployment manifest before any transaction is signed.
import { createPublicClient, createWalletClient, defineChain, getAddress, http } from 'viem'
import { mnemonicToAccount } from 'viem/accounts'
import lcAbiJson from '../abi/TradeChainLC.json'
import tokenAbiJson from '../abi/TradeStablecoin.json'

export const lcAbi = lcAbiJson.abi
export const tokenAbi = tokenAbiJson.abi
export const LOCAL_CHAIN_ID = 31337
const HARDHAT_MNEMONIC = 'test test test test test test test test test test test junk'
export const ROLE_ACCOUNT_INDEX = { IMPORTER: 1, EXPORTER: 2, ISSUING_BANK: 3, ADVISING_BANK: 4 }

export function createChain(config) {
  const chain = defineChain({
    id: config.chainId,
    name: config.network || 'TradeChain local',
    nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
    rpcUrls: { default: { http: [`${window.location.origin}/rpc`] } },
  })
  const transport = http(`${window.location.origin}/rpc`)
  const publicClient = createPublicClient({ chain, transport })
  const lcAddress = getAddress(config.contracts.TradeChainLC)

  function account(role) {
    if (config.chainId !== LOCAL_CHAIN_ID) {
      throw new Error('Signing is only enabled on the local Hardhat chain (31337).')
    }
    const index = ROLE_ACCOUNT_INDEX[role]
    if (index === undefined) throw new Error(`No signer for role ${role}`)
    const acct = mnemonicToAccount(HARDHAT_MNEMONIC, { addressIndex: index })
    if (acct.address.toLowerCase() !== String(config.actors[role]).toLowerCase()) {
      throw new Error(`Dev key for ${role} does not match the deployed actor ${config.actors[role]}`)
    }
    return acct
  }

  async function write(role, { address = lcAddress, abi = lcAbi, functionName, args }) {
    const acct = account(role)
    const wallet = createWalletClient({ account: acct, chain, transport })
    // Simulate first: reverts surface as decoded custom errors (e.g. InvalidState).
    const { request } = await publicClient.simulateContract({ account: acct, address, abi, functionName, args })
    const estimate = await publicClient.estimateContractGas({ account: acct, address, abi, functionName, args })
    // Local node estimates have proven exact to the unit for cross-contract writes; add headroom.
    const hash = await wallet.writeContract({ ...request, gas: (estimate * 13n) / 10n + 50_000n })
    const receipt = await publicClient.waitForTransactionReceipt({ hash })
    if (receipt.status !== 'success') throw new Error(`Transaction ${hash} reverted`)
    return receipt
  }

  const read = (functionName, args = [], { address = lcAddress, abi = lcAbi } = {}) =>
    publicClient.readContract({ address, abi, functionName, args })

  async function chainTime() {
    const block = await publicClient.getBlock({ blockTag: 'latest' })
    return Number(block.timestamp)
  }

  // Demo clock (local chain only): the synthetic dataset's trade dates are in 2026.
  async function advanceTo(unixSeconds) {
    if (config.chainId !== LOCAL_CHAIN_ID) throw new Error('Clock control is local-only')
    const now = await chainTime()
    if (unixSeconds <= now) throw new Error('Chain time only moves forward')
    await publicClient.request({ method: 'evm_setNextBlockTimestamp', params: [unixSeconds] })
    await publicClient.request({ method: 'evm_mine', params: [] })
  }

  return { publicClient, lcAddress, account, write, read, chainTime, advanceTo }
}

export function errorMessage(err) {
  if (!err) return ''
  // viem: prefer the decoded custom error ("InvalidState(4)") over the long message.
  const decoded = err.cause?.data?.errorName
    ? `${err.cause.data.errorName}(${(err.cause.data.args || []).map(String).join(', ')})`
    : null
  return decoded || err.shortMessage || err.message || String(err)
}

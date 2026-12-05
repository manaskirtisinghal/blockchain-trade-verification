// Chain access with viem. Signing uses the PUBLIC Hardhat development
// mnemonic and is enabled only on the local chain (31337) — this is a demo
// convenience, never a key-management design. Each role maps to the account
// the deploy script granted that role; the mapping is checked against the
// deployment manifest before any transaction is signed.
import { createPublicClient, createWalletClient, defineChain, getAddress, http } from 'viem'
import { mnemonicToAccount } from 'viem/accounts'
import lcAbiJson from '../abi/TradeChainLC.json'
import tokenAbiJson from '../abi/TradeStablecoin.json'
import { logger } from './logger'

export const lcAbi = lcAbiJson.abi
export const tokenAbi = tokenAbiJson.abi
export const LOCAL_CHAIN_ID = 31337
const HARDHAT_MNEMONIC = 'test test test test test test test test test test test junk'
export const ROLE_ACCOUNT_INDEX = { IMPORTER: 1, EXPORTER: 2, ISSUING_BANK: 3, ADVISING_BANK: 4 }

export function createChain(config) {
  const rpcUrl = `${window.location.origin}/rpc`
  const chain = defineChain({
    id: config.chainId,
    name: config.network || 'TradeChain local',
    nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
    rpcUrls: { default: { http: [rpcUrl] } },
  })
  const transport = http(rpcUrl)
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

  /**
   * Execute a state-changing contract write with lifecycle callbacks:
   *   1. onSubmitted(hash)
   *   2. onConfirmed(receipt)
   * Never claims confirmation before receipt.status === 'success'.
   */
  async function write(role, { address = lcAddress, abi = lcAbi, functionName, args, onSubmitted, onConfirmed }) {
    const acct = account(role)
    const wallet = createWalletClient({ account: acct, chain, transport })
    logger.info('CHAIN', `Simulating ${functionName}`, { role, address, account: acct.address })
    const { request } = await publicClient.simulateContract({ account: acct, address, abi, functionName, args })
    const estimate = await publicClient.estimateContractGas({ account: acct, address, abi, functionName, args })
    const hash = await wallet.writeContract({ ...request, gas: (estimate * 13n) / 10n + 50_000n })
    logger.info('CHAIN', `Submitted ${functionName}`, { role, hash })
    if (onSubmitted) onSubmitted(hash)
    const receipt = await publicClient.waitForTransactionReceipt({ hash })
    if (receipt.status !== 'success') {
      logger.error('CHAIN', `Transaction reverted for ${functionName}`, { hash, status: receipt.status })
      throw new Error(`Transaction ${hash} reverted`)
    }
    logger.info('CHAIN', `Confirmed ${functionName}`, {
      hash,
      blockNumber: Number(receipt.blockNumber),
      gasUsed: receipt.gasUsed?.toString(),
    })
    if (onConfirmed) onConfirmed(receipt)
    return receipt
  }

  const read = (functionName, args = [], { address = lcAddress, abi = lcAbi } = {}) =>
    publicClient.readContract({ address, abi, functionName, args })

  async function chainTime() {
    const block = await publicClient.getBlock({ blockTag: 'latest' })
    return Number(block.timestamp)
  }

  async function blockNumber() {
    const block = await publicClient.getBlock({ blockTag: 'latest' })
    return Number(block.number)
  }

  // Demo clock (local chain only): the synthetic dataset's trade dates are in 2026.
  async function advanceTo(unixSeconds) {
    if (config.chainId !== LOCAL_CHAIN_ID) throw new Error('Clock control is local-only')
    const now = await chainTime()
    if (unixSeconds <= now) throw new Error('Chain time only moves forward')
    await publicClient.request({ method: 'evm_setNextBlockTimestamp', params: [unixSeconds] })
    await publicClient.request({ method: 'evm_mine', params: [] })
    logger.info('CHAIN', 'Advanced local EVM clock', { to: unixSeconds })
  }

  return { publicClient, lcAddress, account, write, read, chainTime, blockNumber, advanceTo }
}

export function errorMessage(err) {
  if (!err) return ''
  const decoded = err.cause?.data?.errorName
    ? `${err.cause.data.errorName}(${(err.cause.data.args || []).map(String).join(', ')})`
    : null
  return decoded || err.shortMessage || err.message || String(err)
}

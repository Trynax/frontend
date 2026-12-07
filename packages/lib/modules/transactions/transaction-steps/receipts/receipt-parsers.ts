import { getNativeAssetAddress, getNetworkConfig } from '@repo/lib/config/app.config'
import { BPT_DECIMALS } from '@repo/lib/modules/pool/pool.constants'
import type { GqlChain } from '@repo/lib/shared/services/api/generated/graphql'
import { bn } from '@repo/lib/shared/utils/numbers'
import { HumanAmount, vaultExtensionAbi_V3 } from '@frontier-fi/sdk'
import { Address, Log, erc20Abi, formatUnits, parseAbiItem, parseAbi, parseEventLogs } from 'viem'
import { HumanTokenAmount } from '../../../tokens/token.types'
import { emptyAddress } from '../../../web3/contracts/wagmi-helpers'
import { ProtocolVersion } from '@repo/lib/modules/pool/pool.types'
import { ApiToken } from '@repo/lib/modules/tokens/token.types'
import { isSameAddress } from '@repo/lib/shared/utils/addresses'

type ParseProps = {
  receiptLogs: Log[]
  chain: GqlChain
  userAddress?: Address
  txValue: bigint
  getToken: (address: Address, chain: GqlChain) => ApiToken | undefined
  protocolVersion: ProtocolVersion
}

export type ParseReceipt =
  | typeof parseAddLiquidityReceipt
  | typeof parseRemoveLiquidityReceipt
  | typeof parseSwapReceipt
  | typeof parsePoolCreationReceipt
  | typeof parseRecoveryModeChangedReceipt

export function parseAddLiquidityReceipt({
  chain,
  receiptLogs,
  userAddress,
  txValue,
  getToken,
}: ParseProps) {
  const nativeAssetSent = txValue || 0n

  const sentErc20Tokens: HumanTokenAmount[] = getOutgoingLogs(receiptLogs, userAddress).map(log => {
    const tokenDecimals = getToken(log.address, chain)?.decimals
    return _toHumanAmount(log.address, log.args.value, tokenDecimals)
  })

  const sentTokens = bn(nativeAssetSent).gt(0)
    ? [...sentErc20Tokens, _toHumanAmount(getNativeAssetAddress(chain), nativeAssetSent, 18)]
    : sentErc20Tokens

  const receivedBptAmount = getIncomingLogs(receiptLogs, userAddress)?.[0]?.args?.value
  const receivedBptUnits = formatUnits(receivedBptAmount || 0n, BPT_DECIMALS)

  return {
    sentTokens: filterEdgeCases(sentTokens),
    receivedBptUnits,
  }
}

export function parseRemoveLiquidityReceipt({
  receiptLogs,
  userAddress,
  chain,
  getToken,
}: ParseProps) {
  const nativeAssetReceived =
    (getIncomingWithdrawals(receiptLogs, chain, userAddress) as bigint) || 0n

  const receivedErc20Tokens: HumanTokenAmount[] = getIncomingLogs(receiptLogs, userAddress).map(
    log => {
      const tokenDecimals = getToken(log.address, chain)?.decimals
      return _toHumanAmount(log.address, log.args.value, tokenDecimals)
    }
  )

  const receivedTokens = bn(nativeAssetReceived).gt(0)
    ? [
        ...receivedErc20Tokens,
        _toHumanAmount(getNativeAssetAddress(chain), nativeAssetReceived, 18),
      ]
    : receivedErc20Tokens

  const sentBptAmount = getOutgoingLogs(receiptLogs, userAddress)?.[0]?.args?.value
  const sentBptUnits = formatUnits(sentBptAmount || 0n, BPT_DECIMALS)

  return {
    receivedTokens: filterEdgeCases(receivedTokens),
    sentBptUnits,
  }
}

export function parseSwapReceipt({
  receiptLogs,
  userAddress,
  chain,
  getToken,
  txValue,
}: ParseProps) {
  /**
   * GET SENT AMOUNT
   */
  const nativeAssetSent = txValue

  const outgoingData = getOutgoingLogs(receiptLogs, userAddress)[0]
  const sentTokenValue = outgoingData?.args?.value || 0n
  const sentTokenAddress = outgoingData?.address
  const sentToken = sentTokenAddress ? getToken(sentTokenAddress, chain) : undefined

  const sentHumanAmountWithAddress: HumanTokenAmount =
    bn(sentTokenValue).gt(0) && sentTokenAddress
      ? _toHumanAmount(sentTokenAddress, outgoingData?.args?.value, sentToken?.decimals)
      : bn(nativeAssetSent).gt(0)
        ? _toHumanAmount(getNativeAssetAddress(chain), nativeAssetSent, 18)
        : { tokenAddress: emptyAddress, humanAmount: '0' as HumanAmount }

  /**
   * GET RECEIVED AMOUNT
   */
  const nativeAssetReceived =
    (getIncomingWithdrawals(receiptLogs, chain, userAddress) as bigint) || 0n

  const incomingData = getIncomingLogs(receiptLogs, userAddress)[0]
  const receivedTokenValue = incomingData?.args?.value || 0n
  const receivedTokenAddress = incomingData?.address
  const receivedToken = receivedTokenAddress ? getToken(receivedTokenAddress, chain) : undefined

  const receivedHumanAmountWithAddress =
    bn(receivedTokenValue).gt(0) && receivedTokenAddress
      ? _toHumanAmount(receivedTokenAddress, receivedTokenValue, receivedToken?.decimals)
      : bn(nativeAssetReceived).gt(0)
        ? _toHumanAmount(getNativeAssetAddress(chain), nativeAssetReceived, 18)
        : { tokenAddress: emptyAddress, humanAmount: '0' as HumanAmount }

  return {
    sentToken: sentHumanAmountWithAddress,
    receivedToken: receivedHumanAmountWithAddress,
  }
}

export function parsePoolCreationReceipt({ receiptLogs, chain }: ParseProps) {
  const { vaultV3 } = getNetworkConfig(chain).contracts.balancer

  if (vaultV3) {
    const registeredLogs = parseEventLogs({
      abi: vaultExtensionAbi_V3,
      eventName: 'PoolRegistered',
      logs: receiptLogs.filter(log => isSameAddress(log.address, vaultV3)),
    })

    if (registeredLogs[0]) {
      return { poolAddress: registeredLogs[0].args.pool }
    }
  }

  const logs = parseEventLogs({
    abi: parseAbi(['event PoolCreated(address indexed pool)']),
    logs: receiptLogs,
  })

  const log = logs.find(() => !vaultV3)

  if (!log) return { poolAddress: undefined }

  return { poolAddress: log.args.pool }
}

export function parseRecoveryModeChangedReceipt({ receiptLogs }: ParseProps) {
  const logs = parseEventLogs({
    abi: [
      parseAbiItem('event PoolRecoveryModeStateChanged(address indexed pool, bool recoveryMode)'),
    ],
    logs: receiptLogs,
  })

  return {
    enabled: logs[0]?.args?.recoveryMode || false,
  }
}

/*
  rawValue and tokenDecimals should always be valid so we use default values to avoid complex error handling
*/
function _toHumanAmount(
  tokenAddress: Address,
  rawValue = 0n,
  tokenDecimals = BPT_DECIMALS
): HumanTokenAmount {
  const humanAmount = formatUnits(rawValue, tokenDecimals)
  return { tokenAddress: tokenAddress, humanAmount: humanAmount }
}

function getOutgoingLogs(logs: Log[], userAddress?: Address) {
  if (!userAddress) return []
  return parseEventLogs({
    abi: erc20Abi,
    logs: logs,
    eventName: 'Transfer',
    args: {
      from: userAddress,
    },
  })
}

function getIncomingLogs(logs: Log[], userAddress?: Address) {
  if (!userAddress) return []
  return parseEventLogs({
    abi: erc20Abi,
    logs: logs,
    eventName: 'Transfer',
    args: {
      to: userAddress,
    },
  })
}

function getIncomingWithdrawals(logs: Log[], chain: GqlChain, userAddress?: Address) {
  if (!userAddress) return undefined
  const networkConfig = getNetworkConfig(chain)

  const from = [
    networkConfig.contracts.balancer.batchRouter,
    networkConfig.contracts.balancer.router,
  ].filter(address => address !== undefined)

  // Catches when the wNativeAsset is withdrawn from the vault, assumption is
  // that his means the user is getting the same value in the native asset.
  return parseEventLogs({
    abi: [parseAbiItem('event Withdrawal(address indexed src, uint256 wad)')],
    args: { src: from },
    logs: logs,
  })[0]?.args?.wad
}

function filterEdgeCases(tokens: HumanTokenAmount[]) {
  // ERC-20: Monerium EURe (Mainnet) forwards calls from frontend ERC-20 to controller proxy,
  // emitting duplicate Transfer events.
  const mainnetEUReAddress = '0x39b8B6385416f4cA36a20319F70D28621895279D'

  return tokens.filter(t => !isSameAddress(t.tokenAddress, mainnetEUReAddress))
}

import { Address, erc20Abi, formatUnits, Log, parseEventLogs } from 'viem'
import { isSameAddress } from '@repo/lib/shared/utils/addresses'
import { ApiSorPath, BatchRouterPath, BatchRouterPathWithLimit, ZapLeg } from './zap.types'
import { HumanTokenAmountWithSymbol } from '../tokens/token.types'
import { HumanAmount } from '@frontier-fi/sdk'

const WEIGHT_SCALE = 10n ** 18n

/**
 * Splits `amountInRaw` of token in across legs so that, after swapping, the amounts received are
 * proportional to each leg's `proportionalAmount`.
 *
 * `rate` is the expected amount of the leg's token received per unit of token in (both in human
 * units). If leg i needs `p_i` and one token in buys `rate_i` of it, the token in spent on leg i
 * must be proportional to `p_i / rate_i`.
 *
 * The last leg with a non-zero weight absorbs rounding so the split always sums to `amountInRaw`.
 */
export function computeSplit(
  amountInRaw: bigint,
  legs: { proportionalAmount: number; rate: number }[]
): bigint[] {
  const rawWeights = legs.map(({ proportionalAmount, rate }) => {
    if (!(proportionalAmount > 0) || !(rate > 0) || !Number.isFinite(rate)) return 0
    return proportionalAmount / rate
  })

  const totalWeight = rawWeights.reduce((acc, w) => acc + w, 0)
  if (totalWeight <= 0) throw new Error('Cannot split zap amount: invalid pool ratios or rates')

  const scaledWeights = rawWeights.map(w => BigInt(Math.floor((w / totalWeight) * 1e18)))

  const split = scaledWeights.map(w => (amountInRaw * w) / WEIGHT_SCALE)

  const lastIndex = scaledWeights.findLastIndex(w => w > 0n)
  const allocated = split.reduce((acc, amount) => acc + amount, 0n)
  split[lastIndex] = split[lastIndex]! + (amountInRaw - allocated)

  return split
}

/**
 * Converts an API SOR path into the BatchRouter path struct.
 * The native asset is not a valid path token, so it is replaced by its wrapped version
 * (the router handles wrapping when `wethIsEth` is true).
 */
export function toBatchRouterPath(
  path: ApiSorPath,
  nativeAssetAddress: Address,
  wrappedNativeAssetAddress: Address
): BatchRouterPath {
  if (path.protocolVersion !== 3) {
    throw new Error(`Zap only supports v3 swap paths (got v${path.protocolVersion})`)
  }

  const replaceNative = (address: string) =>
    (isSameAddress(address as Address, nativeAssetAddress)
      ? wrappedNativeAssetAddress
      : address) as Address

  return {
    tokenIn: replaceNative(path.tokens[0]!.address),
    steps: path.pools.map((pool, i) => ({
      pool: pool as Address,
      tokenOut: replaceNative(path.tokens[i + 1]!.address),
      isBuffer: path.isBuffer[i] ?? false,
    })),
    exactAmountIn: BigInt(path.inputAmountRaw),
  }
}

export function slippageToBps(slippagePercent: string | number): bigint {
  const bps = Math.round(Number(slippagePercent) * 100)

  if (!Number.isFinite(bps) || bps < 0 || bps >= 10_000) {
    throw new Error(`Invalid slippage: ${slippagePercent}`)
  }

  return BigInt(bps)
}

export function subtractSlippage(amountRaw: bigint, slippagePercent: string | number): bigint {
  return (amountRaw * (10_000n - slippageToBps(slippagePercent))) / 10_000n
}

export function addMinAmountsOut(
  paths: BatchRouterPath[],
  expectedPathAmountsOut: readonly bigint[],
  slippagePercent: string | number
): BatchRouterPathWithLimit[] {
  if (paths.length !== expectedPathAmountsOut.length) {
    throw new Error('Mismatch between swap paths and queried path amounts')
  }

  return paths.map((path, i) => ({
    ...path,
    minAmountOut: subtractSlippage(expectedPathAmountsOut[i]!, slippagePercent),
  }))
}

/**
 * Sums the ERC20 transfers received by `account` for each of `tokenAddresses` in a tx receipt.
 * Used to know exactly how much the zap swap delivered for each pool token.
 */
export function getReceivedAmounts(
  logs: Log[],
  account: Address,
  tokenAddresses: Address[]
): Record<Address, bigint> {
  const received: Record<Address, bigint> = {}
  tokenAddresses.forEach(address => (received[address.toLowerCase() as Address] = 0n))

  const transfers = parseEventLogs({ abi: erc20Abi, eventName: 'Transfer', logs, strict: false })

  transfers.forEach(transfer => {
    const tokenAddress = transfer.address.toLowerCase() as Address
    if (!(tokenAddress in received)) return
    if (!transfer.args.to || !isSameAddress(transfer.args.to, account)) return
    received[tokenAddress] = received[tokenAddress]! + (transfer.args.value ?? 0n)
  })

  return received
}

/**
 * Builds the human amounts used by the proportional add.
 *
 * The proportional add handlers use one reference amount and derive the rest from the pool ratios.
 * The reference must be the "limiting" token (the one with the smallest amount relative to the
 * pool ratio), otherwise the derived amounts for other tokens could exceed what the user holds.
 * That token is returned first.
 */
export function toProportionalHumanAmountsIn(
  legs: Pick<ZapLeg, 'tokenAddress' | 'symbol' | 'decimals' | 'proportionalAmount'>[],
  amountsRaw: bigint[]
): HumanTokenAmountWithSymbol[] {
  const amounts = legs.map((leg, i) => ({
    tokenAddress: leg.tokenAddress,
    symbol: leg.symbol,
    humanAmount: formatUnits(amountsRaw[i]!, leg.decimals) as HumanAmount,
    ratio: Number(formatUnits(amountsRaw[i]!, leg.decimals)) / leg.proportionalAmount,
  }))

  const limitingIndex = amounts.reduce(
    (minIndex, amount, i) => (amount.ratio < amounts[minIndex]!.ratio ? i : minIndex),
    0
  )

  const ordered = [amounts[limitingIndex]!, ...amounts.filter((_, i) => i !== limitingIndex)]

  return ordered.map(({ tokenAddress, symbol, humanAmount }) => ({
    tokenAddress,
    symbol,
    humanAmount,
  }))
}

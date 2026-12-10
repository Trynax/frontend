import {
  HumanAmount,
  PoolStateWithBalances,
  PoolStateWithUnderlyingBalances,
  PoolTokenWithBalance,
  PoolTokenWithUnderlyingBalance,
} from '@frontier-fi/sdk'
import type { PriceImpactLevel } from '@repo/lib/modules/price-impact/PriceImpactProvider'
import { getPriceImpactLevel } from '@repo/lib/modules/price-impact/price-impact.utils'
import { HumanTokenAmountWithSymbol } from '@repo/lib/modules/tokens/token.types'
import { isSameAddress } from '@repo/lib/shared/utils/addresses'
import { fNum } from '@repo/lib/shared/utils/numbers'
import { Address, erc20Abi, formatUnits, Log, parseEventLogs } from 'viem'
import { ZapLeg } from './zap.types'

const WEIGHT_SCALE = 10n ** 18n
const LEG_RATIO_BUCKET_LOG_BASE = Math.log(1.001) // ~0.1% (10 bps) relative ratio buckets
const DEFAULT_SPLIT_CONVERGENCE_BPS = 50n // 0.5% tolerance to skip redundant Pass 2 re-quotes

function getUnderlyingToken(
  token: PoolTokenWithBalance | PoolTokenWithUnderlyingBalance
): PoolTokenWithBalance | null {
  if ('underlyingToken' in token && token.underlyingToken) {
    return token.underlyingToken
  }

  return null
}

/**
 * Extracts full-precision relative pool balances directly from on-chain pool state.
 * Works for both standard and boosted (ERC-4626) V3 pools without relying on a fixed '1'-unit
 * probe that can truncate low-decimal / high-unit-price tokens (e.g. WBTC) to 0.
 */
export function extractProportionalBalances(
  actionableTokens: { address: string }[],
  poolStateWithBalances: PoolStateWithBalances | PoolStateWithUnderlyingBalances,
  wrapUnderlying: boolean[]
): number[] {
  return actionableTokens.map((actionableToken, index) => {
    const shouldUseUnderlying = wrapUnderlying[index] === true

    const matchedPoolToken = poolStateWithBalances.tokens.find(token => {
      if (isSameAddress(token.address, actionableToken.address)) return true
      const underlying = getUnderlyingToken(token)
      return !!underlying && isSameAddress(underlying.address, actionableToken.address)
    })

    if (!matchedPoolToken) return 0

    const underlying = getUnderlyingToken(matchedPoolToken)

    if (
      underlying &&
      (shouldUseUnderlying || isSameAddress(underlying.address, actionableToken.address))
    ) {
      return Number(underlying.balance)
    }

    return Number(matchedPoolToken.balance)
  })
}

/**
 * Splits `amountInRaw` of tokenIn across legs so that, after swapping, the received amounts are
 * proportional to each leg's `proportionalAmount`.
 *
 * `rate` is the expected amount of the leg's token received per unit of tokenIn (human units).
 * If leg i needs `p_i` and 1 tokenIn buys `rate_i` of it, tokenIn allocated to leg i must be
 * proportional to `p_i / rate_i`.
 *
 * The last leg with a non-zero weight absorbs integer rounding so the split sums to `amountInRaw`.
 */
export function computeSplit(
  amountInRaw: bigint,
  legs: { proportionalAmount: number; rate: number }[]
): bigint[] {
  if (amountInRaw <= 0n) {
    throw new Error('Cannot split zap amount: amount must be greater than zero')
  }

  const rawWeights = legs.map(({ proportionalAmount, rate }) => {
    if (
      !(proportionalAmount > 0) ||
      !Number.isFinite(proportionalAmount) ||
      !(rate > 0) ||
      !Number.isFinite(rate)
    ) {
      return 0
    }

    const weight = proportionalAmount / rate
    return Number.isFinite(weight) ? weight : 0
  })

  const totalWeight = rawWeights.reduce((acc, w) => acc + w, 0)

  if (!(totalWeight > 0) || !Number.isFinite(totalWeight)) {
    throw new Error('Cannot split zap amount: invalid pool ratios or rates')
  }

  const scaledWeights = rawWeights.map(w => BigInt(Math.floor((w / totalWeight) * 1e18)))
  const lastIndex = scaledWeights.findLastIndex(w => w > 0n)

  if (lastIndex === -1) {
    throw new Error('Cannot split zap amount: invalid pool ratios or rates')
  }

  const split = scaledWeights.map(w => (amountInRaw * w) / WEIGHT_SCALE)
  const allocated = split.reduce((acc, amount) => acc + amount, 0n)
  split[lastIndex] = split[lastIndex]! + (amountInRaw - allocated)

  return split
}

/**
 * Builds a scale-invariant query key for pool token ratios quantized into ~0.1% (10 bps)
 * logarithmic buckets relative to the first positive leg balance.
 * Prevents dust balance drifts (e.g. 0.000004 yield ticks) or uniform TVL scaling from
 * invalidating React Query keys and triggering unnecessary KyberSwap re-quotes.
 */
export function buildStableLegRatioKey(
  legs: { tokenAddress: string; proportionalAmount: number }[]
): string {
  const anchor = legs.find(
    leg => leg.proportionalAmount > 0 && Number.isFinite(leg.proportionalAmount)
  )?.proportionalAmount

  return legs
    .map(leg => {
      const address = leg.tokenAddress.toLowerCase()

      if (!anchor || !(leg.proportionalAmount > 0) || !Number.isFinite(leg.proportionalAmount)) {
        return `${address}:0`
      }

      const bucket = Math.round(
        Math.log(leg.proportionalAmount / anchor) / LEG_RATIO_BUCKET_LOG_BASE
      )

      return `${address}:${Object.is(bucket, -0) ? 0 : bucket}`
    })
    .join(',')
}

/**
 * Returns true when every leg in `secondSplit` stays within `toleranceBps` (default 50 bps = 0.5%)
 * of `firstSplit`, allowing Pass 2 quoting to be skipped safely without stale split distortion.
 */
export function hasZapSplitConverged(
  firstSplit: bigint[],
  secondSplit: bigint[],
  toleranceBps = DEFAULT_SPLIT_CONVERGENCE_BPS
): boolean {
  if (firstSplit.length !== secondSplit.length || firstSplit.length === 0) return false

  return firstSplit.every((firstAmount, i) => {
    const secondAmount = secondSplit[i]!
    if (firstAmount === secondAmount) return true
    if (firstAmount <= 0n || secondAmount <= 0n) return false

    const diff =
      firstAmount > secondAmount ? firstAmount - secondAmount : secondAmount - firstAmount

    return diff * 10_000n <= firstAmount * toleranceBps
  })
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

/**
 * Sums ERC-20 transfers received by `account` for each requested token in a tx receipt.
 * Used when a wallet splits swaps and add liquidity across consecutive batches (EIP-5792 5740).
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
 * Builds the ordered human amounts consumed by proportional add liquidity handlers.
 * Places the "limiting" token (smallest amount relative to pool ratio) first so derived amounts
 * for the remaining tokens never exceed what the user holds.
 */
export function toProportionalHumanAmountsIn(
  legs: Pick<ZapLeg, 'tokenAddress' | 'symbol' | 'decimals' | 'proportionalAmount'>[],
  amountsRaw: bigint[]
): HumanTokenAmountWithSymbol[] {
  if (!legs.length || legs.length !== amountsRaw.length) return []

  const amounts = legs.map((leg, i) => {
    const humanAmount = formatUnits(amountsRaw[i]!, leg.decimals) as HumanAmount

    const ratio =
      leg.proportionalAmount > 0 ? Number(humanAmount) / leg.proportionalAmount : Infinity

    return {
      tokenAddress: leg.tokenAddress,
      symbol: leg.symbol,
      humanAmount,
      ratio,
    }
  })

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

/**
 * Derives total input USD value from KyberSwap's quoted leg valuations when Frontier has no
 * backend USD price for `tokenIn` (e.g. KyberSwap-listed or pasted ERC-20 tokens).
 *
 * Returns `0` if any leg lacks a valid positive USD valuation so unpriced / thin-liquidity
 * tokens stay on `'unknown'` price-impact gating.
 */
export function calcZapFallbackAmountInUsd(
  legs: Pick<ZapLeg, 'tokenAddress' | 'decimals' | 'isDirect' | 'amountInRaw' | 'amountInUsd'>[],
  priceForToken: (address: Address) => number
): number {
  if (!legs.length) return 0

  let totalUsd = 0

  for (const leg of legs) {
    if (leg.isDirect) {
      const price = priceForToken(leg.tokenAddress)
      if (!(price > 0)) return 0
      totalUsd += Number(formatUnits(leg.amountInRaw, leg.decimals)) * price
      continue
    }

    if (
      leg.amountInUsd === undefined ||
      !(leg.amountInUsd > 0) ||
      !Number.isFinite(leg.amountInUsd)
    ) {
      return 0
    }

    totalUsd += leg.amountInUsd
  }

  return Number.isFinite(totalUsd) && totalUsd > 0 ? totalUsd : 0
}

/**
 * Computes swap price impact + fees as a fraction (e.g. 0.004 = 0.4%) from expected swap outputs,
 * excluding slippage buffers that remain unspent in the user's wallet.
 */
export function calcZapSwapPriceImpact(
  legs: Pick<ZapLeg, 'tokenAddress' | 'decimals' | 'expectedAmountOutRaw'>[],
  amountInUsd: number,
  priceForToken: (address: Address) => number
): number | undefined {
  if (!(amountInUsd > 0) || !legs.length) return undefined

  let expectedOutUsd = 0

  for (const leg of legs) {
    const price = priceForToken(leg.tokenAddress)
    if (!(price > 0)) return undefined
    expectedOutUsd += Number(formatUnits(leg.expectedAmountOutRaw, leg.decimals)) * price
  }

  return Math.max(0, 1 - expectedOutUsd / amountInUsd)
}

/**
 * Computes the signed fractional difference between the estimated (minimum) LP token USD value
 * and the input USD value (e.g. -0.0101 means -1.01% below input).
 * Reflects swap price impact, swap slippage, and the proportional deposit slippage buffer.
 */
export function calcZapBptValueDelta(
  bptOutUsd: number | undefined,
  amountInUsd: number
): number | undefined {
  if (
    bptOutUsd === undefined ||
    !(bptOutUsd > 0) ||
    !Number.isFinite(bptOutUsd) ||
    !(amountInUsd > 0) ||
    !Number.isFinite(amountInUsd)
  ) {
    return undefined
  }

  return (bptOutUsd - amountInUsd) / amountInUsd
}

/**
 * Formats a signed fractional delta for LP value vs. input (e.g. -0.0101 -> "-1.01%").
 */
export function formatZapValueDelta(delta: number): string {
  const abs = Math.abs(delta)
  if (abs === 0) return '0.00%'

  const formatted = fNum('priceImpact', abs)
  return delta < 0 ? `-${formatted}` : `+${formatted}`
}

/**
 * Returns the UI text color token for an LP-value-vs-input delta.
 * Routine slippage buffers (~1-2%) stay neutral; larger drops highlight warning/error.
 */
export function getZapBptValueDeltaColor(delta: number): string {
  if (delta <= -0.05) return 'font.error'
  if (delta <= -0.02) return 'font.warning'
  return 'font.secondary'
}

/**
 * Maps a quoted Zap swap price impact fraction into the app's standard price-impact level.
 * Missing USD prices (`undefined`) map to `'unknown'` so thin-liquidity tokens are never
 * silently passed without explicit user acceptance.
 */
export function getZapPriceImpactLevel(swapPriceImpact: number | undefined): PriceImpactLevel {
  if (swapPriceImpact === undefined || Number.isNaN(swapPriceImpact)) return 'unknown'
  return getPriceImpactLevel(swapPriceImpact)
}

function getPriceImpactAcceptanceTier(level: PriceImpactLevel): number {
  switch (level) {
    case 'low':
    case 'medium':
      return 0
    case 'high':
      return 1
    case 'max':
    case 'unknown':
      return 2
  }
}

/**
 * Returns true when an execute/refreshed Zap quote escalates into a stricter price-impact
 * acceptance tier than the level already accepted in the form (e.g. low -> high, high -> max/unknown).
 */
export function hasZapPriceImpactEscalated(
  approvedLevel: PriceImpactLevel,
  liveSwapPriceImpact: number | undefined
): boolean {
  const liveLevel = getZapPriceImpactLevel(liveSwapPriceImpact)
  return getPriceImpactAcceptanceTier(liveLevel) > getPriceImpactAcceptanceTier(approvedLevel)
}

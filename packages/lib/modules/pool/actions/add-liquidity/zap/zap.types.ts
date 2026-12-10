import { Address, Hex } from 'viem'

/**
 * Quote execution mode:
 * - preview: GET /routes only (fast, read-only form estimate)
 * - execute: GET /routes + POST /route/build (builds executable KyberSwap calldata)
 */
export type ZapQuoteMode = 'preview' | 'execute'

export type ZapTokenIn = {
  address: Address
  symbol: string
  decimals: number
  usdPrice: number
}

export type ZapLegInput = {
  // Token deposited into the pool (actionable token: pool token or underlying when boosted)
  tokenAddress: Address
  symbol: string
  decimals: number
  // Relative proportional balance of this token in the pool (human units, any scale)
  proportionalAmount: number
  usdPrice: number
}

export type ZapKyberCall = {
  to: Address
  data: Hex
  value: bigint
}

/**
 * One pool token leg required before the proportional add liquidity call.
 */
export type ZapLeg = {
  tokenAddress: Address
  symbol: string
  decimals: number
  proportionalAmount: number
  // True when tokenIn matches this leg directly (no KyberSwap needed)
  isDirect: boolean
  // Raw amount of tokenIn allocated to this leg
  amountInRaw: bigint
  // KyberSwap's USD valuation of this leg's input (`routeSummary.amountInUsd`), when reported
  amountInUsd?: number
  // Expected raw amount of this leg's token received (equals amountInRaw when direct)
  expectedAmountOutRaw: bigint
  // Minimum raw amount of this leg's token received after slippage
  minAmountOutRaw: bigint
  // Built KyberSwap router call for this leg (present only in 'execute' mode for non-direct legs)
  kyberSwap?: ZapKyberCall
}

export type ZapQuote = {
  mode: ZapQuoteMode
  tokenInAddress: Address
  legs: ZapLeg[]
  amountInRaw: bigint
  // Raw amount of tokenIn swapped via KyberSwap (excludes direct legs)
  swapAmountInRaw: bigint
  // Allowlisted KyberSwap aggregator router pulling tokenIn for swaps
  swapRouter?: Address
  // True when tokenIn is the chain native asset (ETH, MON, etc.)
  isNativeIn: boolean
  // True when a direct wrapped-native leg is deposited as native ETH via wethIsEth
  usesNativeDirectDeposit: boolean
}

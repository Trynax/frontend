import { Address, Hex } from 'viem'

/**
 * Where the pool tokens are bought:
 * - frontier: API SOR over Frontier pools, all legs in one BatchRouter transaction
 * - kyber: KyberSwap aggregator, one router call per leg (batched atomically when the wallet supports it)
 */
export type ZapSource = 'frontier' | 'kyber'

/**
 * A batch router path for an exact-in swap (mirrors the BatchRouter `SwapPathExactAmountIn` struct).
 */
export type BatchRouterPath = {
  tokenIn: Address
  steps: { pool: Address; tokenOut: Address; isBuffer: boolean }[]
  exactAmountIn: bigint
}

export type BatchRouterPathWithLimit = BatchRouterPath & { minAmountOut: bigint }

/**
 * Minimal shape of a path returned by the API SOR (`sorGetSwapPaths.paths`).
 */
export type ApiSorPath = {
  inputAmountRaw: string | bigint
  outputAmountRaw: string | bigint
  pools: string[]
  isBuffer: boolean[]
  protocolVersion: number
  tokens: { address: string; decimals: number }[]
}

/**
 * One pool token the zap has to end up holding before the proportional add.
 */
export type ZapLeg = {
  // Token that is deposited into the pool (actionable token: pool token or underlying when boosted)
  tokenAddress: Address
  symbol: string
  decimals: number
  // Relative proportional amount of this token required by the pool (human units, any scale)
  proportionalAmount: number
  // True when the token in is the same as this leg's token, so no swap is needed for it
  isDirect: boolean
  // Raw amount of token in allocated to this leg
  amountInRaw: bigint
  // Expected raw amount of this leg's token received (equal to amountInRaw when direct)
  expectedAmountOutRaw: bigint
  // Minimum raw amount of this leg's token received after slippage
  minAmountOutRaw: bigint
  // Batch router paths for this leg (frontier source, empty when direct)
  paths: BatchRouterPathWithLimit[]
  // KyberSwap router call for this leg (kyber source, only built once the account is known)
  kyberSwap?: { to: Address; data: Hex; value: bigint }
}

export type ZapQuote = {
  source: ZapSource
  legs: ZapLeg[]
  amountInRaw: bigint
  // All swap paths for every non-direct leg, ready to be sent to BatchRouter.swapExactIn (frontier only)
  swapPaths: BatchRouterPathWithLimit[]
  // Raw amount of token in that is swapped (excludes direct legs)
  swapAmountInRaw: bigint
  // Contract that pulls token in for the swaps (BatchRouter via Permit2, or the KyberSwap router)
  swapRouter?: Address
  // Whether token in is the chain native asset (ETH, etc.)
  isNativeIn: boolean
}

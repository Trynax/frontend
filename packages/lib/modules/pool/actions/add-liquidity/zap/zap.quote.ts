import { getNativeAssetAddress, getWrappedNativeAssetAddress } from '@repo/lib/config/app.config'
import type { AppChain } from '@repo/lib/shared/services/api/graphql-enums'
import { isSameAddress } from '@repo/lib/shared/utils/addresses'
import { Address, formatUnits } from 'viem'
import {
  assertAllowedKyberRouter,
  buildKyberRoute,
  fetchKyberRoute,
  KYBER_NATIVE_ADDRESS,
  KyberApiError,
  KyberRoute,
} from './kyber.api'
import { verifyKyberBuiltRoute } from './kyber.calldata'
import { computeSplit, hasZapSplitConverged, slippageToBps, subtractSlippage } from './zap.helpers'
import { ZapLeg, ZapLegInput, ZapQuote, ZapQuoteMode, ZapTokenIn } from './zap.types'

export type FetchKyberZapQuoteParams = {
  chain: AppChain
  tokenIn: ZapTokenIn
  amountInRaw: bigint
  legs: ZapLegInput[]
  slippagePercent: string
  /**
   * True when the target pool's add-liquidity router accepts native ETH via wethIsEth.
   * False for boosted (ERC-4626) pools so native ETH is routed into WETH instead of passed directly.
   */
  supportsNativeAdd: boolean
  mode: ZapQuoteMode
  /**
   * Sender/recipient for built KyberSwap calldata:
   * - Phase 1 (EIP-5792 / Safe): connected userAddress
   * - Phase 2 (ZapHelper): ZapHelper contract address
   */
  executorAddress?: Address
  /** Connected user wallet address forwarded as KyberSwap `origin` for RFQ liquidity routing */
  origin?: Address
  deadline: bigint
  signal?: AbortSignal
}

type LegQuote = { amountOutRaw: bigint; route: KyberRoute } | undefined

function directLeg(leg: ZapLegInput, amountInRaw: bigint): ZapLeg {
  return {
    tokenAddress: leg.tokenAddress,
    symbol: leg.symbol,
    decimals: leg.decimals,
    proportionalAmount: leg.proportionalAmount,
    isDirect: true,
    amountInRaw,
    expectedAmountOutRaw: amountInRaw,
    minAmountOutRaw: amountInRaw,
  }
}

/**
 * Two-pass KyberSwap zap quoting:
 * 1. Estimate split using USD prices (or equal weights when prices are unavailable) and quote routes.
 * 2. Compute effective rates from Pass 1 (capturing fees + price impact). If the refined split
 *    diverges by more than 0.5% on any leg, re-quote with the updated split; otherwise reuse Pass 1.
 * 3. In 'execute' mode, build and verify executable calldata in parallel across non-direct legs
 *    (paced server-side by `/api/kyber/build`) so all legs stay fresh to the same block.
 */
export async function fetchKyberZapQuote(params: FetchKyberZapQuoteParams): Promise<ZapQuote> {
  const {
    chain,
    tokenIn,
    amountInRaw,
    legs,
    slippagePercent,
    supportsNativeAdd,
    mode,
    executorAddress,
    origin,
    deadline,
    signal,
  } = params

  if (amountInRaw <= 0n) throw new Error('Amount must be greater than zero')
  if (!legs.length) throw new Error('Pool has no tokens to zap into')

  const nativeAssetAddress = getNativeAssetAddress(chain) as Address
  const wrappedNativeAssetAddress = getWrappedNativeAssetAddress(chain) as Address
  const isNativeIn = isSameAddress(tokenIn.address, nativeAssetAddress)

  // Only bypass swapping for native ETH -> wrapped native when the pool supports wethIsEth adds
  const isDirect = legs.map(
    leg =>
      isSameAddress(leg.tokenAddress, tokenIn.address) ||
      (isNativeIn &&
        supportsNativeAdd &&
        isSameAddress(leg.tokenAddress, wrappedNativeAssetAddress))
  )

  const usesNativeDirectDeposit = legs.some(
    (leg, i) =>
      isDirect[i] && isNativeIn && isSameAddress(leg.tokenAddress, wrappedNativeAssetAddress)
  )

  const kyberTokenIn = isNativeIn ? KYBER_NATIVE_ADDRESS : tokenIn.address
  const hasPrices = tokenIn.usdPrice > 0 && legs.every(leg => leg.usdPrice > 0)

  // When USD prices are missing, give EVERY leg (including direct legs) equal weight in Pass 1
  const estimatedRates = legs.map((leg, i) => {
    if (hasPrices) return isDirect[i] ? 1 : tokenIn.usdPrice / leg.usdPrice
    return leg.proportionalAmount
  })

  const quoteLeg = async (leg: ZapLegInput, legAmountIn: bigint): Promise<LegQuote> => {
    try {
      const route = await fetchKyberRoute({
        chain,
        tokenIn: kyberTokenIn,
        tokenOut: leg.tokenAddress,
        amountIn: legAmountIn,
        origin,
        signal,
      })

      return { amountOutRaw: BigInt(route.routeSummary.amountOut), route }
    } catch (error) {
      // Only treat genuine NO_ROUTE as missing route; surface rate limits, untrusted routers, aborts, etc.
      if (error instanceof KyberApiError && error.code === 'NO_ROUTE') return undefined
      throw error
    }
  }

  const quoteAll = (split: bigint[]) => {
    const zeroSwapLegs = legs.filter((_, i) => !isDirect[i] && split[i] === 0n)

    if (zeroSwapLegs.length) {
      throw new Error('Amount is too small to split across all pool tokens.')
    }

    return Promise.all(
      legs.map((leg, i) => (isDirect[i] ? Promise.resolve(undefined) : quoteLeg(leg, split[i]!)))
    )
  }

  const assertRoutesFound = (quotes: LegQuote[]) => {
    const missing = legs.filter(
      (_, i) => !isDirect[i] && !(quotes[i] && quotes[i]!.amountOutRaw > 0n)
    )

    if (missing.length) {
      throw new Error(
        `No swap route found from ${tokenIn.symbol} to ${missing.map(leg => leg.symbol).join(', ')}. Try another token in.`
      )
    }
  }

  const firstSplit = computeSplit(
    amountInRaw,
    legs.map((leg, i) => ({ proportionalAmount: leg.proportionalAmount, rate: estimatedRates[i]! }))
  )

  const firstQuotes = await quoteAll(firstSplit)
  assertRoutesFound(firstQuotes)

  const effectiveRates = legs.map((leg, i) => {
    if (isDirect[i]) return 1
    const quote = firstQuotes[i]
    if (!quote) return estimatedRates[i]!

    const amountIn = Number(formatUnits(firstSplit[i]!, tokenIn.decimals))
    const amountOut = Number(formatUnits(quote.amountOutRaw, leg.decimals))
    return amountIn > 0 ? amountOut / amountIn : estimatedRates[i]!
  })

  const refinedSplit = computeSplit(
    amountInRaw,
    legs.map((leg, i) => ({ proportionalAmount: leg.proportionalAmount, rate: effectiveRates[i]! }))
  )

  // Skip Pass 2 when Pass 1 effective rates already converged within 0.5% on every leg.
  // Keep `firstSplit` paired with `firstQuotes` so `routeSummary.amountIn` matches calldata checks.
  const canReuseFirstPass = hasZapSplitConverged(firstSplit, refinedSplit)
  const split = canReuseFirstPass ? firstSplit : refinedSplit
  const quotes = canReuseFirstPass ? firstQuotes : await quoteAll(split)
  if (!canReuseFirstPass) assertRoutesFound(quotes)

  // Every non-direct leg must target the same allowlisted KyberSwap router
  const nonDirectRouters = quotes
    .filter((q): q is NonNullable<LegQuote> => !!q)
    .map(q => assertAllowedKyberRouter(q.route.routerAddress, chain))

  const swapRouter = nonDirectRouters[0]

  if (swapRouter && nonDirectRouters.some(router => !isSameAddress(router, swapRouter))) {
    throw new Error('KyberSwap returned inconsistent router addresses across swap legs.')
  }

  const slippageBps = Number(slippageToBps(slippagePercent))
  const shouldBuildCalldata = mode === 'execute' && !!executorAddress

  const zapLegs: ZapLeg[] = await Promise.all(
    legs.map(async (leg, i): Promise<ZapLeg> => {
      if (isDirect[i]) return directLeg(leg, split[i]!)

      const { route } = quotes[i]!
      let expectedAmountOutRaw = BigInt(route.routeSummary.amountOut)
      let kyberSwap: ZapLeg['kyberSwap']

      if (shouldBuildCalldata) {
        const built = await buildKyberRoute({
          chain,
          routeSummary: route.routeSummary,
          account: executorAddress,
          slippageBps,
          deadline,
          origin,
          signal,
        })

        const verified = verifyKyberBuiltRoute({
          chain,
          built,
          expectedRouter: swapRouter,
          expectedTokenIn: kyberTokenIn,
          expectedTokenOut: leg.tokenAddress,
          expectedAmountIn: split[i]!,
          expectedTransactionValue: isNativeIn ? split[i]! : 0n,
          expectedRecipient: executorAddress,
          slippagePercent,
        })

        expectedAmountOutRaw = verified.amountOut

        kyberSwap = {
          to: built.routerAddress,
          data: built.data,
          value: verified.transactionValue,
        }
      }

      const parsedAmountInUsd = Number(route.routeSummary.amountInUsd)

      const amountInUsd =
        Number.isFinite(parsedAmountInUsd) && parsedAmountInUsd > 0 ? parsedAmountInUsd : undefined

      return {
        tokenAddress: leg.tokenAddress,
        symbol: leg.symbol,
        decimals: leg.decimals,
        proportionalAmount: leg.proportionalAmount,
        isDirect: false,
        amountInRaw: split[i]!,
        amountInUsd,
        expectedAmountOutRaw,
        minAmountOutRaw: subtractSlippage(expectedAmountOutRaw, slippagePercent),
        kyberSwap,
      }
    })
  )

  const swapAmountInRaw = zapLegs
    .filter(leg => !leg.isDirect)
    .reduce((acc, leg) => acc + leg.amountInRaw, 0n)

  if (shouldBuildCalldata) {
    const totalSwapNativeValue = zapLegs.reduce(
      (acc, leg) => acc + (leg.kyberSwap?.value ?? 0n),
      0n
    )

    const expectedTotalSwapNativeValue = isNativeIn ? swapAmountInRaw : 0n

    if (totalSwapNativeValue !== expectedTotalSwapNativeValue) {
      throw new KyberApiError(
        'CALLDATA_MISMATCH',
        `KyberSwap calldata verification failed (total native value mismatch) for router ${swapRouter ?? 'unknown'} on ${chain}`,
        {
          extra: {
            kyberErrorCode: 'CALLDATA_MISMATCH',
            chain,
            routerAddress: swapRouter ?? null,
            reason: 'total native value mismatch',
            expectedTotalSwapNativeValue: expectedTotalSwapNativeValue.toString(),
            totalSwapNativeValue: totalSwapNativeValue.toString(),
          },
        }
      )
    }
  }

  return {
    mode: shouldBuildCalldata ? 'execute' : 'preview',
    tokenInAddress: tokenIn.address,
    legs: zapLegs,
    amountInRaw,
    swapAmountInRaw,
    swapRouter,
    isNativeIn,
    usesNativeDirectDeposit,
  }
}

import { ApolloClient } from '@apollo/client'
import { frontierBatchRouterAbiExtended } from '@frontier-fi/sdk'
import {
  getNativeAssetAddress,
  getNetworkConfig,
  getWrappedNativeAssetAddress,
} from '@repo/lib/config/app.config'
import {
  GqlChain,
  GqlSorSwapType,
  SorGetSwapPathsDocument,
} from '@repo/lib/shared/services/api/generated/graphql'
import { getViemClient } from '@repo/lib/shared/services/viem/viem.client'
import type { AppChain } from '@repo/lib/shared/services/api/graphql-enums'
import { isSameAddress } from '@repo/lib/shared/utils/addresses'
import { Address, formatUnits, zeroAddress } from 'viem'
import {
  addMinAmountsOut,
  computeSplit,
  slippageToBps,
  subtractSlippage,
  toBatchRouterPath,
} from './zap.helpers'
import { ApiSorPath, BatchRouterPath, ZapLeg, ZapQuote, ZapSource } from './zap.types'
import {
  buildKyberRoute,
  fetchKyberRoute,
  KYBER_NATIVE_ADDRESS,
  KyberRoute,
} from './kyber/kyber.api'

export type ZapLegInput = Pick<
  ZapLeg,
  'tokenAddress' | 'symbol' | 'decimals' | 'proportionalAmount'
> & { usdPrice: number }

export type ZapTokenIn = { address: Address; symbol: string; decimals: number; usdPrice: number }

export type FetchZapQuoteParams = {
  source: ZapSource
  apolloClient: ApolloClient
  chain: AppChain
  tokenIn: ZapTokenIn
  amountInRaw: bigint
  legs: ZapLegInput[]
  slippagePercent: string
  // Needed to build KyberSwap calldata (sender/recipient). Without it only a preview is returned.
  account?: Address
  deadline: bigint
}

// Result of quoting one leg: undefined when there is no route
type LegQuote<T> = { amountOutRaw: bigint; route: T } | undefined

type LegQuoter<T> = (leg: ZapLegInput, amountInRaw: bigint) => Promise<LegQuote<T>>

export async function fetchZapQuote(params: FetchZapQuoteParams): Promise<ZapQuote> {
  const { chain, tokenIn, amountInRaw, legs } = params
  if (amountInRaw <= 0n) throw new Error('Amount must be greater than zero')
  if (!legs.length) throw new Error('Pool has no tokens to zap into')

  const nativeAssetAddress = getNativeAssetAddress(chain) as Address
  const wrappedNativeAssetAddress = getWrappedNativeAssetAddress(chain) as Address
  const isNativeIn = isSameAddress(tokenIn.address, nativeAssetAddress)

  // Legs that are the token in itself are deposited without swapping
  const isDirect = legs.map(
    leg =>
      isSameAddress(leg.tokenAddress, tokenIn.address) ||
      (isNativeIn && isSameAddress(leg.tokenAddress, wrappedNativeAssetAddress))
  )

  const context = { ...params, isDirect, isNativeIn, nativeAssetAddress, wrappedNativeAssetAddress }

  return params.source === 'kyber' ? fetchKyberZapQuote(context) : fetchFrontierZapQuote(context)
}

type QuoteContext = FetchZapQuoteParams & {
  isDirect: boolean[]
  isNativeIn: boolean
  nativeAssetAddress: Address
  wrappedNativeAssetAddress: Address
}

/**
 * Computes how to split token in across the legs so that the amounts bought end up proportional
 * to the pool balances:
 *
 * 1. A first split is estimated with USD prices and quoted.
 * 2. The quoted effective rates (which include price impact and fees) are used to re-split the
 *    amount, which is quoted again.
 */
async function splitAndQuote<T>(
  { tokenIn, amountInRaw, legs, isDirect }: QuoteContext,
  quoteLeg: LegQuoter<T>
): Promise<{ split: bigint[]; quotes: LegQuote<T>[] }> {
  const hasPrices = tokenIn.usdPrice > 0 && legs.every(leg => leg.usdPrice > 0)

  const estimatedRates = legs.map((leg, i) => {
    if (isDirect[i]) return 1
    if (hasPrices) return tokenIn.usdPrice / leg.usdPrice
    return leg.proportionalAmount // results in an equal weight for every leg
  })

  const quoteAll = (split: bigint[]) =>
    Promise.all(
      legs.map((leg, i) =>
        isDirect[i] || split[i] === 0n ? Promise.resolve(undefined) : quoteLeg(leg, split[i]!)
      )
    )

  // A leg that needs a swap but got no route (or a zero return) cannot be zapped into
  const assertRoutesFound = (quotes: LegQuote<T>[]) => {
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
    const quote = firstQuotes[i]
    if (isDirect[i]) return 1
    if (!quote) return estimatedRates[i]!

    const amountIn = Number(formatUnits(firstSplit[i]!, tokenIn.decimals))
    const amountOut = Number(formatUnits(quote.amountOutRaw, leg.decimals))

    return amountIn > 0 ? amountOut / amountIn : estimatedRates[i]!
  })

  const split = computeSplit(
    amountInRaw,
    legs.map((leg, i) => ({ proportionalAmount: leg.proportionalAmount, rate: effectiveRates[i]! }))
  )

  const quotes = await quoteAll(split)
  assertRoutesFound(quotes)

  return { split, quotes }
}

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
    paths: [],
  }
}

/**
 * Frontier liquidity: every leg is bought with the API SOR and all the paths are executed in a
 * single BatchRouter.swapExactIn transaction (paths can end in different tokens).
 */
async function fetchFrontierZapQuote(context: QuoteContext): Promise<ZapQuote> {
  const { apolloClient, chain, tokenIn, amountInRaw, legs, slippagePercent, isDirect } = context
  const { nativeAssetAddress, wrappedNativeAssetAddress, isNativeIn } = context

  const batchRouter = getNetworkConfig(chain).contracts.balancer.batchRouter
  if (!batchRouter) throw new Error(`Batch router not configured for ${chain}`)

  const { split, quotes } = await splitAndQuote<ApiSorPath[]>(context, async (leg, legAmountIn) => {
    const paths = await fetchSorPaths(apolloClient, {
      chain,
      tokenIn: tokenIn.address,
      tokenOut: leg.tokenAddress,
      swapAmount: formatUnits(legAmountIn, tokenIn.decimals),
    })

    if (!paths.length) return undefined

    return {
      amountOutRaw: paths.reduce((acc, path) => acc + BigInt(path.outputAmountRaw), 0n),
      route: paths,
    }
  })

  const pathsByLeg: BatchRouterPath[][] = quotes.map(quote =>
    (quote?.route ?? []).map(path =>
      toBatchRouterPath(path, nativeAssetAddress, wrappedNativeAssetAddress)
    )
  )

  const allPaths = pathsByLeg.flat()

  // Onchain query of the exact batch that will be executed
  const pathAmountsOut = allPaths.length
    ? await queryBatchSwapExactIn(chain, batchRouter, allPaths)
    : []

  const allPathsWithLimits = addMinAmountsOut(allPaths, pathAmountsOut, slippagePercent)

  let pathIndex = 0

  const zapLegs: ZapLeg[] = legs.map((leg, i) => {
    if (isDirect[i]) return directLeg(leg, split[i]!)

    const legPaths = allPathsWithLimits.slice(pathIndex, pathIndex + pathsByLeg[i]!.length)
    const legAmountsOut = pathAmountsOut.slice(pathIndex, pathIndex + pathsByLeg[i]!.length)
    pathIndex += pathsByLeg[i]!.length

    return {
      tokenAddress: leg.tokenAddress,
      symbol: leg.symbol,
      decimals: leg.decimals,
      proportionalAmount: leg.proportionalAmount,
      isDirect: false,
      amountInRaw: legPaths.reduce((acc, path) => acc + path.exactAmountIn, 0n),
      expectedAmountOutRaw: legAmountsOut.reduce((acc, amount) => acc + amount, 0n),
      minAmountOutRaw: legPaths.reduce((acc, path) => acc + path.minAmountOut, 0n),
      paths: legPaths,
    }
  })

  return {
    source: 'frontier',
    legs: zapLegs,
    amountInRaw,
    swapPaths: allPathsWithLimits,
    swapAmountInRaw: allPathsWithLimits.reduce((acc, path) => acc + path.exactAmountIn, 0n),
    swapRouter: batchRouter,
    isNativeIn,
  }
}

/**
 * KyberSwap: one aggregator route (and one router call) per leg.
 * Calldata is only built when an account is known (KyberSwap needs sender/recipient).
 */
async function fetchKyberZapQuote(context: QuoteContext): Promise<ZapQuote> {
  const { chain, tokenIn, amountInRaw, legs, slippagePercent, isDirect, isNativeIn } = context
  const { account, deadline } = context

  const kyberTokenIn = isNativeIn ? KYBER_NATIVE_ADDRESS : tokenIn.address

  const { split, quotes } = await splitAndQuote<KyberRoute>(context, async (leg, legAmountIn) => {
    const route = await fetchKyberRoute({
      chain,
      tokenIn: kyberTokenIn,
      tokenOut: leg.tokenAddress,
      amountIn: legAmountIn,
    }).catch(() => undefined) // route not found is reported by splitAndQuote

    if (!route) return undefined

    return { amountOutRaw: BigInt(route.routeSummary.amountOut), route }
  })

  const slippageBps = Number(slippageToBps(slippagePercent))

  const zapLegs: ZapLeg[] = []

  // Sequential on purpose: the public API is rate limited
  for (const [i, leg] of legs.entries()) {
    if (isDirect[i]) {
      zapLegs.push(directLeg(leg, split[i]!))
      continue
    }

    const { route } = quotes[i]!
    let expectedAmountOutRaw = BigInt(route.routeSummary.amountOut)
    let kyberSwap: ZapLeg['kyberSwap']

    if (account) {
      const built = await buildKyberRoute({
        chain,
        routeSummary: route.routeSummary,
        account,
        slippageBps,
        deadline,
      })

      expectedAmountOutRaw = BigInt(built.amountOut)

      kyberSwap = {
        to: built.routerAddress,
        data: built.data,
        value: BigInt(built.transactionValue || '0'),
      }
    }

    zapLegs.push({
      tokenAddress: leg.tokenAddress,
      symbol: leg.symbol,
      decimals: leg.decimals,
      proportionalAmount: leg.proportionalAmount,
      isDirect: false,
      amountInRaw: split[i]!,
      expectedAmountOutRaw,
      minAmountOutRaw: subtractSlippage(expectedAmountOutRaw, slippagePercent),
      paths: [],
      kyberSwap,
    })
  }

  const swapRouter = quotes.find(Boolean)?.route.routerAddress

  return {
    source: 'kyber',
    legs: zapLegs,
    amountInRaw,
    swapPaths: [],
    swapAmountInRaw: zapLegs
      .filter(leg => !leg.isDirect)
      .reduce((acc, leg) => acc + leg.amountInRaw, 0n),
    swapRouter,
    isNativeIn,
  }
}

async function fetchSorPaths(
  apolloClient: ApolloClient,
  variables: { chain: AppChain; tokenIn: Address; tokenOut: Address; swapAmount: string }
): Promise<ApiSorPath[]> {
  const { data } = await apolloClient.query({
    query: SorGetSwapPathsDocument,
    variables: { ...variables, swapType: 'EXACT_IN' as GqlSorSwapType },
    fetchPolicy: 'no-cache',
  })

  if (!data?.swaps) throw new Error('No response from the SOR')

  return data.swaps.paths as ApiSorPath[]
}

async function queryBatchSwapExactIn(
  chain: AppChain,
  batchRouter: Address,
  paths: BatchRouterPath[]
): Promise<readonly bigint[]> {
  const client = getViemClient(chain as GqlChain)

  // No account: Vault queries must be sent with tx.origin == address(0)
  const { result } = await client.simulateContract({
    address: batchRouter,
    abi: frontierBatchRouterAbiExtended,
    functionName: 'querySwapExactIn',
    args: [paths.map(path => ({ ...path, minAmountOut: 0n })), zeroAddress, '0x'],
  })

  const [pathAmountsOut] = result
  return pathAmountsOut
}

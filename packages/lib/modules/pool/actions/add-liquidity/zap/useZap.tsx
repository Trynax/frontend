'use client'

import { useQuery } from '@tanstack/react-query'
import { supportsWethIsEth } from '@repo/lib/modules/pool/pool.helpers'
import {
  getDefaultWrapUnderlying,
  getPoolActionableTokens,
} from '@repo/lib/modules/pool/pool-tokens.utils'
import { usePool } from '@repo/lib/modules/pool/PoolProvider'
import { ApiOrCustomToken } from '@repo/lib/modules/tokens/token.types'
import { useTokens } from '@repo/lib/modules/tokens/TokensProvider'
import { useUserSettings } from '@repo/lib/modules/user/settings/UserSettingsProvider'
import { useIsSafeAccount } from '@repo/lib/modules/web3/safe.hooks'
import { useUserAccount } from '@repo/lib/modules/web3/UserAccountProvider'
import { isSameAddress } from '@repo/lib/shared/utils/addresses'
import { defaultDebounceMs, onlyExplicitRefetch } from '@repo/lib/shared/utils/queries'
import { getDefaultDeadlineSeconds } from '@repo/lib/shared/utils/time'
import { useEffect, useMemo, useState } from 'react'
import { useDebounce } from 'use-debounce'
import { Address, formatUnits, parseUnits } from 'viem'
import { selectAddLiquidityHandler } from '../handlers/selectAddLiquidityHandler'
import { usePoolStateWithBalancesQuery } from '../queries/usePoolStateWithBalancesQuery'
import { useZapSteps } from './useZapSteps'
import { useZapWalletCapability } from './useZapWalletCapability'
import {
  buildStableLegRatioKey,
  calcZapBptValueDelta,
  calcZapFallbackAmountInUsd,
  calcZapSwapPriceImpact,
  extractProportionalBalances,
} from './zap.helpers'
import { fetchKyberZapQuote } from './zap.quote'
import { ZapLegInput, ZapQuote } from './zap.types'

// KyberSwap routes go stale quickly: refresh every 10s while ZapModal is open and idle
export const ZAP_QUOTE_REFRESH_MS = 10_000

type Params = {
  tokenIn?: ApiOrCustomToken
  humanAmountIn: string
  /** True while ZapModal is open: switches from read-only preview to executable calldata mode */
  isExecuteModalOpen: boolean
}

export type UseZapResponse = ReturnType<typeof useZap>

function usePageVisibility() {
  const [isVisible, setIsVisible] = useState(true)

  useEffect(() => {
    const update = () => setIsVisible(document.visibilityState === 'visible')
    update()
    document.addEventListener('visibilitychange', update)
    return () => document.removeEventListener('visibilitychange', update)
  }, [])

  return isVisible
}

/**
 * Orchestrates EIP-5792 / Safe atomic KyberSwap Zap inside PoolProvider.
 *
 * Stage 1 (form): read-only preview (`GET /routes` only) + proportional add simulation.
 * Stage 2 (modal): executable quote (`GET /routes` + `POST /route/build`) + atomic batching.
 * Non-batching EOAs stay permanently in read-only teaser mode.
 */
export function useZap({ tokenIn, humanAmountIn, isExecuteModalOpen }: Params) {
  const { pool, chain } = usePool()
  const { userAddress } = useUserAccount()
  const { slippage } = useUserSettings()
  const { priceFor } = useTokens()
  const isSafeAccount = useIsSafeAccount()
  const capability = useZapWalletCapability()

  const canExecute = capability.canExecuteAtomicZap && isExecuteModalOpen
  const quoteMode = canExecute ? 'execute' : 'preview'

  const wrapUnderlying = useMemo(() => getDefaultWrapUnderlying(pool), [pool])

  const actionableTokens = useMemo(
    () => getPoolActionableTokens(pool, wrapUnderlying),
    [pool, wrapUnderlying]
  )

  const handler = useMemo(
    () => selectAddLiquidityHandler(pool, true, wrapUnderlying),
    [pool, wrapUnderlying]
  )

  const supportsNativeAdd = supportsWethIsEth(pool)
  const poolStateQuery = usePoolStateWithBalancesQuery(pool)

  const liveProportionalAmounts = useMemo(() => {
    if (!poolStateQuery.data || !actionableTokens.length) return undefined
    return extractProportionalBalances(actionableTokens, poolStateQuery.data, wrapUnderlying)
  }, [poolStateQuery.data, actionableTokens, wrapUnderlying])

  const legInputs: ZapLegInput[] | undefined = useMemo(() => {
    if (!liveProportionalAmounts || !actionableTokens.length) return undefined

    return actionableTokens.map((token, i) => ({
      tokenAddress: token.address as Address,
      symbol: token.symbol,
      decimals: token.decimals,
      proportionalAmount: liveProportionalAmounts[i] ?? 0,
      usdPrice: priceFor(token.address, chain),
    }))
  }, [liveProportionalAmounts, actionableTokens, priceFor, chain])

  const [debouncedHumanAmountIn] = useDebounce(humanAmountIn, defaultDebounceMs)

  const amountInRaw = useMemo(() => {
    if (!tokenIn || !debouncedHumanAmountIn) return 0n

    try {
      return parseUnits(debouncedHumanAmountIn, tokenIn.decimals)
    } catch {
      return 0n
    }
  }, [debouncedHumanAmountIn, tokenIn])

  const tokenInUsdPrice = tokenIn ? priceFor(tokenIn.address, chain) : 0

  // Locked quote snapshot preserved across in-flight / confirmed batches so quote refetches
  // never mutate step IDs or unmount TransactionBatchButton.
  const [lockedQuote, setLockedQuote] = useState<ZapQuote | undefined>()
  const [isLockedByExecution, setIsLockedByExecution] = useState(false)

  const legRatioKey = legInputs ? buildStableLegRatioKey(legInputs) : undefined

  const quoteQuery = useQuery({
    queryKey: [
      'kyber-zap-quote',
      quoteMode,
      chain,
      pool.id,
      tokenIn?.address,
      amountInRaw.toString(),
      slippage,
      supportsNativeAdd,
      legRatioKey,
      quoteMode === 'execute' ? userAddress : undefined,
      quoteMode === 'execute' ? isSafeAccount : undefined,
    ],
    queryFn: ({ signal }) =>
      fetchKyberZapQuote({
        chain,
        tokenIn: {
          address: tokenIn!.address as Address,
          symbol: tokenIn!.symbol,
          decimals: tokenIn!.decimals,
          usdPrice: tokenInUsdPrice,
        },
        amountInRaw,
        legs: legInputs!,
        slippagePercent: slippage,
        supportsNativeAdd,
        mode: quoteMode,
        executorAddress: quoteMode === 'execute' ? userAddress : undefined,
        origin: userAddress || undefined,
        deadline: getDefaultDeadlineSeconds(isSafeAccount),
        signal,
      }),
    enabled: !!tokenIn && amountInRaw > 0n && !!legInputs && !isLockedByExecution,
    gcTime: 0,
    retry: 0,
    // Keep preview breakdown visible while modal switches from 'preview' -> 'execute'
    placeholderData: previousData =>
      previousData &&
      previousData.amountInRaw === amountInRaw &&
      tokenIn &&
      isSameAddress(previousData.tokenInAddress, tokenIn.address)
        ? previousData
        : undefined,
    ...onlyExplicitRefetch,
  })

  const quote = lockedQuote ?? quoteQuery.data

  const stepsResult = useZapSteps({
    quote,
    tokenInAddress: tokenIn?.address as Address | undefined,
    tokenInSymbol: tokenIn?.symbol || 'token',
    canExecute,
    handler,
    slippage,
    liveProportionalAmounts,
    onSwapsConfirmedBeforeAdd: () => poolStateQuery.refetch(),
  })

  // Synchronize quote lock state with active/confirmed batches
  useEffect(() => {
    if (stepsResult.isQuoteLocked) {
      setIsLockedByExecution(true)
      setLockedQuote(current => current ?? quoteQuery.data)
    } else if (!stepsResult.isPermanentlyLocked) {
      setIsLockedByExecution(false)
      setLockedQuote(undefined)
    }
  }, [stepsResult.isQuoteLocked, stepsResult.isPermanentlyLocked, quoteQuery.data])

  // Auto-refresh executable quotes every 10s while ZapModal is open, tab is visible, and unlocked
  const { dataUpdatedAt, errorUpdatedAt, isFetching, refetch } = quoteQuery
  const isPageVisible = usePageVisibility()

  const isAutoRefreshActive =
    canExecute && !!quote && quote.mode === 'execute' && !stepsResult.isQuoteLocked

  const lastQuotedAt = Math.max(dataUpdatedAt, errorUpdatedAt)

  useEffect(() => {
    if (!isAutoRefreshActive || !isPageVisible || isFetching) return
    const delay = Math.max(0, lastQuotedAt + ZAP_QUOTE_REFRESH_MS - Date.now())

    const timeout = setTimeout(() => {
      void refetch()
    }, delay)

    return () => clearTimeout(timeout)
  }, [isAutoRefreshActive, isPageVisible, isFetching, lastQuotedAt, refetch])

  // Keep previous BPT estimate across 10s quote refreshes for the same input (pure state, no render-time ref writes)
  const inputKey = `${tokenIn?.address ?? ''}-${amountInRaw.toString()}-${slippage}`

  const [cachedBptOut, setCachedBptOut] = useState<{
    inputKey: string
    amount: bigint
    decimals: number
  }>()

  const liveBptOut = stepsResult.addSimulationQuery.data?.bptOut

  useEffect(() => {
    if (liveBptOut) {
      setCachedBptOut({
        inputKey,
        amount: liveBptOut.amount,
        decimals: liveBptOut.token.decimals,
      })
    }
  }, [inputKey, liveBptOut])

  const displayBptOut = liveBptOut
    ? { amount: liveBptOut.amount, decimals: liveBptOut.token.decimals }
    : cachedBptOut?.inputKey === inputKey
      ? { amount: cachedBptOut.amount, decimals: cachedBptOut.decimals }
      : undefined

  const bptOutHuman = displayBptOut
    ? formatUnits(displayBptOut.amount, displayBptOut.decimals)
    : undefined

  const bptUsdPrice = priceFor(pool.address, chain)
  const bptOutUsd = bptOutHuman && bptUsdPrice > 0 ? Number(bptOutHuman) * bptUsdPrice : undefined

  const quotedHumanAmountIn =
    tokenIn && amountInRaw > 0n ? Number(formatUnits(amountInRaw, tokenIn.decimals)) : 0

  const directAmountInUsd = quotedHumanAmountIn * tokenInUsdPrice

  const isQuoteForCurrentInput =
    !!quote &&
    !!tokenIn &&
    quote.amountInRaw === amountInRaw &&
    isSameAddress(quote.tokenInAddress, tokenIn.address)

  const amountInUsd =
    directAmountInUsd > 0
      ? directAmountInUsd
      : isQuoteForCurrentInput
        ? calcZapFallbackAmountInUsd(quote.legs, address => priceFor(address, chain))
        : 0

  const fallbackTokenInUsdPrice =
    tokenInUsdPrice === 0 && amountInUsd > 0 && quotedHumanAmountIn > 0
      ? amountInUsd / quotedHumanAmountIn
      : undefined

  const bptOutValueDelta = calcZapBptValueDelta(bptOutUsd, amountInUsd)

  const swapPriceImpact = useMemo(
    () =>
      quote
        ? calcZapSwapPriceImpact(quote.legs, amountInUsd, address => priceFor(address, chain))
        : undefined,
    [quote, amountInUsd, priceFor, chain]
  )

  return {
    pool,
    chain,
    capability,
    actionableTokens,
    poolStateQuery,
    quoteQuery,
    quote,
    amountInRaw,
    amountInUsd,
    fallbackTokenInUsdPrice,
    bptOutHuman,
    bptOutUsd,
    bptOutValueDelta,
    swapPriceImpact,
    isAutoRefreshActive,
    lastQuotedAt,
    ...stepsResult,
  }
}

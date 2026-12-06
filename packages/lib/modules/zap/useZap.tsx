'use client'

import { HumanAmount } from '@frontier-fi/sdk'
import { useApolloClient } from '@apollo/client/react'
import { useQuery } from '@tanstack/react-query'
import { getChainId, getNativeAssetAddress, getNetworkConfig } from '@repo/lib/config/app.config'
import { isSameAddress } from '@repo/lib/shared/utils/addresses'
import { defaultDebounceMs, onlyExplicitRefetch } from '@repo/lib/shared/utils/queries'
import { getDefaultDeadlineSeconds } from '@repo/lib/shared/utils/time'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useDebounce } from 'use-debounce'
import { Address, formatUnits, parseUnits, TransactionReceipt } from 'viem'
import { _calculateProportionalHumanAmountsIn } from '../pool/actions/add-liquidity/form/useProportionalInputs'
import { selectAddLiquidityHandler } from '../pool/actions/add-liquidity/handlers/selectAddLiquidityHandler'
import { usePoolStateWithBalancesQuery } from '../pool/actions/add-liquidity/queries/usePoolStateWithBalancesQuery'
import { useAddLiquiditySimulationQuery } from '../pool/actions/add-liquidity/queries/useAddLiquiditySimulationQuery'
import { useAddLiquidityStep } from '../pool/actions/add-liquidity/useAddLiquidityStep'
import { LiquidityActionHelpers } from '../pool/actions/LiquidityActionHelpers'
import { getDefaultWrapUnderlying, getPoolActionableTokens } from '../pool/pool-tokens.utils'
import { isBoosted } from '../pool/pool.helpers'
import { usePool } from '../pool/PoolProvider'
import { usePermit2ApprovalSteps } from '../tokens/approvals/permit2/usePermit2ApprovalSteps'
import { permit2Address } from '../tokens/approvals/permit2/permit2.helpers'
import { RawAmount } from '../tokens/approvals/approval-rules'
import { useTokenApprovalSteps } from '../tokens/approvals/useTokenApprovalSteps'
import { ApiToken } from '../tokens/token.types'
import { useTokenBalances } from '../tokens/TokenBalancesProvider'
import { useTokens } from '../tokens/TokensProvider'
import {
  ManagedResult,
  TransactionLabels,
  TransactionStep,
} from '../transactions/transaction-steps/lib'
import { TransactionBatchButton } from '../transactions/transaction-steps/TransactionBatchButton'
import { isTransactionSuccess } from '../transactions/transaction-steps/transaction.helper'
import { buildTxBatch } from '../transactions/transaction-steps/tx-batch.helpers'
import { useStepsTransactionState } from '../transactions/transaction-steps/useStepsTransactionState'
import { useShouldBatchTransactions } from '../transactions/transaction-steps/tx-batch.hooks'
import { useTransactionSteps } from '../transactions/transaction-steps/useTransactionSteps'
import { useUserSettings } from '../user/settings/UserSettingsProvider'
import { useIsSafeAccount } from '../web3/safe.hooks'
import { useUserAccount } from '../web3/UserAccountProvider'
import { useKyberSwapSteps } from './kyber/useKyberSwapSteps'
import { useZapSwapStep } from './useZapSwapStep'
import { getReceivedAmounts, toProportionalHumanAmountsIn } from './zap.helpers'
import { fetchZapQuote, ZapLegInput } from './zap.quote'
import { ZapSource } from './zap.types'
import { chunkSteps, getReducedMaxBatchCalls, isBundleTooLargeError } from './zap.batching'
import { useZapMaxBatchCalls } from './useZapMaxBatchCalls'

// Quotes go stale quickly (prices move, KyberSwap routes expire): refresh until a transaction is sent
export const ZAP_QUOTE_REFRESH_MS = 10_000

type Params = {
  tokenIn?: ApiToken
  humanAmountIn: string
  source: ZapSource
}

export type UseZapResponse = ReturnType<typeof useZap>

// No quote refreshes (and no KyberSwap API calls) while the tab is in the background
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

function isSubmitted(transaction?: ManagedResult) {
  return (
    !!transaction &&
    (transaction.execution.isPending ||
      !!transaction.execution.data ||
      transaction.result.isSuccess)
  )
}

// Stable id of the step that sends these steps as one batch
function getBatchStepId(memberIds: string[]) {
  return `zap-batch-${memberIds[0]}-${memberIds.length}`
}

function uniqueReceipts(receipts: unknown[]): TransactionReceipt[] {
  const byHash = new Map<string, TransactionReceipt>()

  receipts.forEach(receipt => {
    const value = receipt as TransactionReceipt | null | undefined
    if (value?.transactionHash) byHash.set(value.transactionHash, value)
  })

  return [...byHash.values()]
}

/**
 * Zap = swap token in into every pool token, in proportion to the pool balances, then add
 * liquidity proportionally.
 *
 * - frontier source: all swaps in one BatchRouter transaction (API SOR over Frontier pools)
 * - kyber source: one KyberSwap router call per pool token
 *
 * Wallets that support atomic batching (Safe, EIP-5792) send approvals, swaps and the add as a
 * single batch, using the minimum amounts out of the swaps for the add. If the wallet refuses the
 * bundle as too large, the zap is split into consecutive smaller batches. Other wallets send the
 * transactions one by one. Whenever the add comes after the swaps, it uses the exact amounts
 * received.
 *
 * Must be used inside a PoolProvider.
 */
export function useZap({ tokenIn, humanAmountIn, source }: Params) {
  const { pool, chain } = usePool()
  const apolloClient = useApolloClient()
  const { userAddress } = useUserAccount()
  const { slippage } = useUserSettings()
  const { priceFor } = useTokens()
  const isSafeAccount = useIsSafeAccount()
  const shouldBatchTransactions = useShouldBatchTransactions()
  const { refetchBalances } = useTokenBalances()

  // Once anything is sent the quote must stay fixed: its legs drive the following steps
  const [isQuoteLocked, setIsQuoteLocked] = useState(false)
  // Any transaction sent (approvals included) stops the auto refresh, so approved amounts stay valid
  const [isAutoRefreshPaused, setIsAutoRefreshPaused] = useState(false)

  /**
   * Pool tokens and the proportions they must be deposited in
   */
  const wrapUnderlying = useMemo(() => getDefaultWrapUnderlying(pool), [pool])

  const actionableTokens = useMemo(
    () => getPoolActionableTokens(pool, wrapUnderlying),
    [pool, wrapUnderlying]
  )

  const helpers = useMemo(() => new LiquidityActionHelpers(pool), [pool])

  const handler = useMemo(
    () => selectAddLiquidityHandler(pool, true, wrapUnderlying),
    [pool, wrapUnderlying]
  )

  const poolStateQuery = usePoolStateWithBalancesQuery(pool)

  const legInputs: ZapLegInput[] | undefined = useMemo(() => {
    if (!poolStateQuery.data || !actionableTokens.length) return undefined

    const probe = _calculateProportionalHumanAmountsIn({
      token: actionableTokens[0]!,
      humanAmount: '1' as HumanAmount,
      helpers,
      wethIsEth: false,
      wrapUnderlying,
      poolStateWithBalances: poolStateQuery.data,
    })

    return actionableTokens.map(token => {
      const amount = probe.find(p => isSameAddress(p.tokenAddress, token.address))
      return {
        tokenAddress: token.address as Address,
        symbol: token.symbol,
        decimals: token.decimals,
        proportionalAmount: Number(amount?.humanAmount || 0),
        usdPrice: priceFor(token.address, chain),
      }
    })
  }, [poolStateQuery.data, actionableTokens, helpers, wrapUnderlying, chain])

  /**
   * Quote: how to split token in and how to buy each pool token
   */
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

  const quoteQuery = useQuery({
    queryKey: [
      'zap-quote',
      source,
      chain,
      pool.id,
      tokenIn?.address,
      amountInRaw.toString(),
      slippage,
      legInputs?.map(leg => `${leg.tokenAddress}:${leg.proportionalAmount}`).join(','),
      // KyberSwap calldata is built for a specific sender/recipient
      source === 'kyber' ? userAddress : undefined,
    ],
    queryFn: () =>
      fetchZapQuote({
        source,
        apolloClient,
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
        account: userAddress || undefined,
        deadline: getDefaultDeadlineSeconds(isSafeAccount),
      }),
    enabled: !!tokenIn && amountInRaw > 0n && !!legInputs && !isQuoteLocked,
    gcTime: 0,
    retry: 1,
    ...onlyExplicitRefetch,
  })

  const quote = quoteQuery.data

  /*
    Auto refresh: re-quote ZAP_QUOTE_REFRESH_MS after the last quote arrived (not on a fixed
    interval), so a slow quote never overlaps the next one and the UI countdown is exact.
    A refetch on the same key keeps the current quote on screen while the new one loads.
  */
  const { dataUpdatedAt, errorUpdatedAt, isFetching, refetch } = quoteQuery
  const isPageVisible = usePageVisibility()
  const isAutoRefreshActive = !!quote && !isAutoRefreshPaused && !isQuoteLocked
  // A failed refresh waits a full interval too, instead of retrying in a loop
  const lastQuotedAt = Math.max(dataUpdatedAt, errorUpdatedAt)

  useEffect(() => {
    if (!isAutoRefreshActive || !isPageVisible || isFetching) return
    const delay = Math.max(0, lastQuotedAt + ZAP_QUOTE_REFRESH_MS - Date.now())
    const timeout = setTimeout(() => refetch(), delay)
    return () => clearTimeout(timeout)
  }, [isAutoRefreshActive, isPageVisible, isFetching, lastQuotedAt, refetch])

  const tokenInAddress = tokenIn?.address as Address | undefined
  const tokenInSymbol = tokenIn?.symbol || 'token'

  /**
   * Swap steps
   */
  const frontierSwapStep = useZapSwapStep({
    chain,
    quote: quote?.source === 'frontier' ? quote : undefined,
    tokenInSymbol,
  })

  const kyberSwapSteps = useKyberSwapSteps({ chain, quote, tokenInSymbol })

  const swapSteps: TransactionStep[] = useMemo(() => {
    if (!quote) return []
    if (quote.source === 'kyber') return kyberSwapSteps
    return quote.swapPaths.length ? [frontierSwapStep] : []
  }, [quote, kyberSwapSteps, frontierSwapStep])

  /**
   * Batches (wallets that batch only). The zap is sent as one atomic batch, or, once the wallet
   * refused a bundle as too large, as consecutive batches of at most maxBatchCalls calls.
   * A step sent inside a batch never gets its own transaction, so batches that went through
   * are remembered (in order) to know which steps are done and where their receipts are.
   */
  const batchTransactions = useStepsTransactionState()
  const [maxBatchCalls, setMaxBatchCalls] = useZapMaxBatchCalls()
  // Step ids of every confirmed transaction (a batch, or a lone step), in the order they were sent
  const [sentChunks, setSentChunks] = useState<string[][]>([])

  const confirmedBatches = sentChunks
    .filter(memberIds => memberIds.length > 1)
    .map(memberIds => {
      const id = getBatchStepId(memberIds)
      return { id, memberIds, transaction: batchTransactions.getTransaction(id) }
    })
    .filter(batch => isTransactionSuccess(batch.transaction))

  const completedInBatchIds = new Set(confirmedBatches.flatMap(batch => batch.memberIds))

  const isStepDone = (step: TransactionStep) =>
    completedInBatchIds.has(step.id) || step.isComplete()

  const swapStepIds = new Set(swapSteps.map(step => step.id))

  const swapReceipts = uniqueReceipts([
    ...swapSteps.map(step => step.transaction?.result.data),
    ...confirmedBatches
      .filter(batch => batch.memberIds.some(id => swapStepIds.has(id)))
      .map(batch => batch.transaction?.result.data),
  ])

  // Steps are rebuilt every render: key the receipts by hash so the amounts below stay memoized
  const swapReceiptsKey = swapReceipts.map(receipt => receipt.transactionHash).join(',')

  const isSwapConfirmed =
    swapSteps.length > 0 &&
    swapSteps.every(
      step => completedInBatchIds.has(step.id) || isTransactionSuccess(step.transaction)
    )

  /**
   * Amounts used by the proportional add liquidity:
   * - before the swaps (and always when batching): the minimum amounts out
   * - after the swaps were sent one by one: the exact amounts transferred to the user
   */
  const nativeAssetAddress = getNativeAssetAddress(chain) as Address

  const addAmountsRaw = useMemo(() => {
    if (!quote) return []
    if (!isSwapConfirmed || !userAddress) return quote.legs.map(leg => leg.minAmountOutRaw)

    const boughtTokens = quote.legs.filter(leg => !leg.isDirect).map(leg => leg.tokenAddress)
    const received: Record<Address, bigint> = {}

    swapReceipts.forEach(receipt => {
      const amounts = getReceivedAmounts(receipt.logs, userAddress, boughtTokens)

      Object.entries(amounts).forEach(([token, amount]) => {
        received[token as Address] = (received[token as Address] ?? 0n) + amount
      })
    })

    return quote.legs.map(leg =>
      leg.isDirect ? leg.amountInRaw : received[leg.tokenAddress.toLowerCase() as Address] || 0n
    )
  }, [quote, isSwapConfirmed, userAddress, swapReceiptsKey])

  const humanAmountsIn = useMemo(() => {
    if (!quote) return []

    const legs = quote.legs.map(leg => ({
      ...leg,
      // Native token in deposited directly as the wrapped native pool token (wethIsEth add)
      tokenAddress: leg.isDirect && quote.isNativeIn ? nativeAssetAddress : leg.tokenAddress,
    }))

    return toProportionalHumanAmountsIn(legs, addAmountsRaw)
  }, [quote, addAmountsRaw, nativeAssetAddress])

  const addSimulationQuery = useAddLiquiditySimulationQuery({
    handler,
    humanAmountsIn,
    enabled: !!quote,
    referenceAmountAddress: humanAmountsIn[0]?.tokenAddress,
  })

  /**
   * Approvals
   */
  const isFrontierSource = quote?.source === 'frontier'
  const directLeg = quote?.legs.find(leg => leg.isDirect)
  const networkConfig = getNetworkConfig(chain)

  // Token in -> swap spender (Permit2 for the BatchRouter, the router itself for KyberSwap).
  // With Frontier the direct deposit also goes through Permit2, so it is approved here too.
  const swapSpender = isFrontierSource ? permit2Address(chain) : quote?.swapRouter

  const swapApprovalAmounts: RawAmount[] = useMemo(() => {
    if (!quote || !tokenInAddress) return []

    const directAmount = isFrontierSource ? (directLeg?.amountInRaw ?? 0n) : 0n
    const rawAmount = quote.swapAmountInRaw + directAmount
    if (rawAmount === 0n) return []

    return [{ address: tokenInAddress, rawAmount, symbol: tokenInSymbol }]
  }, [quote, tokenInAddress, directLeg, tokenInSymbol, isFrontierSource])

  const swapPermit2ApprovalAmounts: RawAmount[] = useMemo(() => {
    if (!quote || !isFrontierSource || !tokenInAddress || quote.swapAmountInRaw === 0n) return []
    return [{ address: tokenInAddress, rawAmount: quote.swapAmountInRaw, symbol: tokenInSymbol }]
  }, [quote, isFrontierSource, tokenInAddress, tokenInSymbol])

  // Pool tokens -> Permit2 (bought tokens, plus the direct deposit for KyberSwap)
  const depositApprovalAmounts: RawAmount[] = useMemo(() => {
    if (!quote) return []

    return quote.legs
      .filter(leg => !leg.isDirect || (!isFrontierSource && !quote.isNativeIn))
      .map(leg => ({
        address: leg.tokenAddress,
        // expected amounts are an upper bound of what the add liquidity will pull
        rawAmount: leg.isDirect ? leg.amountInRaw : leg.expectedAmountOutRaw,
        symbol: leg.symbol,
      }))
  }, [quote, isFrontierSource])

  // Permit2 -> add liquidity router, for every token deposited
  const addPermit2ApprovalAmounts: RawAmount[] = useMemo(() => {
    if (!quote) return []

    return quote.legs.map(leg => ({
      address: leg.isDirect && quote.isNativeIn ? nativeAssetAddress : leg.tokenAddress,
      rawAmount: leg.isDirect ? leg.amountInRaw : leg.expectedAmountOutRaw,
      symbol: leg.symbol,
    }))
  }, [quote, nativeAssetAddress])

  const addRouter =
    addSimulationQuery.data?.to ||
    (isBoosted(pool)
      ? networkConfig.contracts.balancer.compositeLiquidityRouterBoosted
      : networkConfig.contracts.balancer.router)

  const swapApprovals = useTokenApprovalSteps({
    spenderAddress: swapSpender || permit2Address(chain),
    chain,
    approvalAmounts: swapApprovalAmounts,
    actionType: 'Swapping',
    isPermit2: isFrontierSource,
    wethIsEth: quote?.isNativeIn,
    enabled: !!quote && !!swapSpender,
  })

  const swapPermit2Approvals = usePermit2ApprovalSteps({
    chain,
    approvalAmounts: swapPermit2ApprovalAmounts,
    actionType: 'Swapping',
    enabled: isFrontierSource && !quote?.isNativeIn,
    router: networkConfig.contracts.balancer.batchRouter,
  })

  const depositApprovals = useTokenApprovalSteps({
    spenderAddress: permit2Address(chain),
    chain,
    approvalAmounts: depositApprovalAmounts,
    actionType: 'AddLiquidity',
    isPermit2: true,
    enabled: !!quote,
  })

  const addPermit2Approvals = usePermit2ApprovalSteps({
    chain,
    approvalAmounts: addPermit2ApprovalAmounts,
    actionType: 'AddLiquidity',
    enabled: !!quote,
    router: addRouter,
  })

  const addLiquidityStep = useAddLiquidityStep({
    handler,
    humanAmountsIn,
    simulationQuery: addSimulationQuery,
    slippage,
  })

  /**
   * Steps
   */
  const chainId = getChainId(chain)
  const lockingStepIds = new Set([...swapStepIds, addLiquidityStep.id])

  function buildBatchStep(members: TransactionStep[], index: number, total: number) {
    const memberIds = members.map(step => step.id)
    const id = getBatchStepId(memberIds)
    const last = members[members.length - 1]!
    const transaction = batchTransactions.getTransaction(id)
    const hasAdd = memberIds.includes(addLiquidityStep.id)
    const hasSwap = memberIds.some(stepId => swapStepIds.has(stepId))
    const hasApproval = members.some(member => member.stepType === 'tokenApproval')
    const swapAction = hasApproval ? 'Approve and swap' : 'Swap'
    const action = hasAdd ? (hasSwap ? 'Zap' : 'Add liquidity') : hasSwap ? swapAction : 'Approve'
    const name = total > 1 ? `${action} (${index + 1} of ${total})` : action
    const isConfirmed = isTransactionSuccess(transaction)

    const labels: TransactionLabels = {
      // Button label: what this wallet transaction does, and which one it is
      init: name,
      /*
        The step tracker lists a pending batch's calls with the title as the last one, so it must
        name the last call (e.g. "USDC: Approve Permit2"). Once sent, the title names the batch.
      */
      title: isConfirmed ? name : last.labels.title || last.labels.init,
      confirming: 'Confirming batch...',
      confirmed: hasAdd ? 'Liquidity added!' : 'Batch confirmed!',
      tooltip: `Sends ${members.length} calls as one transaction`,
      description: `Sends ${members.length} calls as one transaction`,
    }

    const step: TransactionStep = {
      id,
      stepType: last.stepType,
      labels,
      details: { gasless: false, type: 'Gas transaction' },
      transaction,
      isComplete: () => isTransactionSuccess(transaction) || members.every(isStepDone),
      // The add liquidity call data is only built once its step is active
      onActivated: () => members.forEach(member => member.onActivated?.()),
      onDeactivated: () => members.forEach(member => member.onDeactivated?.()),
      renderAction: () => last.renderAction(),
      renderBatchAction: (currentStep: TransactionStep) => (
        <TransactionBatchButton
          chainId={chainId}
          currentStep={currentStep}
          key={id}
          labels={labels}
          onSubmitError={error => {
            if (!isBundleTooLargeError(error)) return
            setMaxBatchCalls(getReducedMaxBatchCalls(buildTxBatch(currentStep).length))
          }}
          onTransactionChange={batchTransactions.setTransactionFn(id)}
        />
      ),
      isBatchEnd: true,
      batchableTxCall: last.batchableTxCall,
      nestedSteps: members
        .slice(0, -1)
        .map(member => ({ ...member, isComplete: () => isStepDone(member) })),
    }

    return step
  }

  // Rebuilt every render: batch completion is read from refs and per-batch transaction state
  const { steps, orderedSteps, chunks } = (() => {
    if (!quote) return { steps: [], orderedSteps: [], chunks: [] }

    const orderedSteps: TransactionStep[] = [
      ...swapApprovals.steps,
      ...(isFrontierSource ? swapPermit2Approvals.steps : []),
      ...swapSteps,
      ...depositApprovals.steps,
      // Permit2 approval ids are per token: suffix them to avoid clashing with the swap ones
      ...addPermit2Approvals.steps.map(step => ({ ...step, id: `${step.id}-add` })),
      addLiquidityStep,
    ]

    if (!shouldBatchTransactions) return { steps: orderedSteps, orderedSteps, chunks: [] }

    const stepsById = new Map(orderedSteps.map(step => [step.id, step]))
    const sentIds = new Set(sentChunks.flat())

    // Transactions already sent keep their place, the rest is split from what is still pending
    const sentStepChunks = sentChunks.map(memberIds =>
      memberIds.map(id => stepsById.get(id)).filter((step): step is TransactionStep => !!step)
    )

    const pendingChunks = chunkSteps(
      orderedSteps.filter(step => !sentIds.has(step.id) && !isStepDone(step)),
      maxBatchCalls ?? Infinity
    )

    const chunks = [...sentStepChunks, ...pendingChunks].filter(chunk => chunk.length > 0)

    const steps = chunks.map((chunk, i) =>
      chunk.length === 1 ? chunk[0]! : buildBatchStep(chunk, i, chunks.length)
    )

    return { steps, orderedSteps, chunks }
  })()

  const batchMemberIds: Record<string, string[]> = Object.fromEntries(
    chunks
      .filter(chunk => chunk.length > 1)
      .map(chunk => {
        const memberIds = chunk.map(step => step.id)
        return [getBatchStepId(memberIds), memberIds]
      })
  )

  // Remember transactions that went through, so their steps stay done and keep their place
  const newlySentChunks = steps
    .map((step, i) =>
      isTransactionSuccess(step.transaction) ? chunks[i]?.map(member => member.id) : undefined
    )
    .filter((memberIds): memberIds is string[] => !!memberIds)
    .filter(memberIds => !sentChunks.some(sent => sent.join(',') === memberIds.join(',')))

  const newlySentKey = newlySentChunks.map(memberIds => memberIds.join(',')).join('|')

  useEffect(() => {
    if (newlySentChunks.length) setSentChunks(current => [...current, ...newlySentChunks])
  }, [newlySentKey])

  // Side effects of the steps sent inside a batch (refetch allowances, balances, pool)
  const handledBatchIdsRef = useRef(new Set<string>())
  const confirmedBatchKey = confirmedBatches.map(batch => batch.id).join(',')

  useEffect(() => {
    confirmedBatches.forEach(batch => {
      if (handledBatchIdsRef.current.has(batch.id)) return
      handledBatchIdsRef.current.add(batch.id)

      batch.memberIds.forEach(id => {
        void orderedSteps.find(step => step.id === id)?.onSuccess?.()
      })

      refetchBalances()
    })
  }, [confirmedBatchKey])

  const isLoadingSteps =
    swapApprovals.isLoading ||
    swapPermit2Approvals.isLoading ||
    depositApprovals.isLoading ||
    addPermit2Approvals.isLoading

  const transactionSteps = useTransactionSteps(steps, isLoadingSteps)

  // Sending a swap or the add fixes the quote (sending only approvals does not)
  const isAnyTransactionSubmitted =
    swapSteps.some(step => isSubmitted(step.transaction)) ||
    isSubmitted(addLiquidityStep.transaction) ||
    steps.some(
      step =>
        isSubmitted(step.transaction) &&
        (batchMemberIds[step.id] ?? []).some(id => lockingStepIds.has(id))
    )

  const allSteps = steps.flatMap(step => [step, ...(step.nestedSteps ?? [])])
  const isAnyStepSubmitted = allSteps.some(step => isSubmitted(step.transaction))

  useEffect(() => {
    if (isAnyTransactionSubmitted) setIsQuoteLocked(true)
  }, [isAnyTransactionSubmitted])

  useEffect(() => {
    if (isAnyStepSubmitted) setIsAutoRefreshPaused(true)
  }, [isAnyStepSubmitted])

  // Number of wallet transactions when batching (1 = the whole zap is atomic)
  const batchCount = shouldBatchTransactions ? steps.length : undefined

  /**
   * Summary values
   */
  /*
    Each quote refresh changes the amounts, so the add simulation reloads under a new key.
    Keep showing the last estimate for the same input meanwhile, instead of a skeleton.
  */
  const inputKey = `${source}-${tokenIn?.address}-${amountInRaw}`
  const lastBptOut = useRef<{ inputKey: string; value: typeof addSimulationQuery.data }>(undefined)
  if (addSimulationQuery.data) lastBptOut.current = { inputKey, value: addSimulationQuery.data }

  const bptOut =
    addSimulationQuery.data?.bptOut ??
    (lastBptOut.current?.inputKey === inputKey ? lastBptOut.current.value?.bptOut : undefined)

  const bptOutHuman = bptOut ? formatUnits(bptOut.amount, bptOut.token.decimals) : undefined
  const bptUsdPrice = priceFor(pool.address, chain)
  const bptOutUsd = bptOutHuman ? Number(bptOutHuman) * bptUsdPrice : undefined
  const amountInUsd = Number(formatUnits(amountInRaw, tokenIn?.decimals ?? 18)) * tokenInUsdPrice

  // Value lost between what goes in and the (minimum) BPT value that comes out
  const estimatedValueLoss =
    bptOutUsd && amountInUsd > 0 ? Math.max(0, 1 - bptOutUsd / amountInUsd) : undefined

  const isZapComplete = transactionSteps.lastTransactionConfirmed && !!quote

  const addLiquidityTxHash = isZapComplete
    ? transactionSteps.lastTransaction?.result?.data?.transactionHash
    : undefined

  return {
    pool,
    chain,
    actionableTokens,
    quoteQuery,
    quote,
    poolStateQuery,
    addSimulationQuery,
    transactionSteps,
    isQuoteLocked,
    isAutoRefreshActive,
    lastQuotedAt,
    isSwapConfirmed,
    batchCount,
    isBatchSizeLimited: shouldBatchTransactions && maxBatchCalls !== undefined,
    addAmountsRaw,
    bptOutHuman,
    bptOutUsd,
    amountInUsd,
    estimatedValueLoss,
    isZapComplete,
    swapTxHashes: swapReceipts.map(receipt => receipt.transactionHash),
    addLiquidityTxHash,
  }
}

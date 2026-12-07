'use client'

import { useToast } from '@chakra-ui/react'
import { getChainId, getNativeAssetAddress, getNetworkConfig } from '@repo/lib/config/app.config'
import { isBoosted } from '@repo/lib/modules/pool/pool.helpers'
import { usePool } from '@repo/lib/modules/pool/PoolProvider'
import { RawAmount } from '@repo/lib/modules/tokens/approvals/approval-rules'
import { permit2Address } from '@repo/lib/modules/tokens/approvals/permit2/permit2.helpers'
import { usePermit2ApprovalSteps } from '@repo/lib/modules/tokens/approvals/permit2/usePermit2ApprovalSteps'
import { useTokenApprovalSteps } from '@repo/lib/modules/tokens/approvals/useTokenApprovalSteps'
import { useTokenBalances } from '@repo/lib/modules/tokens/TokenBalancesProvider'
import {
  ManagedResult,
  TransactionLabels,
  TransactionStep,
} from '@repo/lib/modules/transactions/transaction-steps/lib'
import { isTransactionSuccess } from '@repo/lib/modules/transactions/transaction-steps/transaction.helper'
import { TransactionBatchButton } from '@repo/lib/modules/transactions/transaction-steps/TransactionBatchButton'
import { DisabledTransactionButton } from '@repo/lib/modules/transactions/transaction-steps/TransactionStepButton'
import { ManagedSendTransactionButton } from '@repo/lib/modules/transactions/transaction-steps/TransactionButton'
import { useTransactionState } from '@repo/lib/modules/transactions/transaction-steps/TransactionStateProvider'
import { buildTxBatch } from '@repo/lib/modules/transactions/transaction-steps/tx-batch.helpers'
import { useStepsTransactionState } from '@repo/lib/modules/transactions/transaction-steps/useStepsTransactionState'
import { useTransactionSteps } from '@repo/lib/modules/transactions/transaction-steps/useTransactionSteps'
import { useUserAccount } from '@repo/lib/modules/web3/UserAccountProvider'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Address, TransactionReceipt } from 'viem'
import { AddLiquidityHandler } from '../handlers/AddLiquidity.handler'
import { useAddLiquiditySimulationQuery } from '../queries/useAddLiquiditySimulationQuery'
import { useAddLiquidityStep } from '../useAddLiquidityStep'
import { useZapMaxBatchCalls } from './useZapMaxBatchCalls'
import { chunkSteps, getReducedMaxBatchCalls, isBundleTooLargeError } from './zap.batching'
import { getReceivedAmounts, toProportionalHumanAmountsIn } from './zap.helpers'
import { ZapQuote } from './zap.types'

function isStepTransactionActive(transaction?: ManagedResult): boolean {
  return (
    !!transaction &&
    (transaction.execution.isPending ||
      !!transaction.execution.data ||
      transaction.result.isLoading ||
      transaction.result.isSuccess)
  )
}

function getBatchStepId(memberIds: string[]): string {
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

function maxBigInt(a: bigint, b: bigint): bigint {
  return a > b ? a : b
}

export type UseZapStepsParams = {
  quote?: ZapQuote
  tokenInAddress?: Address
  tokenInSymbol: string
  /**
   * True only when an EIP-5792 / Safe wallet is connected, bundling is enabled, and ZapModal is open.
   * When false, no approval/execution steps are built (strict teaser-only guard).
   */
  canExecute: boolean
  handler: AddLiquidityHandler
  slippage: string
  /**
   * Fresh pool balances (same order as quote.legs) used to pick the limiting token when
   * swaps execute in an earlier batch than add liquidity (EIP-5792 5740 split).
   */
  liveProportionalAmounts?: number[]
  onSwapsConfirmedBeforeAdd?: () => void | Promise<unknown>
}

export function useZapSteps({
  quote,
  tokenInAddress,
  tokenInSymbol,
  canExecute,
  handler,
  slippage,
  liveProportionalAmounts,
  onSwapsConfirmedBeforeAdd,
}: UseZapStepsParams) {
  const { pool, chain } = usePool()
  const { userAddress } = useUserAccount()
  const { refetchBalances } = useTokenBalances()
  const { isBatchSubmitting } = useTransactionState()
  const toast = useToast()

  const chainId = getChainId(chain)
  const nativeAssetAddress = getNativeAssetAddress(chain) as Address
  const networkConfig = getNetworkConfig(chain)

  const batchTransactions = useStepsTransactionState()
  const swapTransactions = useStepsTransactionState()
  const [maxBatchCalls, setMaxBatchCalls] = useZapMaxBatchCalls()
  // Member step IDs for every confirmed batch (or lone step), in execution order
  const [sentChunks, setSentChunks] = useState<string[][]>([])

  const isExecutable = canExecute && quote?.mode === 'execute'

  // Build KyberSwap leg steps (used for both batchableTxCall and swap completion tracking)
  const kyberSwapSteps: TransactionStep[] = useMemo(() => {
    if (!isExecutable || !quote) return []

    return quote.legs
      .filter(leg => !leg.isDirect)
      .map(leg => {
        const id = `kyber-swap-${leg.tokenAddress.toLowerCase()}`
        const transaction = swapTransactions.getTransaction(id)

        const labels: TransactionLabels = {
          init: `Swap for ${leg.symbol}`,
          title: `Swap for ${leg.symbol}`,
          confirming: 'Confirming swap...',
          confirmed: 'Swapped!',
          tooltip: `Swap ${tokenInSymbol} for ${leg.symbol} via KyberSwap`,
          description: `Swap ${tokenInSymbol} for ${leg.symbol} via KyberSwap`,
        }

        const txConfig = leg.kyberSwap
          ? {
              account: userAddress,
              chainId,
              to: leg.kyberSwap.to,
              data: leg.kyberSwap.data,
              value: leg.kyberSwap.value,
            }
          : undefined

        return {
          id,
          stepType: 'swap',
          labels,
          details: { gasless: false, type: 'Gas transaction' },
          transaction,
          isComplete: () => isTransactionSuccess(transaction),
          onSuccess: () => refetchBalances(),
          renderAction: () => {
            if (!txConfig) return <DisabledTransactionButton />
            return (
              <ManagedSendTransactionButton
                id={id}
                key={id}
                labels={labels}
                onTransactionChange={swapTransactions.setTransactionFn(id)}
                txConfig={txConfig}
              />
            )
          },
          batchableTxCall: leg.kyberSwap
            ? { to: leg.kyberSwap.to, data: leg.kyberSwap.data, value: leg.kyberSwap.value }
            : undefined,
        } satisfies TransactionStep
      })
  }, [isExecutable, quote, tokenInSymbol, userAddress, chainId, swapTransactions, refetchBalances])

  const confirmedBatches = sentChunks
    .filter(memberIds => memberIds.length > 1)
    .map(memberIds => {
      const id = getBatchStepId(memberIds)
      return { id, memberIds, transaction: batchTransactions.getTransaction(id) }
    })
    .filter(batch => isTransactionSuccess(batch.transaction))

  const completedInBatchIds = new Set(confirmedBatches.flatMap(batch => batch.memberIds))
  const swapStepIds = new Set(kyberSwapSteps.map(step => step.id))

  const swapReceipts = uniqueReceipts([
    ...kyberSwapSteps.map(step => step.transaction?.result.data),
    ...confirmedBatches
      .filter(batch => batch.memberIds.some(id => swapStepIds.has(id)))
      .map(batch => batch.transaction?.result.data),
  ])

  const swapReceiptsKey = swapReceipts.map(receipt => receipt.transactionHash).join(',')

  const isSwapConfirmed =
    kyberSwapSteps.length > 0 &&
    kyberSwapSteps.every(
      step => completedInBatchIds.has(step.id) || isTransactionSuccess(step.transaction)
    )

  const addLiquidityStepId = 'add-liquidity'
  const isAddConfirmedInBatch = completedInBatchIds.has(addLiquidityStepId)
  const isSwapConfirmedBeforeAdd = isSwapConfirmed && !isAddConfirmedInBatch

  // When EIP-5792 5740 splits swaps into Batch 1 and add liquidity into Batch 2, refetch live pool
  // balances once swaps land so the limiting token is computed against post-swap pool ratios.
  const hasRefetchedPoolForSwapsRef = useRef(false)
  const onSwapsConfirmedRef = useRef(onSwapsConfirmedBeforeAdd)

  useEffect(() => {
    onSwapsConfirmedRef.current = onSwapsConfirmedBeforeAdd
  }, [onSwapsConfirmedBeforeAdd])

  useEffect(() => {
    if (isSwapConfirmedBeforeAdd && !hasRefetchedPoolForSwapsRef.current) {
      hasRefetchedPoolForSwapsRef.current = true
      void onSwapsConfirmedRef.current?.()
    }
  }, [isSwapConfirmedBeforeAdd])

  // Parse exact received amounts when swaps executed in a prior batch (5740 split)
  const receivedAmountsByToken = useMemo(() => {
    if (!quote || !isSwapConfirmedBeforeAdd || !userAddress) return undefined

    const boughtTokens = quote.legs.filter(leg => !leg.isDirect).map(leg => leg.tokenAddress)
    const received: Record<Address, bigint> = {}

    swapReceipts.forEach(receipt => {
      const amounts = getReceivedAmounts(receipt.logs, userAddress, boughtTokens)

      Object.entries(amounts).forEach(([token, amount]) => {
        received[token as Address] = (received[token as Address] ?? 0n) + amount
      })
    })

    return received
  }, [quote, isSwapConfirmedBeforeAdd, userAddress, swapReceiptsKey])

  const addAmountsRaw = useMemo(() => {
    if (!quote) return []
    if (!receivedAmountsByToken) return quote.legs.map(leg => leg.minAmountOutRaw)

    return quote.legs.map(leg =>
      leg.isDirect
        ? leg.amountInRaw
        : (receivedAmountsByToken[leg.tokenAddress.toLowerCase() as Address] ?? 0n)
    )
  }, [quote, receivedAmountsByToken])

  const humanAmountsIn = useMemo(() => {
    if (!quote) return []

    const legs = quote.legs.map((leg, i) => ({
      ...leg,
      proportionalAmount:
        isSwapConfirmedBeforeAdd &&
        liveProportionalAmounts &&
        liveProportionalAmounts[i] !== undefined &&
        liveProportionalAmounts[i]! > 0
          ? liveProportionalAmounts[i]!
          : leg.proportionalAmount,
      tokenAddress:
        leg.isDirect && quote.usesNativeDirectDeposit ? nativeAssetAddress : leg.tokenAddress,
    }))

    return toProportionalHumanAmountsIn(legs, addAmountsRaw)
  }, [quote, addAmountsRaw, isSwapConfirmedBeforeAdd, liveProportionalAmounts, nativeAssetAddress])

  const addSimulationQuery = useAddLiquiditySimulationQuery({
    handler,
    humanAmountsIn,
    enabled: !!quote && !isAddConfirmedInBatch,
    referenceAmountAddress: humanAmountsIn[0]?.tokenAddress,
  })

  // Approvals (disabled unless canExecute && mode === 'execute')
  const swapApprovalAmounts: RawAmount[] = useMemo(() => {
    if (!isExecutable || !quote || !tokenInAddress || quote.swapAmountInRaw === 0n) return []
    return [{ address: tokenInAddress, rawAmount: quote.swapAmountInRaw, symbol: tokenInSymbol }]
  }, [isExecutable, quote, tokenInAddress, tokenInSymbol])

  const depositApprovalAmounts: RawAmount[] = useMemo(() => {
    if (!isExecutable || !quote) return []

    return quote.legs
      .filter(leg => !(leg.isDirect && quote.usesNativeDirectDeposit))
      .map(leg => {
        const received = receivedAmountsByToken?.[leg.tokenAddress.toLowerCase() as Address] ?? 0n

        const requiredRaw = leg.isDirect
          ? leg.amountInRaw
          : maxBigInt(leg.expectedAmountOutRaw, received)

        return {
          address: leg.tokenAddress,
          rawAmount: requiredRaw,
          symbol: leg.symbol,
        }
      })
  }, [isExecutable, quote, receivedAmountsByToken])

  const addPermit2ApprovalAmounts: RawAmount[] = useMemo(() => {
    if (!isExecutable || !quote) return []

    return quote.legs.map(leg => {
      const received = receivedAmountsByToken?.[leg.tokenAddress.toLowerCase() as Address] ?? 0n

      const requiredRaw = leg.isDirect
        ? leg.amountInRaw
        : maxBigInt(leg.expectedAmountOutRaw, received)

      return {
        address:
          leg.isDirect && quote.usesNativeDirectDeposit ? nativeAssetAddress : leg.tokenAddress,
        rawAmount: requiredRaw,
        symbol: leg.symbol,
      }
    })
  }, [isExecutable, quote, receivedAmountsByToken, nativeAssetAddress])

  const addRouter =
    addSimulationQuery.data?.to ||
    (isBoosted(pool)
      ? networkConfig.contracts.balancer.compositeLiquidityRouterBoosted
      : networkConfig.contracts.balancer.router)

  // Exact approval (approveMaxBigInt: false) for third-party KyberSwap aggregator router
  const swapApprovals = useTokenApprovalSteps({
    spenderAddress: quote?.swapRouter || permit2Address(chain),
    chain,
    approvalAmounts: swapApprovalAmounts,
    actionType: 'Swapping',
    isPermit2: false,
    approveMaxBigInt: false,
    wethIsEth: quote?.isNativeIn,
    enabled: isExecutable && !!quote?.swapRouter && swapApprovalAmounts.length > 0,
  })

  const depositApprovals = useTokenApprovalSteps({
    spenderAddress: permit2Address(chain),
    chain,
    approvalAmounts: depositApprovalAmounts,
    actionType: 'AddLiquidity',
    isPermit2: true,
    enabled: isExecutable && depositApprovalAmounts.length > 0,
  })

  const addPermit2Approvals = usePermit2ApprovalSteps({
    chain,
    approvalAmounts: addPermit2ApprovalAmounts,
    actionType: 'AddLiquidity',
    enabled: isExecutable && addPermit2ApprovalAmounts.length > 0,
    router: addRouter,
  })

  const addLiquidityStep = useAddLiquidityStep({
    handler,
    humanAmountsIn,
    simulationQuery: addSimulationQuery,
    slippage,
  })

  const isStepDone = (step: TransactionStep) =>
    completedInBatchIds.has(step.id) || step.isComplete()

  function buildBatchStep(
    members: TransactionStep[],
    index: number,
    total: number
  ): TransactionStep {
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
      init: name,
      title: isConfirmed ? name : last.labels.title || last.labels.init,
      confirming: 'Confirming batch...',
      confirmed: hasAdd ? 'Liquidity added!' : 'Batch confirmed!',
      tooltip: `Sends ${members.length} calls as one transaction`,
      description: `Sends ${members.length} calls as one transaction`,
    }

    return {
      id,
      stepType: last.stepType,
      labels,
      details: { gasless: false, type: 'Gas transaction' },
      transaction,
      isComplete: () => isTransactionSuccess(transaction) || members.every(isStepDone),
      onActivated: () => members.forEach(member => member.onActivated?.()),
      onDeactivated: () => members.forEach(member => member.onDeactivated?.()),
      // Multi-call batch steps must never fall back to executing only the last call unbatched
      renderAction: () => <DisabledTransactionButton />,
      renderBatchAction: (currentStep: TransactionStep) => (
        <TransactionBatchButton
          chainId={chainId}
          currentStep={currentStep}
          key={id}
          labels={labels}
          onSubmitError={error => {
            if (!isBundleTooLargeError(error)) return
            const failedSize = buildTxBatch(currentStep).length
            const nextLimit = getReducedMaxBatchCalls(failedSize)
            setMaxBatchCalls(nextLimit)

            toast({
              title: 'Splitting zap into smaller batches',
              description: `Your wallet limited this bundle (${failedSize} calls). Retrying in batches of up to ${nextLimit} calls.`,
              status: 'info',
              duration: 6000,
              isClosable: true,
            })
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
  }

  // Strict atomic-only guard: never produce executable steps unless canExecute && mode === 'execute'
  const { steps, orderedSteps, chunks } = (() => {
    if (!isExecutable || !quote) return { steps: [], orderedSteps: [], chunks: [] }

    // Globally unique prefixes prevent step ID collisions when tokenIn is a direct ERC-20 pool token
    const orderedSteps: TransactionStep[] = [
      ...swapApprovals.steps.map(step => ({ ...step, id: `kyber-approve-${step.id}` })),
      ...kyberSwapSteps,
      ...depositApprovals.steps.map(step => ({ ...step, id: `zap-deposit-approve-${step.id}` })),
      ...addPermit2Approvals.steps.map(step => ({ ...step, id: `zap-permit2-${step.id}` })),
      addLiquidityStep,
    ]

    const stepsById = new Map(orderedSteps.map(step => [step.id, step]))
    const sentIds = new Set(sentChunks.flat())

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

  // Persist confirmed chunks so completed batches keep their position in the tracker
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

  // Run member onSuccess callbacks once per confirmed batch, catching errors safely
  const handledBatchIdsRef = useRef(new Set<string>())
  const confirmedBatchKey = confirmedBatches.map(batch => batch.id).join(',')

  useEffect(() => {
    confirmedBatches.forEach(batch => {
      if (handledBatchIdsRef.current.has(batch.id)) return
      handledBatchIdsRef.current.add(batch.id)

      void Promise.allSettled(
        batch.memberIds.map(id =>
          Promise.resolve(orderedSteps.find(step => step.id === id)?.onSuccess?.())
        )
      ).then(() => refetchBalances())
    })
  }, [confirmedBatchKey])

  const isLoadingSteps =
    isExecutable &&
    (swapApprovals.isLoading || depositApprovals.isLoading || addPermit2Approvals.isLoading)

  const transactionSteps = useTransactionSteps(steps, isLoadingSteps)

  const isAnyStepActive = steps.some(step => isStepTransactionActive(step.transaction))

  const hasConfirmedChunk =
    sentChunks.length > 0 || steps.some(step => isTransactionSuccess(step.transaction))

  // Freeze quote whenever a batch is in-flight (EIP-5792 pending, Safe multisig signing, wallet prompt)
  // OR once any chunk has confirmed on-chain.
  const isQuoteLocked = isBatchSubmitting || isAnyStepActive || hasConfirmedChunk
  const isPermanentlyLocked = hasConfirmedChunk

  const isZapComplete =
    isExecutable && steps.length > 0 && transactionSteps.lastTransactionConfirmed

  const addLiquidityTxHash = isZapComplete
    ? transactionSteps.lastTransaction?.result?.data?.transactionHash
    : undefined

  // Deduplicate swap tx hashes that are identical to the final atomic zap tx hash
  const distinctSwapTxHashes = swapReceipts
    .map(receipt => receipt.transactionHash)
    .filter(hash => !addLiquidityTxHash || hash.toLowerCase() !== addLiquidityTxHash.toLowerCase())

  return {
    addSimulationQuery,
    addAmountsRaw,
    humanAmountsIn,
    transactionSteps,
    isLoadingSteps,
    isSwapConfirmed,
    isSwapConfirmedBeforeAdd,
    isQuoteLocked,
    isPermanentlyLocked,
    isZapComplete,
    batchCount: steps.length,
    isBatchSizeLimited: maxBatchCalls !== undefined,
    swapTxHashes: distinctSwapTxHashes,
    addLiquidityTxHash,
  }
}

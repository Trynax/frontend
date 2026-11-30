'use client'

import { Button } from '@chakra-ui/react'
import { SupportedChainId } from '@repo/lib/config/config.types'
import { ManagedTransactionButton } from '@repo/lib/modules/transactions/transaction-steps/TransactionButton'
import {
  ManagedResult,
  TransactionLabels,
  TransactionStep,
} from '@repo/lib/modules/transactions/transaction-steps/lib'
import { isTransactionSuccess } from '@repo/lib/modules/transactions/transaction-steps/transaction.helper'
import { useUserAccount } from '@repo/lib/modules/web3/UserAccountProvider'
import { ManagedTransactionInput } from '@repo/lib/modules/web3/contracts/useManagedTransaction'
import { isSameAddress } from '@repo/lib/shared/utils/addresses'
import { createElement, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Address } from 'viem'
import { isBalV2SupportedChain } from '../balv2.constants'
import { isBalV3SupportedChain } from '../balv3.constants'
import { getSourcePoolGaugeAddresses, SourceMigrationPoolInfo } from '../getPoolMigrations'
import { GaugeStakedBalance } from '../useBalV3MigratablePositions'

export const UNSTAKE_BALV3_GAUGE_STEP_ID = 'unstake-balv3-gauge'

export type UseUnstakeBalV3GaugeStepParams = {
  oldPool: SourceMigrationPoolInfo
  currentStakedBalance: bigint
  currentGaugeBalances?: GaugeStakedBalance[]
  refetchBalances: () => Promise<unknown> | void
  enabled?: boolean
}

export type UseUnstakeBalV3GaugeStepResult = {
  step: TransactionStep
  steps: TransactionStep[]
  hadStakedBalance: boolean
  stakedBptBalance: bigint
  isComplete: boolean
}

type LatchedGaugeState = {
  poolKey: string
  gauges: GaugeStakedBalance[]
}

function resolveCurrentGaugeBalances(
  oldPool: SourceMigrationPoolInfo,
  currentStakedBalance: bigint,
  currentGaugeBalances?: GaugeStakedBalance[]
): GaugeStakedBalance[] {
  if (currentGaugeBalances && currentGaugeBalances.length > 0) {
    return currentGaugeBalances.filter(entry => entry.balance > 0n)
  }

  const configuredGauges = getSourcePoolGaugeAddresses(oldPool)

  if (configuredGauges.length > 0 && currentStakedBalance > 0n) {
    return [{ gaugeAddress: configuredGauges[0]!, balance: currentStakedBalance }]
  }

  return []
}

/**
 * Conditional Step 0: unstakes the user's staked BPT from source Balancer V2 or V3 LiquidityGauge(s)
 * via `withdraw(uint256)`. Latches initially non-zero gauges so step indices remain stable after
 * gauge balances drop to `0n`.
 */
export function useUnstakeBalV3GaugeStep({
  oldPool,
  currentStakedBalance,
  currentGaugeBalances,
  refetchBalances,
  enabled = true,
}: UseUnstakeBalV3GaugeStepParams): UseUnstakeBalV3GaugeStepResult {
  const { userAddress } = useUserAccount()

  const configuredGauges = useMemo(() => getSourcePoolGaugeAddresses(oldPool), [oldPool])

  const poolKey = `${oldPool.protocol}:${oldPool.chainId}:${oldPool.id}:${configuredGauges.join(',')}:${userAddress ?? ''}`

  const [scopedTransactionsByGauge, setScopedTransactionsByGauge] = useState<{
    poolKey: string
    transactions: Record<string, ManagedResult | undefined>
  }>({
    poolKey,
    transactions: {},
  })

  const transactionsByGauge = useMemo(
    () =>
      scopedTransactionsByGauge.poolKey === poolKey ? scopedTransactionsByGauge.transactions : {},
    [scopedTransactionsByGauge, poolKey]
  )

  const resolvedCurrentGauges = useMemo(
    () => resolveCurrentGaugeBalances(oldPool, currentStakedBalance, currentGaugeBalances),
    [oldPool, currentStakedBalance, currentGaugeBalances]
  )

  const [latchedState, setLatchedState] = useState<LatchedGaugeState>(() => ({
    poolKey,
    gauges: resolvedCurrentGauges,
  }))

  const handledTxKeysRef = useRef<Set<string>>(new Set())

  useEffect(() => {
    handledTxKeysRef.current.clear()

    setScopedTransactionsByGauge(prev =>
      prev.poolKey === poolKey ? prev : { poolKey, transactions: {} }
    )
  }, [poolKey])

  useEffect(() => {
    setLatchedState(prev => {
      if (prev.poolKey !== poolKey) {
        return {
          poolKey,
          gauges: resolvedCurrentGauges,
        }
      }

      if (resolvedCurrentGauges.length === 0) return prev

      let changed = false
      const nextGauges = [...prev.gauges]

      for (const live of resolvedCurrentGauges) {
        const key = live.gaugeAddress.toLowerCase()
        const txSucceeded = isTransactionSuccess(transactionsByGauge[key])
        if (txSucceeded) continue

        const existingIndex = nextGauges.findIndex(item =>
          isSameAddress(item.gaugeAddress, live.gaugeAddress)
        )

        if (existingIndex === -1) {
          nextGauges.push(live)
          changed = true
        } else if (nextGauges[existingIndex]!.balance !== live.balance) {
          nextGauges[existingIndex] = live
          changed = true
        }
      }

      return changed ? { poolKey, gauges: nextGauges } : prev
    })
  }, [poolKey, resolvedCurrentGauges, transactionsByGauge])

  useEffect(() => {
    if (latchedState.poolKey !== poolKey) return

    let shouldRefetch = false

    for (const [gaugeKey, tx] of Object.entries(transactionsByGauge)) {
      if (!isTransactionSuccess(tx)) continue

      const txHashKey = `${poolKey}:${gaugeKey}:${tx?.result.data?.transactionHash ?? tx?.execution.data ?? 'confirmed'}`
      if (handledTxKeysRef.current.has(txHashKey)) continue

      handledTxKeysRef.current.add(txHashKey)
      shouldRefetch = true
    }

    if (shouldRefetch) {
      void refetchBalances()
    }
  }, [latchedState.poolKey, poolKey, transactionsByGauge, refetchBalances])

  const effectiveGauges =
    latchedState.poolKey === poolKey ? latchedState.gauges : resolvedCurrentGauges

  const isSupportedChain =
    oldPool.protocol === 2
      ? isBalV2SupportedChain(oldPool.chainId)
      : isBalV3SupportedChain(oldPool.chainId)

  const triggerGaugeRefetchOnce = useCallback(
    (gaugeKey: string, txKeySuffix?: string) => {
      const txHashKey = `${poolKey}:${gaugeKey}:${txKeySuffix ?? 'confirmed'}`
      if (handledTxKeysRef.current.has(txHashKey)) return

      handledTxKeysRef.current.add(txHashKey)
      return refetchBalances()
    },
    [poolKey, refetchBalances]
  )

  const buildStepForGauge = useCallback(
    (gaugeAddress: Address, latchedBalance: bigint, index: number): TransactionStep => {
      const gaugeKey = gaugeAddress.toLowerCase()
      const transaction = transactionsByGauge[gaugeKey]
      const isTxSuccess = isTransactionSuccess(transaction)
      const txHash = transaction?.result.data?.transactionHash ?? transaction?.execution.data

      const liveBalance =
        resolvedCurrentGauges.find(item => isSameAddress(item.gaugeAddress, gaugeAddress))
          ?.balance ?? 0n

      const stepId =
        index === 0 ? UNSTAKE_BALV3_GAUGE_STEP_ID : `${UNSTAKE_BALV3_GAUGE_STEP_ID}-${index}`

      const labels: TransactionLabels = {
        init: `Unstake ${oldPool.symbol}`,
        title: `Unstake ${oldPool.symbol}`,
        description: `Unstake ${oldPool.name || oldPool.symbol} LP tokens from gauge.`,
        confirming: 'Confirming unstake...',
        confirmed: 'Unstaked from gauge!',
        tooltip: `Unstake ${oldPool.symbol} LP tokens from the Balancer V${oldPool.protocol} gauge before migrating.`,
        poolId: oldPool.id,
      }

      const isTxEnabled = Boolean(
        enabled &&
        isSupportedChain &&
        userAddress &&
        latchedBalance > 0n &&
        liveBalance > 0n &&
        !isTxSuccess
      )

      const txInput: ManagedTransactionInput = {
        contractAddress: gaugeAddress,
        contractId: 'balancer.LiquidityGauge',
        functionName: 'withdraw',
        labels,
        chainId: oldPool.chainId as SupportedChainId,
        args: [latchedBalance],
        enabled: isTxEnabled,
        onTransactionChange: nextTx =>
          setScopedTransactionsByGauge(prev => ({
            poolKey,
            transactions:
              prev.poolKey === poolKey
                ? { ...prev.transactions, [gaugeKey]: nextTx }
                : { [gaugeKey]: nextTx },
          })),
      }

      return {
        id: stepId,
        stepType: 'unstake',
        labels,
        details: {
          gasless: false,
          type: 'Gas transaction',
        },
        transaction,
        isComplete: () => liveBalance === 0n || isTxSuccess,
        onSuccess: () => triggerGaugeRefetchOnce(gaugeKey, txHash),
        renderAction: () => {
          if (!enabled && !isTxSuccess) {
            return createElement(
              Button,
              {
                isDisabled: true,
                size: 'lg',
                variant: 'primary',
                w: 'full',
                width: 'full',
              },
              labels.init
            )
          }

          return createElement(ManagedTransactionButton, {
            key: `${stepId}:${poolKey}`,
            id: stepId,
            ...txInput,
          })
        },
      }
    },
    [
      transactionsByGauge,
      resolvedCurrentGauges,
      oldPool.symbol,
      oldPool.name,
      oldPool.protocol,
      oldPool.id,
      oldPool.chainId,
      enabled,
      isSupportedChain,
      userAddress,
      poolKey,
      triggerGaugeRefetchOnce,
    ]
  )

  const steps = useMemo<TransactionStep[]>(
    () =>
      effectiveGauges.map((entry, index) =>
        buildStepForGauge(entry.gaugeAddress, entry.balance, index)
      ),
    [effectiveGauges, buildStepForGauge]
  )

  // Preserve single `step` return for callers expecting one step (falls back to first configured gauge)
  const fallbackStep = useMemo<TransactionStep>(
    () =>
      steps[0] ??
      buildStepForGauge(
        configuredGauges[0] ?? ('0x0000000000000000000000000000000000000000' as Address),
        0n,
        0
      ),
    [steps, buildStepForGauge, configuredGauges]
  )

  const stakedBptBalance = useMemo(
    () => effectiveGauges.reduce((sum, item) => sum + item.balance, 0n),
    [effectiveGauges]
  )

  const hadStakedBalance = effectiveGauges.length > 0 && stakedBptBalance > 0n
  const isComplete = !hadStakedBalance || steps.every(step => step.isComplete())

  return {
    step: fallbackStep,
    steps,
    hadStakedBalance,
    stakedBptBalance,
    isComplete,
  }
}

'use client'

import { Button } from '@chakra-ui/react'
import { SupportedChainId } from '@repo/lib/config/config.types'
import { ManagedSendTransactionButton } from '@repo/lib/modules/transactions/transaction-steps/TransactionButton'
import { DisabledTransactionButton } from '@repo/lib/modules/transactions/transaction-steps/TransactionStepButton'
import {
  ManagedResult,
  TransactionLabels,
  TransactionStep,
} from '@repo/lib/modules/transactions/transaction-steps/lib'
import { isTransactionSuccess } from '@repo/lib/modules/transactions/transaction-steps/transaction.helper'
import { useUserAccount } from '@repo/lib/modules/web3/UserAccountProvider'
import { balancerV2VaultAbi } from '@repo/lib/modules/web3/contracts/abi/generated'
import { TransactionConfig } from '@repo/lib/modules/web3/contracts/contract.types'
import { createElement, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Address, encodeFunctionData, Hex } from 'viem'
import { BALANCER_V2_CONTRACTS, isBalV2SupportedChain } from '../balv2.constants'
import { SourceBalV2PoolInfo } from '../getPoolMigrations'
import { BalV3ReceivedToken, parseBalV3RemoveReceipt } from './useBalV3RemoveStep'
import { BalV3OutputToken } from './useSimulateBalV3ExitQuery'

export const REMOVE_BALV2_LIQUIDITY_STEP_ID = 'remove-balv2-liquidity'

export type BuildBalV2RemoveCallDataParams = {
  poolId: Hex
  userAddress: Address
  vaultAssets: readonly Address[]
  vaultMinAmountsOut: readonly bigint[]
  userData: Hex
}

export type UseBalV2RemoveStepParams = {
  oldPool: SourceBalV2PoolInfo | undefined
  vaultAssets: readonly Address[]
  vaultMinAmountsOut: readonly bigint[]
  userData: Hex | undefined
  outputTokens: BalV3OutputToken[]
  exactBptAmountIn: bigint
  isReadyToExit?: boolean
  refetchBalances?: () => Promise<unknown> | void
  enabled?: boolean
}

export type UseBalV2RemoveStepResult = {
  step: TransactionStep
  receivedTokens: BalV3ReceivedToken[]
  isComplete: boolean
  txHash: Hex | undefined
}

/**
 * Encodes `VaultV2.exitPool(poolId, userAddress, userAddress, request)` for a Balancer V2
 * proportional or recovery exit. No BPT approval/permit is needed when `sender === msg.sender`.
 */
export function buildBalV2RemoveCallData({
  poolId,
  userAddress,
  vaultAssets,
  vaultMinAmountsOut,
  userData,
}: BuildBalV2RemoveCallDataParams): Hex {
  return encodeFunctionData({
    abi: balancerV2VaultAbi,
    functionName: 'exitPool',
    args: [
      poolId,
      userAddress,
      userAddress,
      {
        assets: [...vaultAssets],
        minAmountsOut: [...vaultMinAmountsOut],
        userData,
        toInternalBalance: false,
      },
    ],
  })
}

/**
 * Executes the Balancer V2 `Vault.exitPool` call via `ManagedSendTransactionButton` and parses
 * ERC-20 `Transfer` logs sent to `userAddress` to hand exact received amounts into Frontier V3.
 */
export function useBalV2RemoveStep({
  oldPool,
  vaultAssets,
  vaultMinAmountsOut,
  userData,
  outputTokens,
  exactBptAmountIn,
  isReadyToExit = true,
  refetchBalances,
  enabled = true,
}: UseBalV2RemoveStepParams): UseBalV2RemoveStepResult {
  const { userAddress } = useUserAccount()
  const [isStepActivated, setIsStepActivated] = useState(false)

  const scopeKey = `${oldPool?.chainId ?? 0}:${oldPool?.id ?? ''}:${userAddress ?? ''}`

  const [scopedTransaction, setScopedTransaction] = useState<{
    scopeKey: string
    tx: ManagedResult | undefined
  }>({
    scopeKey,
    tx: undefined,
  })

  const transaction = scopedTransaction.scopeKey === scopeKey ? scopedTransaction.tx : undefined

  const handleTransactionChange = useCallback(
    (nextTx: ManagedResult) => {
      setScopedTransaction({ scopeKey, tx: nextTx })
    },
    [scopeKey]
  )

  const [latchedResult, setLatchedResult] = useState<{
    scopeKey: string
    isComplete: boolean
    receivedTokens: BalV3ReceivedToken[]
  }>({
    scopeKey,
    isComplete: false,
    receivedTokens: [],
  })

  const handledTxRef = useRef<string | undefined>(undefined)

  useEffect(() => {
    setScopedTransaction(prev => (prev.scopeKey === scopeKey ? prev : { scopeKey, tx: undefined }))

    setLatchedResult(prev => {
      if (prev.scopeKey === scopeKey) return prev
      handledTxRef.current = undefined
      return {
        scopeKey,
        isComplete: false,
        receivedTokens: [],
      }
    })
  }, [scopeKey])

  const isTxSuccess = isTransactionSuccess(transaction)
  const txHash = transaction?.result.data?.transactionHash ?? transaction?.execution.data

  const triggerRefetchOnce = useCallback(
    (keySuffix?: string) => {
      const txKey = `${scopeKey}:${keySuffix ?? 'confirmed'}`
      if (handledTxRef.current === txKey) return

      handledTxRef.current = txKey
      return refetchBalances?.()
    },
    [scopeKey, refetchBalances]
  )

  useEffect(() => {
    if (!isTxSuccess) return
    const logs = transaction?.result.data?.logs ?? []
    const parsed = parseBalV3RemoveReceipt(logs, userAddress, outputTokens)

    setLatchedResult(prev => {
      if (
        prev.scopeKey === scopeKey &&
        prev.isComplete &&
        prev.receivedTokens.length >= parsed.length
      ) {
        return prev
      }

      return {
        scopeKey,
        isComplete: true,
        receivedTokens: parsed,
      }
    })

    void triggerRefetchOnce(txHash)
  }, [
    isTxSuccess,
    outputTokens,
    scopeKey,
    transaction?.result.data?.logs,
    triggerRefetchOnce,
    txHash,
    userAddress,
  ])

  const effectiveScopeMatch = latchedResult.scopeKey === scopeKey
  const isComplete = (effectiveScopeMatch && latchedResult.isComplete) || isTxSuccess
  const receivedTokens = effectiveScopeMatch ? latchedResult.receivedTokens : []

  const txConfig = useMemo<TransactionConfig | undefined>(() => {
    if (
      !oldPool ||
      !userAddress ||
      !userData ||
      !isBalV2SupportedChain(oldPool.chainId) ||
      exactBptAmountIn <= 0n ||
      vaultAssets.length === 0 ||
      vaultMinAmountsOut.length !== vaultAssets.length
    ) {
      return undefined
    }

    const data = buildBalV2RemoveCallData({
      poolId: oldPool.poolId,
      userAddress,
      vaultAssets,
      vaultMinAmountsOut,
      userData,
    })

    return {
      account: userAddress,
      chainId: oldPool.chainId as SupportedChainId,
      to: BALANCER_V2_CONTRACTS[oldPool.chainId].vault,
      data,
    }
  }, [oldPool, userAddress, userData, exactBptAmountIn, vaultAssets, vaultMinAmountsOut])

  const labels = useMemo<TransactionLabels>(
    () => ({
      init: 'Remove liquidity',
      title: `Remove from ${oldPool?.symbol ?? 'pool'}`,
      description: `Remove liquidity from ${oldPool?.name || oldPool?.symbol || 'Balancer V2 pool'}.`,
      confirming: 'Confirming remove...',
      confirmed: 'Liquidity removed!',
      tooltip: `Remove liquidity from ${oldPool?.name || oldPool?.symbol || 'Balancer V2 pool'}.`,
      poolId: oldPool?.id,
    }),
    [oldPool?.id, oldPool?.name, oldPool?.symbol]
  )

  const isSendEnabled = Boolean(
    enabled && isStepActivated && isReadyToExit && !isComplete && txConfig
  )

  const handleSuccess = useCallback(() => triggerRefetchOnce(txHash), [triggerRefetchOnce, txHash])

  const step = useMemo<TransactionStep>(
    () => ({
      id: REMOVE_BALV2_LIQUIDITY_STEP_ID,
      stepType: 'removeLiquidity',
      labels,
      details: {
        gasless: false,
        type: 'Gas transaction',
      },
      transaction,
      isComplete: () => isComplete,
      onActivated: () => setIsStepActivated(true),
      onDeactivated: () => setIsStepActivated(false),
      onSuccess: handleSuccess,
      renderAction: () => {
        if (!enabled && !isComplete) {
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

        if (!txConfig) {
          return createElement(DisabledTransactionButton)
        }

        return createElement(ManagedSendTransactionButton, {
          key: `${REMOVE_BALV2_LIQUIDITY_STEP_ID}:${scopeKey}`,
          id: REMOVE_BALV2_LIQUIDITY_STEP_ID,
          labels,
          txConfig,
          enabled: isSendEnabled,
          onTransactionChange: handleTransactionChange,
        })
      },
    }),
    [
      labels,
      transaction,
      isComplete,
      handleSuccess,
      txConfig,
      isSendEnabled,
      enabled,
      scopeKey,
      handleTransactionChange,
    ]
  )

  return {
    step,
    receivedTokens,
    isComplete,
    txHash,
  }
}

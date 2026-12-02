'use client'

import {
  ManagedResult,
  TransactionLabels,
} from '@repo/lib/modules/transactions/transaction-steps/lib'
import { useEffect } from 'react'
import { zeroAddress } from 'viem'
import { useEstimateGas, useSendTransaction, useWaitForTransactionReceipt } from 'wagmi'
import { TransactionConfig, TransactionExecution, TransactionSimulation } from './contract.types'
import { useOnTransactionConfirmation } from './useOnTransactionConfirmation'
import { useOnTransactionSubmission } from './useOnTransactionSubmission'
import { getGqlChain } from '@repo/lib/config/app.config'
import { useChainSwitch } from '../useChainSwitch'
import { useNetworkConfig } from '@repo/lib/config/useNetworkConfig'
import { useRecentTransactions } from '../../transactions/RecentTransactionsProvider'
import { useTxHash } from '../safe.hooks'
import { getWaitForReceiptTimeout } from './wagmi-helpers'
import { onlyExplicitRefetch } from '@repo/lib/shared/utils/queries'
import { bn } from '@repo/lib/shared/utils/numbers'
import { useUserAccount } from '../UserAccountProvider'

export type ManagedSendTransactionInput = {
  labels: TransactionLabels
  txConfig: TransactionConfig
  enabled?: boolean
  onTransactionChange: (transaction: ManagedResult) => void
}

export function useManagedSendTransaction({
  labels,
  txConfig,
  enabled = true,
}: ManagedSendTransactionInput) {
  const chainId = txConfig.chainId
  const { shouldChangeNetwork } = useChainSwitch(chainId)
  const { minConfirmations } = useNetworkConfig()
  const { updateTrackedTransaction } = useRecentTransactions()
  const { connector } = useUserAccount()
  const hasValidTarget = Boolean(txConfig?.to) && txConfig.to !== zeroAddress

  const estimateGasQueryOriginal = useEstimateGas({
    ...txConfig,
    query: {
      enabled: enabled && hasValidTarget && !shouldChangeNetwork,
      // In chains like polygon, we don't want background refetches while waiting for min block confirmations
      ...onlyExplicitRefetch,
    },
  })

  // make a copy here so we can adjust the data below
  let estimateGasQuery = estimateGasQueryOriginal

  // MetaMask on Monad rejects the app-estimated gas limit, so let the wallet estimate it
  const isMetaMaskOnMonad = chainId === 143 && connector?.id === 'metaMask'

  // increase gas limit here to make sure v3 boosted pool transactions have enough gas
  if (estimateGasQueryOriginal.data && !isMetaMaskOnMonad) {
    const originalGas = estimateGasQueryOriginal.data
    const adjustedGas = BigInt(bn(originalGas).times(1.1).toFixed(0))

    estimateGasQuery = {
      ...estimateGasQueryOriginal,
      data: adjustedGas,
    }
  }

  const writeMutation = useSendTransaction()

  const { txHash, isSafeTxLoading } = useTxHash({
    chainId,
    wagmiTxHash: writeMutation.data,
  })

  const transactionStatusQuery = useWaitForTransactionReceipt({
    chainId,
    hash: txHash,
    confirmations: minConfirmations,
    timeout: getWaitForReceiptTimeout(chainId),
    query: {
      ...onlyExplicitRefetch,
    },
  })

  const bundle = {
    chainId,
    simulation: estimateGasQuery as TransactionSimulation,
    execution: writeMutation as TransactionExecution,
    result: transactionStatusQuery,
    isSafeTxLoading,
  }

  useEffect(() => {
    if (transactionStatusQuery.error) {
      if (txHash) {
        updateTrackedTransaction(txHash, {
          status: 'timeout',
          label: 'Transaction timeout',
          duration: null,
        })
      }
    }
  }, [transactionStatusQuery.error])

  // on successful submission to chain, add tx to cache
  useOnTransactionSubmission({
    labels,
    hash: txHash,
    chain: getGqlChain(chainId),
  })

  // on confirmation, update tx in tx cache
  useOnTransactionConfirmation({
    labels,
    status: bundle.result.data?.status,
    hash: bundle.result.data?.transactionHash,
  })

  const managedSendAsync = txConfig
    ? async () => {
        if (!enabled || !hasValidTarget) return
        if (!estimateGasQuery.data) return

        const refreshedEstimate = await estimateGasQueryOriginal.refetch()

        if (refreshedEstimate.isError || !refreshedEstimate.data) {
          throw refreshedEstimate.error ?? new Error('Failed to estimate gas for transaction')
        }

        const gas = isMetaMaskOnMonad
          ? refreshedEstimate.data
          : BigInt(bn(refreshedEstimate.data).times(1.1).toFixed(0))

        return writeMutation.sendTransactionAsync({
          chainId,
          to: txConfig.to,
          data: txConfig.data,
          value: txConfig.value,
          gas,
        })
      }
    : undefined

  return {
    ...bundle,
    executeAsync: managedSendAsync,
  } satisfies ManagedResult
}

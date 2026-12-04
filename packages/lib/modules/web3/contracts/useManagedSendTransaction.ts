'use client'

import {
  ManagedResult,
  TransactionLabels,
} from '@repo/lib/modules/transactions/transaction-steps/lib'
import { useEffect, useRef, useState } from 'react'
import { zeroAddress } from 'viem'
import {
  useEstimateGas,
  usePublicClient,
  useSendTransaction,
  useWaitForTransactionReceipt,
} from 'wagmi'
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
import { isSameAddress } from '@repo/lib/shared/utils/addresses'
import { ensureError } from '@repo/lib/shared/utils/errors'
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
  const { connector, userAddress } = useUserAccount()
  const publicClient = usePublicClient({ chainId })
  const hasValidTarget = Boolean(txConfig?.to) && txConfig.to !== zeroAddress
  const [preSendError, setPreSendError] = useState<Error | null>(null)

  const isMountedRef = useRef(true)

  useEffect(() => {
    isMountedRef.current = true

    return () => {
      isMountedRef.current = false
    }
  }, [])

  const latestContextRef = useRef({
    enabled,
    shouldChangeNetwork,
    userAddress,
    chainId,
    account: txConfig.account,
    to: txConfig.to,
    data: txConfig.data,
    value: txConfig.value,
  })

  latestContextRef.current = {
    enabled,
    shouldChangeNetwork,
    userAddress,
    chainId,
    account: txConfig.account,
    to: txConfig.to,
    data: txConfig.data,
    value: txConfig.value,
  }

  useEffect(() => {
    setPreSendError(null)
  }, [txConfig.account, txConfig.chainId, txConfig.to, txConfig.data, txConfig.value])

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

  const { txHash, isSafeTxLoading, safeTxError, isPendingExternalConfirmation } = useTxHash({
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

  const execution = (
    preSendError
      ? {
          ...writeMutation,
          status: 'error',
          isError: true,
          isPending: false,
          error: preSendError,
          data: undefined,
          reset: () => {
            setPreSendError(null)
            writeMutation.reset()
          },
        }
      : {
          ...writeMutation,
          reset: () => {
            setPreSendError(null)
            writeMutation.reset()
          },
        }
  ) as TransactionExecution

  const bundle = {
    chainId,
    simulation: estimateGasQuery as TransactionSimulation,
    execution,
    result: transactionStatusQuery,
    isSafeTxLoading,
    safeTxError,
    isPendingExternalConfirmation,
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
        if (!enabled || !hasValidTarget || shouldChangeNetwork) return
        if (!estimateGasQuery.data) return
        if (userAddress && !isSameAddress(userAddress, txConfig.account)) return

        const snapshot = {
          userAddress,
          chainId,
          account: txConfig.account,
          to: txConfig.to,
          data: txConfig.data,
          value: txConfig.value,
        }

        const isContextStale = () => {
          if (!isMountedRef.current) return true
          const current = latestContextRef.current

          if (!current.enabled) return true
          if (current.shouldChangeNetwork) return true
          if (current.chainId !== snapshot.chainId) return true
          if (!isSameAddress(current.account, snapshot.account)) return true

          if (current.userAddress && !isSameAddress(current.userAddress, snapshot.account)) {
            return true
          }

          if (snapshot.userAddress && !current.userAddress) return true
          if (current.to !== snapshot.to) return true
          if (current.data !== snapshot.data) return true
          if (current.value !== snapshot.value) return true

          return false
        }

        setPreSendError(null)
        writeMutation.reset()

        let freshRawGas: bigint

        try {
          if (!publicClient) {
            throw new Error('Public client unavailable for gas estimation')
          }

          freshRawGas = await publicClient.estimateGas({
            account: snapshot.account,
            to: snapshot.to,
            data: snapshot.data,
            value: snapshot.value,
          })
        } catch (err: unknown) {
          const error = ensureError(err)

          if (!isContextStale()) {
            setPreSendError(error)
          }

          throw error
        }

        if (isContextStale()) return

        const gas = isMetaMaskOnMonad ? freshRawGas : BigInt(bn(freshRawGas).times(1.1).toFixed(0))

        return writeMutation.sendTransactionAsync({
          account: snapshot.account,
          chainId: snapshot.chainId,
          to: snapshot.to,
          data: snapshot.data,
          value: snapshot.value,
          gas,
        })
      }
    : undefined

  return {
    ...bundle,
    executeAsync: managedSendAsync,
  } satisfies ManagedResult
}

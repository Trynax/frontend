'use client'

import { getGqlChain } from '@repo/lib/config/app.config'
import { SupportedChainId } from '@repo/lib/config/config.types'
import { useNetworkConfig } from '@repo/lib/config/useNetworkConfig'
import {
  ManagedResult,
  TransactionLabels,
} from '@repo/lib/modules/transactions/transaction-steps/lib'
import { Abi, Address, ContractFunctionArgs, ContractFunctionName } from 'viem'
import {
  usePublicClient,
  useSimulateContract,
  useWaitForTransactionReceipt,
  useWriteContract,
} from 'wagmi'
import { useUserAccount } from '../UserAccountProvider'
import { useChainSwitch } from '../useChainSwitch'
import { AbiMap } from './AbiMap'
import { TransactionExecution, TransactionSimulation, WriteAbiMutability } from './contract.types'
import { useOnTransactionConfirmation } from './useOnTransactionConfirmation'
import { useOnTransactionSubmission } from './useOnTransactionSubmission'
import { useTxHash } from '../safe.hooks'
import { getWaitForReceiptTimeout } from './wagmi-helpers'
import { onlyExplicitRefetch } from '@repo/lib/shared/utils/queries'
import { useMockedTxHash } from '@repo/lib/modules/web3/contracts/useMockedTxHash'
import { useEffect, useRef } from 'react'

/**
 * Allows to skip transaction confirmation step in the wallet and go directly to success state
 * Mostly used for testing cross-chain sync
 */
const allowSkipTransaction = false

type IAbiMap = typeof AbiMap
type AbiMapKey = keyof typeof AbiMap

export async function estimateBufferedContractGas({
  publicClient,
  chainId,
  connectorId,
  userAddress,
  request,
}: {
  publicClient: ReturnType<typeof usePublicClient>
  chainId: SupportedChainId
  connectorId?: string
  userAddress?: Address
  request: {
    abi: Abi
    address: Address
    functionName: string
    args?: any
    value?: bigint
  }
}): Promise<bigint | undefined> {
  // MetaMask on Monad rejects the app-estimated gas limit, so let the wallet estimate it
  const isMetaMaskOnMonad = chainId === 143 && connectorId === 'metaMask'

  if (!publicClient || !userAddress || isMetaMaskOnMonad) return undefined

  try {
    const estimatedGas = await publicClient.estimateContractGas({
      ...request,
      account: userAddress,
    })

    return (estimatedGas * 120n) / 100n
  } catch {
    // Fall back to wallet gas estimation if RPC estimateContractGas fails
    return undefined
  }
}

export interface ManagedTransactionInput {
  contractAddress: string
  contractId: AbiMapKey
  functionName: ContractFunctionName<IAbiMap[AbiMapKey], WriteAbiMutability>
  labels: TransactionLabels
  chainId: SupportedChainId
  args?: ContractFunctionArgs<IAbiMap[AbiMapKey], WriteAbiMutability> | null
  enabled: boolean
  value?: bigint
  onTransactionChange: (transaction: ManagedResult) => void
}

export function useManagedTransaction({
  contractAddress,
  contractId,
  functionName,
  labels,
  chainId,
  args,
  enabled = true,
  value,
  onTransactionChange,
}: ManagedTransactionInput) {
  const { minConfirmations } = useNetworkConfig()
  const { shouldChangeNetwork } = useChainSwitch(chainId)
  const { userAddress, connector } = useUserAccount()
  const publicClient = usePublicClient({ chainId })

  const txConfig = {
    abi: AbiMap[contractId] as Abi,
    address: contractAddress as Address,
    functionName: functionName as ContractFunctionName<any, WriteAbiMutability>,
    // This any is 'safe'. The type provided to any is the same type for args that is inferred via the functionName
    args: args as any,
  }

  const simulateQuery = useSimulateContract({
    ...txConfig,
    chainId,
    query: {
      enabled: enabled && !shouldChangeNetwork,
      // In chains like polygon, we don't want background refetches while waiting for min block confirmations
      ...onlyExplicitRefetch,
    },
    value,
  })

  const { mockedTxHash, setMockedTxHash } = useMockedTxHash()

  const writeQuery = useWriteContract()

  const { txHash, isSafeTxLoading, safeTxError, isPendingExternalConfirmation } = useTxHash({
    chainId,
    wagmiTxHash: mockedTxHash ?? writeQuery.data,
  })

  const transactionStatusQuery = useWaitForTransactionReceipt({
    chainId,
    hash: txHash,
    confirmations: minConfirmations,
    timeout: getWaitForReceiptTimeout(chainId),
  })

  const prevTransactionStatus = useRef<typeof transactionStatusQuery.status | null>(null)

  const bundle = {
    chainId,
    simulation: simulateQuery as TransactionSimulation,
    execution: writeQuery as TransactionExecution,
    result: transactionStatusQuery,
    isSafeTxLoading,
    safeTxError,
    isPendingExternalConfirmation,
  }

  useEffect(() => {
    if (prevTransactionStatus.current !== transactionStatusQuery.status) {
      onTransactionChange(bundle)
      prevTransactionStatus.current = transactionStatusQuery.status
    }
  }, [transactionStatusQuery.status, bundle, onTransactionChange])

  // on successful submission to chain, add tx to cache
  useOnTransactionSubmission({
    labels,
    hash: txHash,
    chain: getGqlChain(chainId as SupportedChainId),
  })

  // on confirmation, update tx in tx cache
  useOnTransactionConfirmation({
    labels,
    status: bundle.result.data?.status,
    hash: bundle.result.data?.transactionHash,
  })

  const managedWriteAsync = async () => {
    if (!simulateQuery.data) return

    if (allowSkipTransaction) {
      const txHash = setMockedTxHash()
      if (txHash) return
    }

    const gas = await estimateBufferedContractGas({
      publicClient,
      chainId,
      connectorId: connector?.id,
      userAddress,
      request: {
        ...txConfig,
        value,
      },
    })

    return await writeQuery.writeContractAsync({
      ...simulateQuery.data.request,
      ...(gas ? { gas } : {}),
      chainId: chainId,
    })
  }

  return {
    ...bundle,
    executeAsync: managedWriteAsync,
  } satisfies ManagedResult
}

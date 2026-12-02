import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import {
  ManagedResult,
  TransactionLabels,
  TransactionStep,
} from '@repo/lib/modules/transactions/transaction-steps/lib'
import { isTransactionSuccess } from '@repo/lib/modules/transactions/transaction-steps/transaction.helper'
import { ManagedSendTransactionButton } from '@repo/lib/modules/transactions/transaction-steps/TransactionButton'
import { DisabledTransactionButton } from '@repo/lib/modules/transactions/transaction-steps/TransactionStepButton'
import { useInitializePoolBuildCall } from '@repo/lib/modules/pool/actions/initialize/useInitializePoolBuildCall'
import { type Address } from 'viem'
import { PoolType, InitPoolInputV3 } from '@frontier-fi/sdk'
import { useIsPoolInitialized } from '@repo/lib/modules/pool/queries/useIsPoolInitialized'
import { TransactionBatchButton } from '@repo/lib/modules/transactions/transaction-steps/TransactionBatchButton'
import { Permit2SignatureContext } from '@repo/lib/modules/tokens/approvals/permit2/Permit2SignatureProvider'
import { SignatureState } from '@repo/lib/modules/web3/signatures/signature.helpers'

export const initializePoolStepId = 'initialize-pool'

const PERMIT2_INVALID_NONCE_SELECTOR = '0x756688fe'

export function isPermit2InvalidNonceError(error: unknown): boolean {
  let current: unknown = error
  const visited = new Set<unknown>()

  while (current && typeof current === 'object' && !visited.has(current)) {
    visited.add(current)

    const node = current as {
      name?: unknown
      message?: unknown
      shortMessage?: unknown
      details?: unknown
      data?: unknown
      signature?: unknown
      cause?: unknown
    }

    const parts = [
      node.name,
      node.message,
      node.shortMessage,
      node.details,
      node.data,
      node.signature,
    ]
      .filter((value): value is string => typeof value === 'string')
      .join(' ')
      .toLowerCase()

    if (parts.includes(PERMIT2_INVALID_NONCE_SELECTOR) || parts.includes('invalidnonce')) {
      return true
    }

    current = node.cause
  }

  return false
}

const labels: TransactionLabels = {
  init: 'Seed pool liquidity',
  title: 'Seed pool liquidity',
  confirming: 'Confirming seed pool liquidity...',
  confirmed: 'Seed pool liquidity confirmed!',
  tooltip: 'Seed pool liquidity',
}

type Params = {
  initPoolInput: InitPoolInputV3
  poolAddress: Address | undefined
  poolType: PoolType
}

export function useInitializePoolStep({
  initPoolInput,
  poolAddress,
  poolType,
}: Params): TransactionStep {
  const [transaction, setTransaction] = useState<ManagedResult | undefined>()
  const [isStepActivated, setIsStepActivated] = useState(false)

  const { chainId } = initPoolInput

  const permit2Context = useContext(Permit2SignatureContext)
  const permit2Signature = permit2Context?.permit2Signature
  const setPermit2Signature = permit2Context?.setPermit2Signature
  const setSignPermit2State = permit2Context?.setSignPermit2State

  const { isPoolInitialized, refetchIsPoolInitialized } = useIsPoolInitialized({
    chainId,
    poolAddress,
    poolType,
  })

  const buildCallDataQuery = useInitializePoolBuildCall({
    poolAddress,
    poolType,
    enabled: isStepActivated && !isPoolInitialized && !!poolAddress,
    initPoolInput,
  })

  const txError =
    transaction?.simulation.error ?? transaction?.execution.error ?? transaction?.result.error

  const isResultError = Boolean(transaction?.result.isError)
  const lastHandledErrorRef = useRef<unknown>(undefined)

  useEffect(() => {
    if (!txError || lastHandledErrorRef.current === txError) return
    lastHandledErrorRef.current = txError

    let cancelled = false

    const handleTxError = async () => {
      // Re-check on-chain initialization first: if a previous submission succeeded while
      // the wallet stalled or errored, let the modal transition to success instead of retrying.
      const refreshed = await refetchIsPoolInitialized()
      if (cancelled || refreshed.data) return

      // If a Permit2 signature was already consumed (InvalidNonce) or the init tx reverted
      // on-chain, invalidate the stale signature so the user re-signs with fresh nonces.
      if (permit2Signature && (isPermit2InvalidNonceError(txError) || isResultError)) {
        setPermit2Signature?.(undefined)
        setSignPermit2State?.(SignatureState.Ready)
      }
    }

    void handleTxError()

    return () => {
      cancelled = true
    }
  }, [
    txError,
    isResultError,
    permit2Signature,
    refetchIsPoolInitialized,
    setPermit2Signature,
    setSignPermit2State,
  ])

  return useMemo(
    () => ({
      id: initializePoolStepId,
      stepType: 'initializePool',
      labels,
      transaction,
      isComplete: () => !!isPoolInitialized || isTransactionSuccess(transaction),
      onSuccess: () => {
        setPermit2Signature?.(undefined)
        refetchIsPoolInitialized()
      },
      onActivated: () => setIsStepActivated(true),
      onDeactivated: () => setIsStepActivated(false),
      renderAction: () => {
        if (!buildCallDataQuery.data) return <DisabledTransactionButton />
        return (
          <ManagedSendTransactionButton
            id={initializePoolStepId}
            labels={labels}
            onTransactionChange={setTransaction}
            txConfig={buildCallDataQuery.data}
          />
        )
      },
      renderBatchAction: (currentStep: TransactionStep) => {
        return (
          <TransactionBatchButton
            chainId={initPoolInput.chainId}
            currentStep={currentStep}
            labels={labels}
            onTransactionChange={setTransaction}
          />
        )
      },
      isBatchEnd: true,
      batchableTxCall: buildCallDataQuery.data
        ? {
            data: buildCallDataQuery.data.data,
            to: buildCallDataQuery.data.to,
            value: buildCallDataQuery.data.value,
          }
        : undefined,
    }),
    [
      transaction,
      buildCallDataQuery.data,
      initPoolInput.chainId,
      refetchIsPoolInitialized,
      setPermit2Signature,
      isPoolInitialized,
    ]
  )
}

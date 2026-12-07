import { Text } from '@chakra-ui/react'
import { ManagedSendTransactionButton } from '@repo/lib/modules/transactions/transaction-steps/TransactionButton'
import {
  ManagedResult,
  TransactionLabels,
  TransactionStep,
} from '@repo/lib/modules/transactions/transaction-steps/lib'
import { TransactionBatchButton } from '@repo/lib/modules/transactions/transaction-steps/TransactionBatchButton'
import { isTransactionSuccess } from '@repo/lib/modules/transactions/transaction-steps/transaction.helper'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePool } from '../../PoolProvider'
import {
  AddLiquidityBuildQueryParams,
  useAddLiquidityBuildCallDataQuery,
} from './queries/useAddLiquidityBuildCallDataQuery'
import { DisabledTransactionButton } from '@repo/lib/modules/transactions/transaction-steps/TransactionStepButton'
import { ErrorAlert } from '@repo/lib/shared/components/errors/ErrorAlert'
import {
  isAmountInAboveMaxError,
  isProportionalAddQuoteStaleError,
  isTransferFromFailedError,
} from '@repo/lib/shared/utils/error-filters'

const addLiquidityStepId = 'add-liquidity'

export type AddLiquidityStepParams = AddLiquidityBuildQueryParams & {
  wantsProportional?: boolean
  refetchQuote?: () => Promise<void>
}

export function useAddLiquidityStep(params: AddLiquidityStepParams): TransactionStep {
  const { pool, refetch: refetchPoolBalances, chainId } = usePool()
  const [isStepActivated, setIsStepActivated] = useState(false)
  const [transaction, setTransaction] = useState<ManagedResult | undefined>()
  const [isRefreshingQuote, setIsRefreshingQuote] = useState(false)
  const isRefreshingRef = useRef(false)
  const autoRefreshedRef = useRef(false)

  const { simulationQuery, wantsProportional, refetchQuote, slippage } = params

  const buildCallDataQuery = useAddLiquidityBuildCallDataQuery({
    ...params,
    enabled: isStepActivated,
  })

  const labels: TransactionLabels = {
    init: 'Add liquidity',
    title: 'Add liquidity',
    description: `Add liquidity to ${pool.name || 'pool'}.`,
    confirming: 'Confirming add liquidity...',
    confirmed: `Liquidity added!`,
    tooltip: `Add liquidity to ${pool.name || 'pool'}.`,
    poolId: pool.id,
  }

  useEffect(() => {
    // simulationQuery is refetched every 30 seconds by AddLiquidityTimeout or on quote refresh
    if (!simulationQuery.data || !isStepActivated) return

    const previousCallData = buildCallDataQuery.data?.data

    void buildCallDataQuery.refetch().then(rebuilt => {
      if (
        rebuilt.data?.data &&
        rebuilt.data.data === previousCallData &&
        transaction?.simulation.isError
      ) {
        void transaction.simulation.refetch?.()
      }
    })
  }, [simulationQuery.data, simulationQuery.dataUpdatedAt, isStepActivated])

  useEffect(() => {
    if (transaction?.simulation.isSuccess) autoRefreshedRef.current = false
  }, [transaction?.simulation.isSuccess])

  useEffect(() => {
    autoRefreshedRef.current = false
  }, [slippage])

  const handleRefreshQuote = useCallback(async () => {
    if (!refetchQuote || isRefreshingRef.current) return
    isRefreshingRef.current = true
    setIsRefreshingQuote(true)

    try {
      transaction?.execution.reset?.()
      await refetchQuote()
    } finally {
      isRefreshingRef.current = false
      setIsRefreshingQuote(false)
    }
  }, [refetchQuote, transaction?.execution])

  const activeError =
    transaction?.simulation.error || transaction?.execution.error || transaction?.result.error

  const canRecoverStaleQuote = Boolean(wantsProportional && refetchQuote)

  const isStaleProportionalError = Boolean(
    canRecoverStaleQuote && activeError && isProportionalAddQuoteStaleError(activeError)
  )

  const shouldAutoRefresh = Boolean(
    canRecoverStaleQuote &&
    isStepActivated &&
    transaction?.simulation.error &&
    isProportionalAddQuoteStaleError(transaction.simulation.error)
  )

  // Auto-refresh once when proportional estimateGas fails due to pool balance drift
  useEffect(() => {
    if (shouldAutoRefresh && !autoRefreshedRef.current && !isRefreshingRef.current) {
      autoRefreshedRef.current = true
      void handleRefreshQuote()
    }
  }, [shouldAutoRefresh, handleRefreshQuote])

  const renderProportionalStaleError = useCallback(
    (error: Error) => {
      if (!wantsProportional) return null

      if (isAmountInAboveMaxError(error)) {
        return (
          <ErrorAlert title="Pool ratio changed beyond slippage">
            <Text color="black" variant="secondary">
              Pool balances moved beyond your {slippage}% slippage tolerance while preparing this
              proportional add. Refresh the quote or increase slippage in settings and try again.
            </Text>
          </ErrorAlert>
        )
      }

      if (isTransferFromFailedError(error)) {
        return (
          <ErrorAlert title="Pool balances changed">
            <Text color="black" variant="secondary">
              Pool ratios shifted while preparing this proportional add, requiring more of a token
              than your wallet holds. Refresh the quote or increase slippage in settings
              (recommended when adding Max).
            </Text>
          </ErrorAlert>
        )
      }

      return null
    },
    [wantsProportional, slippage]
  )

  const recoveryAction = isStaleProportionalError
    ? {
        label: 'Refresh quote',
        loadingText: 'Refreshing quote...',
        isLoading: isRefreshingQuote || simulationQuery.isFetching || buildCallDataQuery.isFetching,
        onClick: handleRefreshQuote,
      }
    : undefined

  return useMemo(
    () => ({
      id: addLiquidityStepId,
      stepType: 'addLiquidity',
      labels,
      details: {
        gasless: false,
        type: 'Gas transaction',
      },
      transaction,
      isComplete: () => isTransactionSuccess(transaction),
      onActivated: () => setIsStepActivated(true),
      onDeactivated: () => {
        setIsStepActivated(false)
        autoRefreshedRef.current = false
      },
      onSuccess: () => refetchPoolBalances(),
      renderAction: () => {
        if (!buildCallDataQuery.data) return <DisabledTransactionButton />
        return (
          <ManagedSendTransactionButton
            id={addLiquidityStepId}
            labels={labels}
            onTransactionChange={setTransaction}
            recoveryAction={recoveryAction}
            renderError={wantsProportional ? renderProportionalStaleError : undefined}
            txConfig={buildCallDataQuery.data}
          />
        )
      },
      // The following fields are only used within Safe App
      renderBatchAction: (currentStep: TransactionStep) => {
        return (
          <TransactionBatchButton
            chainId={chainId}
            currentStep={currentStep}
            labels={labels}
            onTransactionChange={setTransaction}
          />
        )
      },
      // Last step in smart account batch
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
      labels,
      chainId,
      refetchPoolBalances,
      recoveryAction,
      wantsProportional,
      renderProportionalStaleError,
    ]
  )
}

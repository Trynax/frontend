'use client'

import { getChainId } from '@repo/lib/config/app.config'
import type { AppChain } from '@repo/lib/shared/services/api/graphql-enums'
import { useMemo } from 'react'
import { ManagedSendTransactionButton } from '../../transactions/transaction-steps/TransactionButton'
import { TransactionLabels, TransactionStep } from '../../transactions/transaction-steps/lib'
import { DisabledTransactionButton } from '../../transactions/transaction-steps/TransactionStepButton'
import { isTransactionSuccess } from '../../transactions/transaction-steps/transaction.helper'
import { useStepsTransactionState } from '../../transactions/transaction-steps/useStepsTransactionState'
import { useTokenBalances } from '../../tokens/TokenBalancesProvider'
import { useUserAccount } from '../../web3/UserAccountProvider'
import { ZapQuote } from '../zap.types'

type Params = {
  chain: AppChain
  quote?: ZapQuote
  tokenInSymbol: string
}

/**
 * One transaction step per KyberSwap leg (a KyberSwap route only has one token out).
 * When the wallet supports atomic batching these steps are nested into the add liquidity step,
 * so every swap and the add are sent as a single batch.
 */
export function useKyberSwapSteps({ chain, quote, tokenInSymbol }: Params): TransactionStep[] {
  const { userAddress } = useUserAccount()
  const { refetchBalances } = useTokenBalances()
  const { getTransaction, setTransactionFn } = useStepsTransactionState()
  const chainId = getChainId(chain)

  const swapLegs = useMemo(
    () => (quote?.source === 'kyber' ? quote.legs.filter(leg => !leg.isDirect) : []),
    [quote]
  )

  return swapLegs.map(leg => {
    const id = `kyber-swap-${leg.tokenAddress}`
    const transaction = getTransaction(id)

    const labels: TransactionLabels = {
      init: `Swap for ${leg.symbol}`,
      title: `Swap for ${leg.symbol}`,
      confirming: 'Confirming swap...',
      confirmed: 'Swapped!',
      tooltip: `Swap ${tokenInSymbol} for ${leg.symbol} with KyberSwap`,
      description: `Swap ${tokenInSymbol} for ${leg.symbol} with KyberSwap`,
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
            onTransactionChange={setTransactionFn(id)}
            txConfig={txConfig}
          />
        )
      },
      batchableTxCall: leg.kyberSwap
        ? { to: leg.kyberSwap.to, data: leg.kyberSwap.data, value: leg.kyberSwap.value }
        : undefined,
    } satisfies TransactionStep
  })
}

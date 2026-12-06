'use client'

import { frontierBatchRouterAbiExtended } from '@frontier-fi/sdk'
import { getChainId, getNetworkConfig } from '@repo/lib/config/app.config'
import type { AppChain } from '@repo/lib/shared/services/api/graphql-enums'
import { getDefaultDeadlineSeconds } from '@repo/lib/shared/utils/time'
import { useMemo, useState } from 'react'
import { Address, encodeFunctionData } from 'viem'
import { TransactionConfig } from '../web3/contracts/contract.types'
import { ManagedSendTransactionButton } from '../transactions/transaction-steps/TransactionButton'
import {
  ManagedResult,
  TransactionLabels,
  TransactionStep,
} from '../transactions/transaction-steps/lib'
import { DisabledTransactionButton } from '../transactions/transaction-steps/TransactionStepButton'
import { isTransactionSuccess } from '../transactions/transaction-steps/transaction.helper'
import { TransactionBatchButton } from '../transactions/transaction-steps/TransactionBatchButton'
import { useTokenBalances } from '../tokens/TokenBalancesProvider'
import { useUserAccount } from '../web3/UserAccountProvider'
import { useIsSafeAccount } from '../web3/safe.hooks'
import { ZapQuote } from './zap.types'

export const zapSwapStepId = 'zap-swap'

type Params = {
  chain: AppChain
  quote?: ZapQuote
  tokenInSymbol: string
  onTransactionChange?: (transaction: ManagedResult) => void
}

export function buildZapSwapTxConfig({
  chain,
  quote,
  account,
  isSafeAccount,
}: {
  chain: AppChain
  quote: ZapQuote
  account: Address
  isSafeAccount: boolean
}): TransactionConfig {
  const batchRouter = getNetworkConfig(chain).contracts.balancer.batchRouter
  if (!batchRouter) throw new Error(`Batch router not configured for ${chain}`)

  const data = encodeFunctionData({
    abi: frontierBatchRouterAbiExtended,
    functionName: 'swapExactIn',
    args: [quote.swapPaths, getDefaultDeadlineSeconds(isSafeAccount), quote.isNativeIn, '0x'],
  })

  return {
    account,
    chainId: getChainId(chain),
    to: batchRouter,
    data,
    value: quote.isNativeIn ? quote.swapAmountInRaw : 0n,
  }
}

/**
 * Single BatchRouter.swapExactIn transaction that buys every pool token at once
 * (each path can end in a different token out).
 */
export function useZapSwapStep({
  chain,
  quote,
  tokenInSymbol,
  onTransactionChange,
}: Params): TransactionStep {
  const { userAddress, isConnected } = useUserAccount()
  const isSafeAccount = useIsSafeAccount()
  const { refetchBalances } = useTokenBalances()
  const chainId = getChainId(chain)
  const [transaction, setTransaction] = useState<ManagedResult | undefined>()

  const txConfig = useMemo(
    () =>
      quote && isConnected && quote.swapPaths.length
        ? buildZapSwapTxConfig({ chain, quote, account: userAddress, isSafeAccount })
        : undefined,
    [quote, isConnected, chain, userAddress, isSafeAccount]
  )

  const tokenOutSymbols = quote?.legs.filter(leg => !leg.isDirect).map(leg => leg.symbol) ?? []

  const labels: TransactionLabels = {
    init: 'Swap',
    title: 'Swap',
    confirming: 'Confirming swap...',
    confirmed: 'Swapped!',
    tooltip: `Swap ${tokenInSymbol} for ${tokenOutSymbols.join(', ')}`,
    description: `Swap ${tokenInSymbol} for ${tokenOutSymbols.join(', ')} in a single transaction`,
  }

  function handleTransactionChange(tx: ManagedResult) {
    setTransaction(tx)
    onTransactionChange?.(tx)
  }

  return useMemo(
    () => ({
      id: zapSwapStepId,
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
            id={zapSwapStepId}
            labels={labels}
            onTransactionChange={handleTransactionChange}
            txConfig={txConfig}
          />
        )
      },
      renderBatchAction: (currentStep: TransactionStep) => (
        <TransactionBatchButton
          chainId={chainId}
          currentStep={currentStep}
          labels={labels}
          onTransactionChange={handleTransactionChange}
        />
      ),
      // The add liquidity amounts depend on what the swap delivers, so the swap always ends its batch
      isBatchEnd: true,
      batchableTxCall: txConfig
        ? { data: txConfig.data, to: txConfig.to, value: txConfig.value }
        : undefined,
    }),
    [transaction, txConfig, chainId, refetchBalances, tokenInSymbol]
  )
}

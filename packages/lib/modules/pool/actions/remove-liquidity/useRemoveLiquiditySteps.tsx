import { TransactionStep } from '@repo/lib/modules/transactions/transaction-steps/lib'
import { useSignPermitStep } from '@repo/lib/modules/transactions/transaction-steps/useSignPermitStep'
import { useUserSettings } from '@repo/lib/modules/user/settings/UserSettingsProvider'
import { useIsSafeAccount } from '@repo/lib/modules/web3/safe.hooks'
import { useContractWallet } from '@repo/lib/modules/web3/wallets/useContractWallet'
import { useShouldBatchTransactions } from '@repo/lib/modules/transactions/transaction-steps/tx-batch.hooks'
import { useMemo } from 'react'
import { usePool } from '../../PoolProvider'
import { SdkQueryRemoveLiquidityOutput } from './remove-liquidity.types'
import { RemoveLiquidityStepParams, useRemoveLiquidityStep } from './useRemoveLiquidityStep'
import { useBptTokenApprovals } from './useBptTokenApprovals'

export function useRemoveLiquiditySteps(params: RemoveLiquidityStepParams): TransactionStep[] {
  const { chainId, pool } = usePool()
  const shouldBatchTransactions = useShouldBatchTransactions()
  const { slippage, shouldUseSignatures: userShouldUseSignatures } = useUserSettings()
  const { isContractWallet, isError: isContractWalletError } = useContractWallet(chainId)

  // Force gas-tx approvals when batching, using a smart contract wallet, or bytecode lookup fails.
  const shouldUseSignatures =
    shouldBatchTransactions || isContractWallet || isContractWalletError
      ? false
      : userShouldUseSignatures

  const isSafeAccount = useIsSafeAccount()

  const { wethIsEth, simulationQuery } = params

  // Standard permit is supported by all Frontier V3 BPTs by contract
  const signPermitStep = useSignPermitStep({
    pool,
    wethIsEth,
    slippagePercent: slippage,
    queryOutput: simulationQuery.data as SdkQueryRemoveLiquidityOutput,
  })

  // Used for Safe accounts (signer != owner) or when signatures are disabled in settings
  const { isLoadingTokenApprovalSteps, tokenApprovalSteps } = useBptTokenApprovals(
    pool,
    simulationQuery
  )

  const removeLiquidityStep = useRemoveLiquidityStep(params)

  return useMemo(
    () =>
      getApprovalAndRemoveSteps({
        shouldUseSignatures,
        isSafeAccount,
        shouldBatchTransactions,
        tokenApprovalSteps,
        signPermitStep,
        removeLiquidityStep,
      }),
    [
      shouldUseSignatures,
      isSafeAccount,
      shouldBatchTransactions,
      tokenApprovalSteps,
      signPermitStep,
      removeLiquidityStep,
      isLoadingTokenApprovalSteps,
    ]
  )
}

export function getApprovalAndRemoveSteps({
  shouldUseSignatures,
  isSafeAccount,
  shouldBatchTransactions,
  tokenApprovalSteps,
  signPermitStep,
  removeLiquidityStep,
}: {
  shouldUseSignatures: boolean
  isSafeAccount: boolean
  shouldBatchTransactions: boolean
  tokenApprovalSteps: TransactionStep[]
  signPermitStep: TransactionStep
  removeLiquidityStep: TransactionStep
}) {
  removeLiquidityStep.nestedSteps = tokenApprovalSteps

  /*
    Standard permit signatures are not supported by all Safe scenarios (such as Safe + WC where signer != owner).
    So when isSafeAccount we always use the disabled signatures alternative flow (using tokenApprovalSteps)
   */
  if (!shouldUseSignatures || isSafeAccount) {
    if (shouldBatchTransactions) {
      // tokenApprovalSteps are hidden for Safe accounts (will be included in the tx batch)
      return [removeLiquidityStep]
    }

    return [...tokenApprovalSteps, removeLiquidityStep]
  }

  // Standard Permit signature
  return [signPermitStep, removeLiquidityStep]
}

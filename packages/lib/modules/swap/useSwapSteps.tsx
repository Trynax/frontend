import { getChainId } from '@repo/lib/config/app.config'
import { useMemo } from 'react'
import { Address } from 'viem'
import { RawAmount } from '../tokens/approvals/approval-rules'
import { useTokenApprovalSteps } from '../tokens/approvals/useTokenApprovalSteps'
import { OSwapAction, SdkSimulateSwapResponse, SwapAction } from './swap.types'
import { useSignPermit2SwapStep } from './usePermit2SwapStep'
import { SwapStepParams, useSwapStep } from './useSwapStep'
import { permit2Address } from '../tokens/approvals/permit2/permit2.helpers'
import { isNativeAsset } from '../tokens/token.helpers'
import { useUserSettings } from '../user/settings/UserSettingsProvider'
import { useContractWallet } from '../web3/wallets/useContractWallet'
import { usePermit2ApprovalSteps } from '../tokens/approvals/permit2/usePermit2ApprovalSteps'
import { hasSomePendingNestedTxInBatch } from '@repo/lib/modules/transactions/transaction-steps/tx-batch.helpers'
import { useShouldBatchTransactions } from '@repo/lib/modules/transactions/transaction-steps/tx-batch.hooks'
import { TransactionStep } from '@repo/lib/modules/transactions/transaction-steps/lib'
import { parseAmount } from '@repo/lib/shared/utils/numbers'
import { getExactOutMaxAmountIn } from './swap.helpers'

type Params = SwapStepParams & {
  isLbpSwap?: boolean
  isLbpProjectTokenBuy?: boolean
}

export function useSwapSteps({
  swapState,
  handler,
  wethIsEth,
  simulationQuery,
  swapAction,
  tokenInInfo,
  tokenOutInfo,
  isLbpSwap = false,
}: Params) {
  const chain = swapState.selectedChain
  const chainId = getChainId(chain)

  const hasSimulationQuery = !!simulationQuery
  const isPermit2 = true

  const { shouldUseSignatures: userShouldUseSignatures, slippage } = useUserSettings()
  const shouldBatchTransactions = useShouldBatchTransactions()

  const {
    isContractWallet,
    isLoading: isLoadingContractWallet,
    isError: isContractWalletError,
  } = useContractWallet(chainId)

  // Force gas-tx approvals when batching, using a smart contract wallet, or bytecode lookup fails.
  const shouldUseSignatures =
    shouldBatchTransactions || isContractWallet || isContractWalletError
      ? false
      : userShouldUseSignatures

  const queryData = simulationQuery.data as SdkSimulateSwapResponse
  const exactOutMaxAmountIn = getExactOutMaxAmountIn(queryData?.queryOutput, slippage)

  const tokenInAmounts = useMemo(() => {
    if (!tokenInInfo) return [] as RawAmount[]
    return [
      {
        address: tokenInInfo.address as Address,
        rawAmount:
          exactOutMaxAmountIn ?? parseAmount(swapState.tokenIn.amount, tokenInInfo.decimals),
        symbol: tokenInInfo.symbol,
      },
    ]
  }, [swapState.tokenIn.amount, tokenInInfo, exactOutMaxAmountIn])

  const { isLoading: isLoadingTokenApprovalSteps, steps: tokenApprovalSteps } =
    useTokenApprovalSteps({
      spenderAddress: permit2Address(chain),
      chain,
      approvalAmounts: tokenInAmounts,
      actionType: approvalActionType(isLbpSwap, swapAction),
      isPermit2,
      wethIsEth,
      enabled: hasSimulationQuery,
    })

  const signPermit2Step = useSignPermit2SwapStep({
    chainId,
    wethIsEth,
    tokenInInfo,
    simulationQuery,
    isPermit2,
  })

  // Only relevant when the flow requires the gasless permit2 signature step
  const isSignPermit2Loading = shouldUseSignatures && isPermit2 && !signPermit2Step

  // If the user has selected to not use signatures, we allow them to do permit2
  // approvals with transactions.
  const { steps: permit2ApprovalSteps, isLoading: isLoadingPermit2ApprovalSteps } =
    usePermit2ApprovalSteps({
      chain,
      approvalAmounts: tokenInAmounts,
      actionType: approvalActionType(isLbpSwap, swapAction),
      enabled: isPermit2 && !shouldUseSignatures && hasSimulationQuery,
      router: queryData?.router,
    })

  const swapStep = useSwapStep({
    handler,
    wethIsEth,
    swapState,
    simulationQuery,
    swapAction,
    tokenInInfo,
    tokenOutInfo,
  })

  // native tokenIn does not require permit2 signature
  const isNativeTokenIn = tokenInInfo && isNativeAsset(tokenInInfo?.address, chain)

  const steps = useMemo(
    () =>
      getApprovalAndSwapSteps({
        tokenApprovalSteps,
        isPermit2,
        signPermit2Step,
        permit2ApprovalSteps,
        shouldUseSignatures,
        isNativeTokenIn,
        shouldBatchTransactions,
        swapStep,
      }),
    [
      tokenApprovalSteps,
      isPermit2,
      signPermit2Step,
      permit2ApprovalSteps,
      shouldUseSignatures,
      isNativeTokenIn,
      shouldBatchTransactions,
      swapStep,
    ]
  )

  return {
    isLoadingSteps:
      isLoadingTokenApprovalSteps ||
      isSignPermit2Loading ||
      isLoadingPermit2ApprovalSteps ||
      isLoadingContractWallet,
    steps,
  }
}

function approvalActionType(isLBP: boolean, swapAction: SwapAction) {
  if (isLBP) return 'Buying'
  else if (swapAction === OSwapAction.UNWRAP) return 'Unwrapping'

  return 'Swapping'
}

export function getApprovalAndSwapSteps({
  tokenApprovalSteps,
  isPermit2,
  signPermit2Step,
  permit2ApprovalSteps,
  shouldUseSignatures,
  isNativeTokenIn,
  shouldBatchTransactions,
  swapStep,
}: {
  tokenApprovalSteps: TransactionStep[]
  isPermit2: boolean
  signPermit2Step?: TransactionStep
  permit2ApprovalSteps: TransactionStep[]
  shouldUseSignatures: boolean
  isNativeTokenIn: boolean | undefined
  shouldBatchTransactions: boolean
  swapStep: TransactionStep
}): TransactionStep[] {
  const stepList: TransactionStep[] = []

  /*
  The approval branch depends only on the route (permit2 vs vault) and the token in,
  never on the presence of the signature step: when batching (or when signatures are
  disabled) the Permit2 allowances are submitted as transactions regardless of whether
  a signature step object exists.
*/
  const isPermit2ApprovalRoute = isPermit2 && !isNativeTokenIn

  // Approvals that can be batched with the swap are attached as nested steps,
  // mirroring how add/remove liquidity bundle approvals for smart accounts.
  swapStep.nestedSteps = isPermit2ApprovalRoute
    ? shouldUseSignatures
      ? tokenApprovalSteps
      : [...tokenApprovalSteps, ...permit2ApprovalSteps]
    : tokenApprovalSteps

  const shouldDisplayBatch = shouldBatchTransactions && hasSomePendingNestedTxInBatch(swapStep)

  if (shouldDisplayBatch) {
    // Hide approvals when batching (they are executed in the same atomic tx as the swap).
    // The permit2 signature step stays visible: it is a gasless signature, not a batched call.
    if (isPermit2ApprovalRoute && shouldUseSignatures && signPermit2Step) {
      stepList.push(signPermit2Step)
    }

    stepList.push(swapStep)
    return stepList
  }

  stepList.push(...tokenApprovalSteps)

  if (isPermit2ApprovalRoute) {
    if (shouldUseSignatures) {
      if (signPermit2Step) stepList.push(signPermit2Step)
    } else {
      stepList.push(...permit2ApprovalSteps)
    }
  }

  stepList.push(swapStep)

  return stepList
}

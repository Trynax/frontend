import { useTransactionSteps } from '@repo/lib/modules/transactions/transaction-steps/useTransactionSteps'
import { isHash, Address } from 'viem'
import { useParams } from 'next/navigation'
import { useCreatePoolStep } from './useCreatePoolStep'
import { getGqlChain } from '@repo/lib/config/app.config'
import { type ExtendedInitPoolInput } from '@repo/lib/modules/pool/actions/create/types'
import { getSpenderForCreatePool } from '@repo/lib/modules/tokens/token.helpers'
import { useTokenApprovalSteps } from '@repo/lib/modules/tokens/approvals/useTokenApprovalSteps'
import { useIsPoolInitialized } from '@repo/lib/modules/pool/queries/useIsPoolInitialized'
import { useSignPermit2InitializeStep } from '@repo/lib/modules/pool/actions/initialize/useSignPermit2InitializeStep'
import { usePermit2ApprovalSteps } from '@repo/lib/modules/tokens/approvals/permit2/usePermit2ApprovalSteps'
import { useShouldBatchTransactions } from '@repo/lib/modules/transactions/transaction-steps/tx-batch.hooks'
import { useUserSettings } from '@repo/lib/modules/user/settings/UserSettingsProvider'
import { useContractWallet } from '@repo/lib/modules/web3/wallets/useContractWallet'
import { getApprovalAndAddSteps } from '@repo/lib/modules/pool/actions/add-liquidity/useAddLiquiditySteps'
import { useInitializePoolStep } from './useInitializePoolStep'
import { CreatePoolInput } from '../types'

type Props = {
  createPoolInput: CreatePoolInput
  initPoolInput: ExtendedInitPoolInput
  poolAddress: Address | undefined
  setPoolAddress: (poolAddress: Address) => void
}

export function usePoolCreationTransactions({
  createPoolInput,
  initPoolInput,
  poolAddress,
  setPoolAddress,
}: Props) {
  const { poolType, protocolVersion } = createPoolInput
  const { amountsIn, wethIsEth, chainId } = initPoolInput
  const shouldBatchTransactions = useShouldBatchTransactions()
  const { shouldUseSignatures: userShouldUseSignatures } = useUserSettings()

  const {
    isContractWallet,
    isLoading: isLoadingContractWallet,
    isError: isContractWalletError,
  } = useContractWallet(chainId)

  const shouldUseSignatures =
    shouldBatchTransactions || isContractWallet || isContractWalletError
      ? false
      : userShouldUseSignatures

  const { isPoolInitialized } = useIsPoolInitialized({ chainId, poolAddress, poolType })
  const createPoolStep = useCreatePoolStep({ createPoolInput, poolAddress, setPoolAddress })
  const chain = getGqlChain(chainId)

  const spenderAddress = getSpenderForCreatePool(chain)

  const isPermit2 = protocolVersion === 3

  const { isLoading: isLoadingTokenApprovalSteps, steps: tokenApprovalSteps } =
    useTokenApprovalSteps({
      spenderAddress,
      chain,
      approvalAmounts: amountsIn,
      actionType: 'InitializePool',
      isPermit2,
      wethIsEth,
    })

  const signPermit2Step = useSignPermit2InitializeStep({
    initPoolInput,
    isComplete: isPoolInitialized,
  })

  const { steps: permit2ApprovalSteps, isLoading: isLoadingPermit2ApprovalSteps } =
    usePermit2ApprovalSteps({
      chain,
      approvalAmounts: amountsIn,
      actionType: 'InitializePool',
      enabled: !shouldUseSignatures,
    })

  const initV3PoolStep = useInitializePoolStep({ initPoolInput, poolAddress, poolType })

  const v3Steps = getApprovalAndAddSteps({
    shouldUseSignatures,
    signPermit2Step,
    permit2ApprovalSteps,
    tokenApprovalSteps,
    shouldBatchTransactions,
    isPermit2,
    addLiquidityStep: initV3PoolStep,
  })

  const steps = [createPoolStep, ...v3Steps]

  const isLoadingSteps =
    isLoadingTokenApprovalSteps ||
    !signPermit2Step ||
    isLoadingPermit2ApprovalSteps ||
    isLoadingContractWallet

  const transactionSteps = useTransactionSteps(steps, isLoadingSteps)
  const initPoolTxHash = transactionSteps.lastTransaction?.result?.data?.transactionHash
  const { txHash } = useParams<{ txHash: string }>()

  return {
    transactionSteps,
    lastTransaction: transactionSteps.lastTransaction,
    initPoolTxHash,
    urlTxHash: isHash(txHash) ? txHash : undefined,
  }
}

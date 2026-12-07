import { TransactionStep } from '@repo/lib/modules/transactions/transaction-steps/lib'

export type UnstakeParams = {
  pool?: unknown
  amount?: bigint
  gauges?: string[]
  hasUnclaimedBalRewards?: boolean
  hasUnclaimedNonBalRewards?: boolean
  onSuccess?: () => void
  [key: string]: unknown
}

/**
 * Frontier has no gauges — unstake steps are empty.
 */
export function useClaimAndUnstakeSteps(_unstakeParams: UnstakeParams): {
  isLoading: boolean
  steps: TransactionStep[]
} {
  return {
    isLoading: false,
    steps: [],
  }
}

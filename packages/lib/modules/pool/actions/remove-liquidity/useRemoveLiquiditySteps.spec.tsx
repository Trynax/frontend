import { TransactionStep } from '@repo/lib/modules/transactions/transaction-steps/lib'
import { getApprovalAndRemoveSteps } from './useRemoveLiquiditySteps'

const mockTransactionStep = (id: string, completed = false): TransactionStep =>
  ({
    id,
    isComplete: () => completed,
    nestedSteps: [],
  }) as unknown as TransactionStep

const removeLiquidityStep = mockTransactionStep('removeLiquidityStep')
const signPermitStep = mockTransactionStep('signPermitStep')

const tokenApprovalSteps = [
  mockTransactionStep('tokenApprovalStep1'),
  mockTransactionStep('tokenApprovalStep2'),
]

describe('getApprovalAndRemoveSteps', () => {
  describe('for v3 pools', () => {
    it('with enabled signatures', () => {
      const steps = getApprovalAndRemoveSteps({
        isSafeAccount: false,
        shouldUseSignatures: true,
        shouldBatchTransactions: false,
        tokenApprovalSteps,
        signPermitStep,
        removeLiquidityStep,
      })

      expect(steps).toEqual([signPermitStep, removeLiquidityStep])
    })

    it('with enabled signatures and batched transactions', () => {
      const steps = getApprovalAndRemoveSteps({
        isSafeAccount: true,
        shouldUseSignatures: true,
        shouldBatchTransactions: true,
        tokenApprovalSteps,
        signPermitStep,
        removeLiquidityStep,
      })

      expect(steps).toEqual([removeLiquidityStep])
      expect(removeLiquidityStep.nestedSteps).toEqual(tokenApprovalSteps)
    })

    it('with disabled signatures', () => {
      const steps = getApprovalAndRemoveSteps({
        isSafeAccount: false,
        shouldUseSignatures: false,
        shouldBatchTransactions: false,
        tokenApprovalSteps,
        signPermitStep,
        removeLiquidityStep,
      })

      expect(steps).toEqual([...tokenApprovalSteps, removeLiquidityStep])
    })

    it('with disabled signatures and batched transactions', () => {
      const steps = getApprovalAndRemoveSteps({
        isSafeAccount: true,
        shouldUseSignatures: false,
        shouldBatchTransactions: true,
        tokenApprovalSteps,
        signPermitStep,
        removeLiquidityStep,
      })

      expect(steps).toEqual([removeLiquidityStep])
      expect(removeLiquidityStep.nestedSteps).toEqual(tokenApprovalSteps)
    })

    it('with Safe account but no batched transactions', () => {
      const steps = getApprovalAndRemoveSteps({
        isSafeAccount: true,
        shouldUseSignatures: false,
        shouldBatchTransactions: false,
        tokenApprovalSteps,
        signPermitStep,
        removeLiquidityStep,
      })

      expect(steps).toEqual([...tokenApprovalSteps, removeLiquidityStep])
    })
  })
})

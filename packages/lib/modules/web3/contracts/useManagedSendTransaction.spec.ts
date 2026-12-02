import { TransactionLabels } from '@repo/lib/modules/transactions/transaction-steps/lib'
import { renderHook } from '@testing-library/react'
import { Address, Hex } from 'viem'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useManagedSendTransaction } from './useManagedSendTransaction'

const useEstimateGasMock = vi.fn()
const useSendTransactionMock = vi.fn()
const useWaitForTransactionReceiptMock = vi.fn()
const useUserAccountMock = vi.fn()

vi.mock('wagmi', () => ({
  useEstimateGas: (...args: unknown[]) => useEstimateGasMock(...args),
  useSendTransaction: (...args: unknown[]) => useSendTransactionMock(...args),
  useWaitForTransactionReceipt: (...args: unknown[]) => useWaitForTransactionReceiptMock(...args),
}))

vi.mock('../UserAccountProvider', () => ({
  useUserAccount: () => useUserAccountMock(),
}))

vi.mock('@repo/lib/config/useNetworkConfig', () => ({
  useNetworkConfig: () => ({ minConfirmations: 1 }),
}))

vi.mock('../useChainSwitch', () => ({
  useChainSwitch: () => ({ shouldChangeNetwork: false }),
}))

vi.mock('../safe.hooks', () => ({
  useTxHash: () => ({ txHash: undefined, isSafeTxLoading: false }),
}))

vi.mock('../../transactions/RecentTransactionsProvider', () => ({
  useRecentTransactions: () => ({ updateTrackedTransaction: vi.fn() }),
}))

vi.mock('./useOnTransactionSubmission', () => ({
  useOnTransactionSubmission: vi.fn(),
}))

vi.mock('./useOnTransactionConfirmation', () => ({
  useOnTransactionConfirmation: vi.fn(),
}))

const ROUTER_ADDRESS = '0x5c6fb490bdfd3246eb0bb062c168deed40d9075f' as Address
const USER_ADDRESS = '0x3B7D260597A3e3f90274563a9e481618C6B951Eb' as Address

const DEFAULT_LABELS: TransactionLabels = {
  init: 'Seed pool liquidity',
  title: 'Seed pool liquidity',
  tooltip: 'Seed pool liquidity',
}

describe('useManagedSendTransaction', () => {
  const refetchEstimateGasMock = vi.fn()
  const sendTransactionAsyncMock = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()

    useUserAccountMock.mockReturnValue({
      userAddress: USER_ADDRESS,
      connector: { id: 'frame' },
    })

    refetchEstimateGasMock.mockResolvedValue({
      isError: false,
      error: null,
      data: 500_000n,
    })

    useEstimateGasMock.mockReturnValue({
      status: 'success',
      isLoading: false,
      isPending: false,
      isError: false,
      isSuccess: true,
      data: 489_303n,
      error: null,
      refetch: refetchEstimateGasMock,
    })

    sendTransactionAsyncMock.mockResolvedValue('0xabc' as Hex)

    useSendTransactionMock.mockReturnValue({
      status: 'idle',
      isPending: false,
      isError: false,
      data: undefined,
      error: null,
      sendTransactionAsync: sendTransactionAsyncMock,
    })

    useWaitForTransactionReceiptMock.mockReturnValue({
      status: 'pending',
      isLoading: false,
      isError: false,
      isSuccess: false,
      data: undefined,
      error: null,
    })
  })

  it('re-estimates gas before sending and uses the fresh buffered estimate', async () => {
    const { result } = renderHook(() =>
      useManagedSendTransaction({
        labels: DEFAULT_LABELS,
        txConfig: {
          chainId: 8453,
          account: USER_ADDRESS,
          to: ROUTER_ADDRESS,
          data: '0x1234' as Hex,
          value: 0n,
        },
        onTransactionChange: vi.fn(),
      })
    )

    await result.current.executeAsync?.()

    expect(refetchEstimateGasMock).toHaveBeenCalledTimes(1)

    expect(sendTransactionAsyncMock).toHaveBeenCalledWith({
      chainId: 8453,
      to: ROUTER_ADDRESS,
      data: '0x1234',
      value: 0n,
      gas: 550_000n,
    })
  })

  it('aborts before calling sendTransactionAsync when pre-flight gas re-estimation reverts', async () => {
    const invalidNonceError = new Error('Execution reverted: custom error 0x756688fe')

    refetchEstimateGasMock.mockResolvedValueOnce({
      isError: true,
      error: invalidNonceError,
      data: undefined,
    })

    const { result } = renderHook(() =>
      useManagedSendTransaction({
        labels: DEFAULT_LABELS,
        txConfig: {
          chainId: 8453,
          account: USER_ADDRESS,
          to: ROUTER_ADDRESS,
          data: '0x1234' as Hex,
          value: 0n,
        },
        onTransactionChange: vi.fn(),
      })
    )

    await expect(result.current.executeAsync?.()).rejects.toThrow('0x756688fe')

    expect(refetchEstimateGasMock).toHaveBeenCalledTimes(1)
    expect(sendTransactionAsyncMock).not.toHaveBeenCalled()
  })
})

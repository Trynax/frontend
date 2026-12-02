import { TransactionLabels } from '@repo/lib/modules/transactions/transaction-steps/lib'
import { act, renderHook } from '@testing-library/react'
import { Address, Hex } from 'viem'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useManagedSendTransaction } from './useManagedSendTransaction'

const useEstimateGasMock = vi.fn()
const usePublicClientMock = vi.fn()
const useSendTransactionMock = vi.fn()
const useWaitForTransactionReceiptMock = vi.fn()
const useUserAccountMock = vi.fn()

vi.mock('wagmi', () => ({
  useEstimateGas: (...args: unknown[]) => useEstimateGasMock(...args),
  usePublicClient: (...args: unknown[]) => usePublicClientMock(...args),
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
  useTxHash: () => ({ txHash: undefined, isSafeTxLoading: false, safeTxError: null }),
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
const OTHER_ADDRESS = '0x1111111111111111111111111111111111111111' as Address

const DEFAULT_LABELS: TransactionLabels = {
  init: 'Seed pool liquidity',
  title: 'Seed pool liquidity',
  tooltip: 'Seed pool liquidity',
}

describe('useManagedSendTransaction', () => {
  const estimateGasRpcMock = vi.fn()
  const refetchEstimateGasMock = vi.fn()
  const sendTransactionAsyncMock = vi.fn()
  const resetMutationMock = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()

    useUserAccountMock.mockReturnValue({
      userAddress: USER_ADDRESS,
      connector: { id: 'frame' },
    })

    estimateGasRpcMock.mockResolvedValue(500_000n)

    usePublicClientMock.mockReturnValue({
      estimateGas: estimateGasRpcMock,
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
      reset: resetMutationMock,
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

  it('re-estimates gas via publicClient before sending and passes explicit account and buffered gas', async () => {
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

    await act(async () => {
      await result.current.executeAsync?.()
    })

    expect(estimateGasRpcMock).toHaveBeenCalledWith({
      account: USER_ADDRESS,
      to: ROUTER_ADDRESS,
      data: '0x1234',
      value: 0n,
    })

    expect(sendTransactionAsyncMock).toHaveBeenCalledWith({
      account: USER_ADDRESS,
      chainId: 8453,
      to: ROUTER_ADDRESS,
      data: '0x1234',
      value: 0n,
      gas: 550_000n,
    })
  })

  it('surfaces pre-send gas failure on execution without poisoning simulation.isError so retry works', async () => {
    estimateGasRpcMock
      .mockRejectedValueOnce(new Error('Transient RPC 502'))
      .mockResolvedValueOnce(500_000n)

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

    await act(async () => {
      await expect(result.current.executeAsync?.()).rejects.toThrow('Transient RPC 502')
    })

    // Simulation remains healthy so the button stays retryable; error surfaces on execution
    expect(result.current.simulation.isError).toBe(false)
    expect(result.current.execution.isError).toBe(true)
    expect(result.current.execution.error?.message).toBe('Transient RPC 502')
    expect(sendTransactionAsyncMock).not.toHaveBeenCalled()

    // Retrying clears the transient pre-send error and sends with the fresh estimate
    await act(async () => {
      await result.current.executeAsync?.()
    })

    expect(result.current.execution.isError).toBe(false)
    expect(sendTransactionAsyncMock).toHaveBeenCalledTimes(1)
  })

  it('surfaces error on execution without refetching simulation when publicClient is unavailable', async () => {
    usePublicClientMock.mockReturnValue(undefined)

    const { result, rerender } = renderHook(() =>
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

    await act(async () => {
      await expect(result.current.executeAsync?.()).rejects.toThrow(
        'Public client unavailable for gas estimation'
      )
    })

    expect(refetchEstimateGasMock).not.toHaveBeenCalled()
    expect(result.current.simulation.isError).toBe(false)
    expect(result.current.execution.isError).toBe(true)
    expect(sendTransactionAsyncMock).not.toHaveBeenCalled()

    // Once publicClient becomes available again, retrying succeeds
    usePublicClientMock.mockReturnValue({ estimateGas: estimateGasRpcMock })
    rerender()

    await act(async () => {
      await result.current.executeAsync?.()
    })

    expect(result.current.execution.isError).toBe(false)
    expect(sendTransactionAsyncMock).toHaveBeenCalledTimes(1)
  })

  it('aborts without sending if the connected account switches while gas estimation is pending', async () => {
    let resolveEstimate!: (gas: bigint) => void

    estimateGasRpcMock.mockImplementationOnce(
      () =>
        new Promise<bigint>(resolve => {
          resolveEstimate = resolve
        })
    )

    const { result, rerender } = renderHook(() =>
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

    let pendingSend: Promise<unknown> | undefined

    await act(async () => {
      pendingSend = result.current.executeAsync?.()
    })

    // Switch active account while publicClient.estimateGas is still in flight
    useUserAccountMock.mockReturnValue({
      userAddress: OTHER_ADDRESS,
      connector: { id: 'frame' },
    })

    rerender()

    await act(async () => {
      resolveEstimate(500_000n)
      await pendingSend
    })

    expect(sendTransactionAsyncMock).not.toHaveBeenCalled()
  })

  it('aborts without sending if txConfig changes while gas estimation is pending', async () => {
    let resolveEstimate!: (gas: bigint) => void

    estimateGasRpcMock.mockImplementationOnce(
      () =>
        new Promise<bigint>(resolve => {
          resolveEstimate = resolve
        })
    )

    const { result, rerender } = renderHook(
      ({ data }: { data: Hex }) =>
        useManagedSendTransaction({
          labels: DEFAULT_LABELS,
          txConfig: {
            chainId: 8453,
            account: USER_ADDRESS,
            to: ROUTER_ADDRESS,
            data,
            value: 0n,
          },
          onTransactionChange: vi.fn(),
        }),
      { initialProps: { data: '0x1234' as Hex } }
    )

    let pendingSend: Promise<unknown> | undefined

    await act(async () => {
      pendingSend = result.current.executeAsync?.()
    })

    rerender({ data: '0x5678' as Hex })

    await act(async () => {
      resolveEstimate(500_000n)
      await pendingSend
    })

    expect(sendTransactionAsyncMock).not.toHaveBeenCalled()
  })
})

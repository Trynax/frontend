import { ChakraProvider } from '@chakra-ui/react'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { ReactNode } from 'react'
import { encodeErrorResult } from 'viem'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ManagedResult } from '@repo/lib/modules/transactions/transaction-steps/lib'
import { TransactionStepButton } from '@repo/lib/modules/transactions/transaction-steps/TransactionStepButton'
import { useAddLiquidityStep } from './useAddLiquidityStep'
import { AddLiquiditySimulationQueryResult } from './queries/useAddLiquiditySimulationQuery'
import { AddLiquidityHandler } from './handlers/AddLiquidity.handler'

let mockBuildCallDataRefetch = vi.fn()

let mockBuildCallData: {
  data: { account: `0x${string}`; chainId: number; data: `0x${string}`; to: `0x${string}` }
  isFetching: boolean
  dataUpdatedAt: number
  refetch: ReturnType<typeof vi.fn>
}

let mockManagedTransaction: ManagedResult

vi.mock('../../PoolProvider', () => ({
  usePool: () => ({
    pool: { id: '0x1bfd9e31b5e9cc758484bb6b0789a270dfe04d9f', name: 'ETH LST 4Pool' },
    refetch: vi.fn(),
    chainId: 8453,
  }),
}))

vi.mock('./queries/useAddLiquidityBuildCallDataQuery', () => ({
  useAddLiquidityBuildCallDataQuery: () => mockBuildCallData,
}))

vi.mock('@repo/lib/modules/web3/UserAccountProvider', () => ({
  useUserAccount: () => ({ isConnected: true }),
}))

vi.mock('@repo/lib/modules/web3/useChainSwitch', () => ({
  useChainSwitch: () => ({
    shouldChangeNetwork: false,
    networkSwitchButtonProps: { name: 'Base', chainId: 8453, isPending: false },
  }),
  NetworkSwitchButton: () => null,
}))

vi.mock('@repo/lib/modules/web3/safe.hooks', () => ({
  useIsSafeAccount: () => false,
  useIsSafeApp: () => false,
}))

vi.mock('@repo/lib/modules/transactions/RecentTransactionsProvider', () => ({
  useRecentTransactions: () => ({
    isTxTracked: () => false,
    addTrackedTransaction: vi.fn(),
  }),
}))

vi.mock('@repo/lib/modules/transactions/transaction-steps/TransactionButton', async () => {
  const React = await import('react')
  return {
    ManagedSendTransactionButton: ({
      labels,
      onTransactionChange,
      renderError,
      recoveryAction,
    }: {
      labels: any
      onTransactionChange: (tx: ManagedResult) => void
      renderError?: (error: Error) => ReactNode
      recoveryAction?: any
    }) => {
      React.useEffect(() => {
        onTransactionChange(mockManagedTransaction)
      }, [
        mockManagedTransaction.simulation.status,
        mockManagedTransaction.simulation.error,
        mockManagedTransaction.execution.status,
        mockManagedTransaction.execution.error,
      ])

      return (
        <TransactionStepButton
          recoveryAction={recoveryAction}
          renderError={renderError}
          step={{ labels, ...mockManagedTransaction }}
        />
      )
    },
  }
})

function makeManagedResult(overrides: Partial<ManagedResult> = {}): ManagedResult {
  return {
    chainId: 8453,
    simulation: {
      status: 'success',
      isLoading: false,
      isPending: false,
      isSuccess: true,
      isError: false,
      isStale: false,
      data: 500000n,
      error: null,
      refetch: vi.fn(),
    },
    execution: {
      status: 'idle',
      isPending: false,
      isError: false,
      data: undefined,
      error: null,
      reset: vi.fn(),
    },
    result: {
      status: 'pending',
      isLoading: false,
      isSuccess: false,
      isError: false,
      data: undefined,
      error: null,
    },
    executeAsync: vi.fn(),
    isSafeTxLoading: false,
    ...overrides,
  } as unknown as ManagedResult
}

function StepHarness({
  wantsProportional,
  refetchQuote,
  slippage = '0.5',
  simulationQuery,
}: {
  wantsProportional?: boolean
  refetchQuote?: () => Promise<void>
  slippage?: string
  simulationQuery: AddLiquiditySimulationQueryResult
}) {
  const step = useAddLiquidityStep({
    handler: {} as AddLiquidityHandler,
    humanAmountsIn: [],
    simulationQuery,
    slippage,
    wantsProportional,
    refetchQuote,
  })

  return (
    <div>
      <button onClick={() => step.onActivated?.()} type="button">
        Activate
      </button>
      {step.renderAction()}
    </div>
  )
}

const AMOUNT_IN_ABOVE_MAX_DATA = encodeErrorResult({
  abi: [
    {
      type: 'error',
      name: 'AmountInAboveMax',
      inputs: [
        { name: 'tokenIn', type: 'address' },
        { name: 'amountIn', type: 'uint256' },
        { name: 'maxAmountIn', type: 'uint256' },
      ],
    },
  ],
  errorName: 'AmountInAboveMax',
  args: ['0x2Ae3F1Ec7F1F5012CFEab0185bfc7aa3cf0DEc22', 228967625982563502n, 219076633667281391n],
})

describe('useAddLiquidityStep stale proportional quote recovery', () => {
  beforeEach(() => {
    vi.clearAllMocks()

    mockBuildCallDataRefetch = vi.fn().mockResolvedValue({
      data: {
        account: '0x99112e9C67Eccdea22f285fa399f1334ff520325',
        chainId: 8453,
        data: '0xe3c3e64f0001',
        to: '0x96Eb97f030C04A98EF83191d9704e5Ba7836Bf3D',
      },
    })

    mockBuildCallData = {
      data: {
        account: '0x99112e9C67Eccdea22f285fa399f1334ff520325',
        chainId: 8453,
        data: '0xe3c3e64f0001',
        to: '0x96Eb97f030C04A98EF83191d9704e5Ba7836Bf3D',
      },
      isFetching: false,
      dataUpdatedAt: 1,
      refetch: mockBuildCallDataRefetch,
    }
  })

  it('auto-refreshes once on proportional TRANSFER_FROM_FAILED and offers a manual Refresh quote button', async () => {
    const transferErr = new Error('Execution reverted with reason: TRANSFER_FROM_FAILED.')

    mockManagedTransaction = makeManagedResult({
      simulation: {
        status: 'error',
        isLoading: false,
        isPending: false,
        isSuccess: false,
        isError: true,
        isStale: false,
        data: undefined,
        error: transferErr,
        refetch: vi.fn(),
      } as unknown as ManagedResult['simulation'],
    })

    const refetchQuote = vi.fn().mockResolvedValue(undefined)

    const simulationQuery = {
      data: { bptOut: { amount: 1956900000000000000n } },
      dataUpdatedAt: 1,
      isFetching: false,
    } as unknown as AddLiquiditySimulationQueryResult

    render(
      <ChakraProvider>
        <StepHarness
          refetchQuote={refetchQuote}
          simulationQuery={simulationQuery}
          wantsProportional
        />
      </ChakraProvider>
    )

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Activate' }))
    })

    // Auto-refresh fires once and does not loop
    expect(refetchQuote).toHaveBeenCalledTimes(1)

    // Friendly proportional-add copy replaces raw TRANSFER_FROM_FAILED
    expect(screen.getByText('Pool balances changed')).toBeInTheDocument()

    expect(
      screen.getByText(/requiring more of a token than your wallet holds/i)
    ).toBeInTheDocument()

    // Active Refresh quote button replaces disabled Add liquidity button
    const refreshButton = screen.getByRole('button', { name: 'Refresh quote' })
    expect(refreshButton).not.toBeDisabled()

    await act(async () => {
      fireEvent.click(refreshButton)
    })

    expect(refetchQuote).toHaveBeenCalledTimes(2)
  })

  it('shows slippage guidance and Refresh quote for AmountInAboveMax decoded from raw revert data', async () => {
    const cause = Object.assign(new Error('execution reverted'), { data: AMOUNT_IN_ABOVE_MAX_DATA })

    const wrappedErr = Object.assign(new Error('Execution reverted for an unknown reason.'), {
      cause,
      walk: () => cause,
    })

    mockManagedTransaction = makeManagedResult({
      execution: {
        status: 'error',
        isPending: false,
        isError: true,
        data: undefined,
        error: wrappedErr,
        reset: vi.fn(),
      } as unknown as ManagedResult['execution'],
    })

    const refetchQuote = vi.fn().mockResolvedValue(undefined)

    const simulationQuery = {
      data: { bptOut: { amount: 1615600000000000000n } },
      dataUpdatedAt: 1,
      isFetching: false,
    } as unknown as AddLiquiditySimulationQueryResult

    render(
      <ChakraProvider>
        <StepHarness
          refetchQuote={refetchQuote}
          simulationQuery={simulationQuery}
          slippage="0.5"
          wantsProportional
        />
      </ChakraProvider>
    )

    expect(screen.getByText('Pool ratio changed beyond slippage')).toBeInTheDocument()
    expect(screen.getByText(/0\.5% slippage tolerance/i)).toBeInTheDocument()

    const refreshButton = screen.getByRole('button', { name: 'Refresh quote' })
    expect(refreshButton).not.toBeDisabled()
  })

  it('does not auto-refresh or override button for non-proportional adds', async () => {
    const transferErr = new Error('Execution reverted with reason: TRANSFER_FROM_FAILED.')

    mockManagedTransaction = makeManagedResult({
      simulation: {
        status: 'error',
        isLoading: false,
        isPending: false,
        isSuccess: false,
        isError: true,
        isStale: false,
        data: undefined,
        error: transferErr,
        refetch: vi.fn(),
      } as unknown as ManagedResult['simulation'],
    })

    const refetchQuote = vi.fn().mockResolvedValue(undefined)

    const simulationQuery = {
      data: { bptOut: { amount: 1000n } },
      dataUpdatedAt: 1,
      isFetching: false,
    } as unknown as AddLiquiditySimulationQueryResult

    render(
      <ChakraProvider>
        <StepHarness
          refetchQuote={refetchQuote}
          simulationQuery={simulationQuery}
          wantsProportional={false}
        />
      </ChakraProvider>
    )

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Activate' }))
    })

    expect(refetchQuote).not.toHaveBeenCalled()
    expect(screen.getByText('Token transfer failed')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Refresh quote' })).not.toBeInTheDocument()
  })
})

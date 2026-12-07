import { ChakraProvider } from '@chakra-ui/react'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ManagedResult, TransactionLabels, TransactionState, getTransactionState } from './lib'
import { TransactionStepButton } from './TransactionStepButton'

vi.mock('@repo/lib/modules/web3/UserAccountProvider', () => ({
  useUserAccount: () => ({ isConnected: true }),
}))

vi.mock('@repo/lib/modules/web3/useChainSwitch', () => ({
  useChainSwitch: () => ({
    shouldChangeNetwork: false,
    networkSwitchButtonProps: {
      name: 'Ethereum',
      chainId: 1,
      isPending: false,
    },
  }),
  NetworkSwitchButton: () => null,
}))

vi.mock('../../web3/safe.hooks', () => ({
  useIsSafeAccount: () => false,
  useIsSafeApp: () => false,
}))

vi.mock('../RecentTransactionsProvider', () => ({
  useRecentTransactions: () => ({
    isTxTracked: () => false,
    addTrackedTransaction: vi.fn(),
  }),
}))

const DEFAULT_LABELS: TransactionLabels = {
  init: 'Approve USDC',
  title: 'Approve USDC',
  confirming: 'Approving USDC...',
  tooltip: 'Approve USDC for Permit2',
}

function renderWithChakra(ui: ReactNode) {
  return render(<ChakraProvider>{ui}</ChakraProvider>)
}

function makeManagedResult(overrides: Partial<ManagedResult> = {}): ManagedResult {
  return {
    chainId: 1,
    simulation: {
      status: 'success',
      isLoading: false,
      isPending: false,
      isError: false,
      isStale: false,
      data: { request: {} },
      error: null,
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

describe('getTransactionState', () => {
  it('returns Confirming once execution.data (txHash) exists even when result.isLoading is false', () => {
    const bundle = makeManagedResult({
      execution: {
        status: 'success',
        isPending: false,
        isError: false,
        data: '0x1234',
        error: null,
        reset: vi.fn(),
      } as unknown as ManagedResult['execution'],
      result: {
        status: 'pending',
        isLoading: false,
        isSuccess: false,
        isError: false,
        data: undefined,
        error: null,
      } as unknown as ManagedResult['result'],
    })

    expect(getTransactionState(bundle)).toBe(TransactionState.Confirming)
  })

  it('returns Error when a Safe transaction lookup fails even if execution.data holds the Safe proposal hash', () => {
    const bundle = makeManagedResult({
      execution: {
        status: 'success',
        isPending: false,
        isError: false,
        data: '0xsafeproposalhash',
        error: null,
        reset: vi.fn(),
      } as unknown as ManagedResult['execution'],
      safeTxError: new Error('Error polling Safe tx: Safe transaction was cancelled'),
    })

    expect(getTransactionState(bundle)).toBe(TransactionState.Error)
  })

  it('returns Ready when isPendingExternalConfirmation is true even if execution.data is present', () => {
    const bundle = makeManagedResult({
      execution: {
        status: 'success',
        isPending: false,
        isError: false,
        data: `0x${'ab'.repeat(65)}`,
        error: null,
        reset: vi.fn(),
      } as unknown as ManagedResult['execution'],
      isPendingExternalConfirmation: true,
    })

    expect(getTransactionState(bundle)).toBe(TransactionState.Ready)
  })

  it('returns Ready when there is no txHash and nothing is loading or errored', () => {
    expect(getTransactionState(makeManagedResult())).toBe(TransactionState.Ready)
  })
})

describe('TransactionStepButton', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('locks out duplicate clicks immediately while executeAsync is awaiting async gas estimation', async () => {
    let resolveExecute!: () => void

    const executeAsync = vi.fn(
      () =>
        new Promise<void>(resolve => {
          resolveExecute = resolve
        })
    )

    const step = {
      labels: DEFAULT_LABELS,
      ...makeManagedResult({ executeAsync }),
    }

    renderWithChakra(<TransactionStepButton step={step} />)

    const button = screen.getByRole('button', { name: 'Approve USDC' })

    fireEvent.click(button)
    fireEvent.click(button)

    expect(executeAsync).toHaveBeenCalledTimes(1)
    expect(button).toBeDisabled()

    await act(async () => {
      resolveExecute()
    })

    expect(button).not.toBeDisabled()
  })

  it('stays disabled and confirming after result.isSuccess while step.isComplete is still false (allowance refetch in flight)', () => {
    const executeAsync = vi.fn()

    const step = {
      labels: DEFAULT_LABELS,
      isComplete: () => false,
      ...makeManagedResult({
        executeAsync,
        execution: {
          status: 'success',
          isPending: false,
          isError: false,
          data: '0x1234',
          error: null,
          reset: vi.fn(),
        } as unknown as ManagedResult['execution'],
        result: {
          status: 'success',
          isLoading: false,
          isSuccess: true,
          isError: false,
          data: { status: 'success', transactionHash: '0x1234' },
          error: null,
        } as unknown as ManagedResult['result'],
      }),
    }

    renderWithChakra(<TransactionStepButton step={step} />)

    const button = screen.getByRole('button')
    expect(button).toBeDisabled()
    expect(button).toHaveTextContent('Approving USDC...')

    fireEvent.click(button)
    expect(executeAsync).not.toHaveBeenCalled()
  })

  it('re-enables after executeAsync rejects so the user can retry', async () => {
    const executeAsync = vi.fn().mockRejectedValueOnce(new Error('User rejected'))

    const step = {
      labels: DEFAULT_LABELS,
      ...makeManagedResult({ executeAsync }),
    }

    renderWithChakra(<TransactionStepButton step={step} />)

    const button = screen.getByRole('button', { name: 'Approve USDC' })

    await act(async () => {
      fireEvent.click(button)
    })

    expect(executeAsync).toHaveBeenCalledTimes(1)
    expect(button).not.toBeDisabled()
  })

  it('renders safeTxError and unlocks the button when a Safe transaction is cancelled or fails', () => {
    const step = {
      labels: DEFAULT_LABELS,
      ...makeManagedResult({
        execution: {
          status: 'success',
          isPending: false,
          isError: false,
          data: '0xsafeproposalhash',
          error: null,
          reset: vi.fn(),
        } as unknown as ManagedResult['execution'],
        safeTxError: new Error('Error polling Safe tx: Safe transaction was cancelled'),
      }),
    }

    renderWithChakra(<TransactionStepButton step={step} />)

    expect(screen.getByText(/Safe transaction was cancelled/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Approve USDC' })).not.toBeDisabled()
  })

  it('renders a neutral info notice and disables resubmission for non-tx-hash confirmations', () => {
    const executeAsync = vi.fn()

    renderWithChakra(
      <TransactionStepButton
        step={{
          labels: DEFAULT_LABELS,
          ...makeManagedResult({
            executeAsync,
            execution: {
              status: 'success',
              isPending: false,
              isError: false,
              data: `0x${'ab'.repeat(65)}`,
              error: null,
              reset: vi.fn(),
            } as unknown as ManagedResult['execution'],
            isPendingExternalConfirmation: true,
          }),
        }}
      />
    )

    expect(screen.getByText('Submitted to your wallet')).toBeInTheDocument()

    expect(
      screen.getByText(/check the pending transaction in your wallet before submitting again/i)
    ).toBeInTheDocument()

    const button = screen.getByRole('button', { name: 'Submitted to wallet' })
    expect(button).toBeDisabled()
    fireEvent.click(button)
    expect(executeAsync).not.toHaveBeenCalled()
  })

  it('renders custom error and recovery action button when simulation errors', () => {
    const onRefresh = vi.fn()

    renderWithChakra(
      <TransactionStepButton
        recoveryAction={{ label: 'Refresh quote', onClick: onRefresh }}
        renderError={() => <div>Custom stale quote notice</div>}
        step={{
          labels: DEFAULT_LABELS,
          ...makeManagedResult({
            simulation: {
              status: 'error',
              isLoading: false,
              isPending: false,
              isError: true,
              isStale: false,
              data: undefined,
              error: new Error('TRANSFER_FROM_FAILED'),
            } as unknown as ManagedResult['simulation'],
          }),
        }}
      />
    )

    expect(screen.getByText('Custom stale quote notice')).toBeInTheDocument()
    const button = screen.getByRole('button', { name: 'Refresh quote' })
    expect(button).not.toBeDisabled()

    fireEvent.click(button)
    expect(onRefresh).toHaveBeenCalledTimes(1)
  })
})

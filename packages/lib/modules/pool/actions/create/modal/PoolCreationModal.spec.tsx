import { ChakraProvider } from '@chakra-ui/react'
import { PoolType } from '@frontier-fi/sdk'
import { fireEvent, render, screen } from '@testing-library/react'
import { useForm } from 'react-hook-form'
import { Address } from 'viem'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GqlChainValues } from '@repo/lib/shared/services/api/graphql-enums'
import { INITIAL_POOL_CREATION_FORM } from '../constants'
import type { PoolCreationForm } from '../types'
import { PoolCreationModal } from './PoolCreationModal'

const POOL_ADDRESS = '0x1234567890abcdef1234567890abcdef12345678' as Address

const {
  mockResetPoolCreationForm,
  mockSetPoolAddress,
  mockResetTransactionSteps,
  mockUseIsPoolInitialized,
  mockState,
} = vi.hoisted(() => ({
  mockResetPoolCreationForm: vi.fn(),
  mockSetPoolAddress: vi.fn(),
  mockResetTransactionSteps: vi.fn(),
  mockUseIsPoolInitialized: vi.fn(),
  mockState: {
    poolAddress: undefined as Address | undefined,
    initPoolTxHash: undefined as string | undefined,
    urlTxHash: undefined as string | undefined,
  },
}))

vi.mock('../PoolCreationFormProvider', () => ({
  usePoolCreationForm: () => {
    const poolCreationForm = useForm<PoolCreationForm>({
      defaultValues: {
        ...INITIAL_POOL_CREATION_FORM,
        network: GqlChainValues.Mainnet,
        poolType: PoolType.Weighted,
      },
    })

    return {
      poolCreationForm,
      resetPoolCreationForm: mockResetPoolCreationForm,
      poolAddress: mockState.poolAddress,
      setPoolAddress: mockSetPoolAddress,
    }
  },
}))

vi.mock('./useCreatePoolInput', () => ({
  useCreatePoolInput: () => ({ protocolVersion: 3 as const }),
}))

vi.mock('./useInitializePoolInput', () => ({
  useInitializePoolInput: () => ({}),
}))

vi.mock('./usePoolCreationTransactions', () => ({
  usePoolCreationTransactions: () => ({
    transactionSteps: {
      currentStep: {
        id: 'initialize-pool',
        stepType: 'initializePool',
        labels: { init: 'Seed pool liquidity', tooltip: 'Seed pool liquidity' },
        isComplete: () => false,
        renderAction: () => <button type="button">Seed pool liquidity</button>,
      },
      resetTransactionSteps: mockResetTransactionSteps,
    },
    initPoolTxHash: mockState.initPoolTxHash,
    urlTxHash: mockState.urlTxHash,
  }),
}))

vi.mock('@repo/lib/modules/pool/queries/useIsPoolInitialized', () => ({
  useIsPoolInitialized: () => mockUseIsPoolInitialized(),
}))

vi.mock('@repo/lib/shared/hooks/useBreakpoints', () => ({
  useBreakpoints: () => ({ isDesktop: false }),
}))

vi.mock('@repo/lib/modules/transactions/transaction-steps/tx-batch.hooks', () => ({
  useShouldBatchTransactions: () => false,
  useStepWithTxBatch: () => ({ isStepWithTxBatch: false }),
}))

vi.mock('@repo/lib/modules/transactions/transaction-steps/step-tracker/DesktopStepTracker', () => ({
  DesktopStepTracker: () => null,
}))

vi.mock('@repo/lib/shared/components/modals/TransactionModalHeader', () => ({
  TransactionModalHeader: ({ label }: { label: string }) => <div>{label}</div>,
}))

vi.mock('./PoolSummary', () => ({
  PoolSummary: () => <div data-testid="pool-summary" />,
}))

vi.mock('./RestartPoolCreationModal', () => ({
  RestartPoolCreationModal: () => null,
}))

describe('PoolCreationModal', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockState.poolAddress = POOL_ADDRESS
    mockState.initPoolTxHash = undefined
    mockState.urlTxHash = undefined

    mockUseIsPoolInitialized.mockReturnValue({
      isPoolInitialized: false,
      isLoadingPoolInitialized: false,
    })
  })

  it('renders a single View pool page button and Create another pool button after initialization', () => {
    mockUseIsPoolInitialized.mockReturnValue({ isPoolInitialized: true })
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null)
    const onClose = vi.fn()

    render(
      <ChakraProvider>
        <PoolCreationModal isOpen onClose={onClose} onOpen={vi.fn()} />
      </ChakraProvider>
    )

    const viewPoolButtons = screen.getAllByRole('button', { name: 'View pool page' })
    expect(viewPoolButtons).toHaveLength(1)

    const createAnotherButton = screen.getByRole('button', { name: 'Create another pool' })
    expect(createAnotherButton).toBeInTheDocument()

    fireEvent.click(viewPoolButtons[0]!)

    expect(openSpy).toHaveBeenCalledWith(
      `/pools/ethereum/v3/${POOL_ADDRESS}`,
      '_blank',
      'noopener,noreferrer'
    )

    fireEvent.click(createAnotherButton)
    expect(mockResetTransactionSteps).toHaveBeenCalledTimes(1)
    expect(mockResetPoolCreationForm).toHaveBeenCalledTimes(1)
    expect(onClose).toHaveBeenCalledTimes(1)

    openSpy.mockRestore()
  })

  it('resets the creation flow when dismissing the modal after initialization', () => {
    mockUseIsPoolInitialized.mockReturnValue({ isPoolInitialized: true })
    const onClose = vi.fn()

    render(
      <ChakraProvider>
        <PoolCreationModal isOpen onClose={onClose} onOpen={vi.fn()} />
      </ChakraProvider>
    )

    // Clicking close button triggers Modal onClose (same path as backdrop click or Escape)
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))

    expect(mockResetTransactionSteps).toHaveBeenCalledTimes(1)
    expect(mockResetPoolCreationForm).toHaveBeenCalledTimes(1)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('resets the creation flow when clicking the overlay next to the modal after initialization', () => {
    mockUseIsPoolInitialized.mockReturnValue({ isPoolInitialized: true })
    const onClose = vi.fn()

    render(
      <ChakraProvider>
        <PoolCreationModal isOpen onClose={onClose} onOpen={vi.fn()} />
      </ChakraProvider>
    )

    // Chakra closes the modal on mouseDown + click on the modal dialog container outside ModalContent
    const dialog = screen.getByRole('dialog')
    const dialogContainer = dialog.parentElement!
    fireEvent.mouseDown(dialogContainer)
    fireEvent.click(dialogContainer)

    expect(mockResetTransactionSteps).toHaveBeenCalledTimes(1)
    expect(mockResetPoolCreationForm).toHaveBeenCalledTimes(1)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('keeps form progress when closing the modal before initialization completes', () => {
    mockUseIsPoolInitialized.mockReturnValue({ isPoolInitialized: false })
    const onClose = vi.fn()

    render(
      <ChakraProvider>
        <PoolCreationModal isOpen onClose={onClose} onOpen={vi.fn()} />
      </ChakraProvider>
    )

    expect(screen.getByRole('button', { name: 'Seed pool liquidity' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'View pool page' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Close' }))

    expect(onClose).toHaveBeenCalledTimes(1)
    expect(mockResetTransactionSteps).not.toHaveBeenCalled()
    expect(mockResetPoolCreationForm).not.toHaveBeenCalled()
  })

  it('resets a stale initialized pool when the modal is mounted closed', () => {
    mockUseIsPoolInitialized.mockReturnValue({
      isPoolInitialized: true,
      isLoadingPoolInitialized: false,
    })

    const onClose = vi.fn()
    const onOpen = vi.fn()

    render(
      <ChakraProvider>
        <PoolCreationModal isOpen={false} onClose={onClose} onOpen={onOpen} />
      </ChakraProvider>
    )

    expect(mockResetTransactionSteps).toHaveBeenCalledTimes(1)
    expect(mockResetPoolCreationForm).toHaveBeenCalledTimes(1)
    expect(onOpen).not.toHaveBeenCalled()
  })

  it('resets a stale initialized pool once its initial on-chain check resolves while closed', () => {
    mockUseIsPoolInitialized.mockReturnValue({
      isPoolInitialized: false,
      isLoadingPoolInitialized: true,
    })

    const onClose = vi.fn()
    const onOpen = vi.fn()

    const { rerender } = render(
      <ChakraProvider>
        <PoolCreationModal isOpen={false} onClose={onClose} onOpen={onOpen} />
      </ChakraProvider>
    )

    expect(mockResetTransactionSteps).not.toHaveBeenCalled()
    expect(mockResetPoolCreationForm).not.toHaveBeenCalled()
    expect(onOpen).not.toHaveBeenCalled()

    mockUseIsPoolInitialized.mockReturnValue({
      isPoolInitialized: true,
      isLoadingPoolInitialized: false,
    })

    rerender(
      <ChakraProvider>
        <PoolCreationModal isOpen={false} onClose={onClose} onOpen={onOpen} />
      </ChakraProvider>
    )

    expect(mockResetTransactionSteps).toHaveBeenCalledTimes(1)
    expect(mockResetPoolCreationForm).toHaveBeenCalledTimes(1)
    expect(onOpen).not.toHaveBeenCalled()
  })

  it('reopens the modal instead of resetting when seeding completes while the modal is closed', () => {
    mockUseIsPoolInitialized.mockReturnValue({
      isPoolInitialized: false,
      isLoadingPoolInitialized: false,
    })

    const onClose = vi.fn()
    const onOpen = vi.fn()

    const { rerender } = render(
      <ChakraProvider>
        <PoolCreationModal isOpen={false} onClose={onClose} onOpen={onOpen} />
      </ChakraProvider>
    )

    // User opens the modal, starts seeding, and dismisses the modal before confirmation
    rerender(
      <ChakraProvider>
        <PoolCreationModal isOpen onClose={onClose} onOpen={onOpen} />
      </ChakraProvider>
    )

    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(mockResetPoolCreationForm).not.toHaveBeenCalled()

    rerender(
      <ChakraProvider>
        <PoolCreationModal isOpen={false} onClose={onClose} onOpen={onOpen} />
      </ChakraProvider>
    )

    // Seeding transaction confirms while the modal is closed
    mockUseIsPoolInitialized.mockReturnValue({
      isPoolInitialized: true,
      isLoadingPoolInitialized: false,
    })

    rerender(
      <ChakraProvider>
        <PoolCreationModal isOpen={false} onClose={onClose} onOpen={onOpen} />
      </ChakraProvider>
    )

    expect(onOpen).toHaveBeenCalledTimes(1)
    expect(mockResetTransactionSteps).not.toHaveBeenCalled()
    expect(mockResetPoolCreationForm).not.toHaveBeenCalled()

    // Once reopened, dismissing the success screen resets cleanly and does not reopen
    rerender(
      <ChakraProvider>
        <PoolCreationModal isOpen onClose={onClose} onOpen={onOpen} />
      </ChakraProvider>
    )

    fireEvent.click(screen.getByRole('button', { name: 'Close' }))

    rerender(
      <ChakraProvider>
        <PoolCreationModal isOpen={false} onClose={onClose} onOpen={onOpen} />
      </ChakraProvider>
    )

    expect(mockResetTransactionSteps).toHaveBeenCalledTimes(1)
    expect(mockResetPoolCreationForm).toHaveBeenCalledTimes(1)
    expect(onOpen).toHaveBeenCalledTimes(1)
  })

  it('reopens the modal instead of resetting when a pool deployed in this session initializes while closed', () => {
    mockState.poolAddress = undefined

    mockUseIsPoolInitialized.mockReturnValue({
      isPoolInitialized: false,
      isLoadingPoolInitialized: false,
    })

    const onClose = vi.fn()
    const onOpen = vi.fn()

    const { rerender } = render(
      <ChakraProvider>
        <PoolCreationModal isOpen={false} onClose={onClose} onOpen={onOpen} />
      </ChakraProvider>
    )

    // Pool is deployed and initialized during this session while the modal is closed
    mockState.poolAddress = POOL_ADDRESS

    mockUseIsPoolInitialized.mockReturnValue({
      isPoolInitialized: true,
      isLoadingPoolInitialized: false,
    })

    rerender(
      <ChakraProvider>
        <PoolCreationModal isOpen={false} onClose={onClose} onOpen={onOpen} />
      </ChakraProvider>
    )

    expect(onOpen).toHaveBeenCalledTimes(1)
    expect(mockResetTransactionSteps).not.toHaveBeenCalled()
    expect(mockResetPoolCreationForm).not.toHaveBeenCalled()
  })

  it('resets only once even if the modal closes before poolAddress clears', () => {
    mockUseIsPoolInitialized.mockReturnValue({ isPoolInitialized: true })
    const onClose = vi.fn()

    const { rerender } = render(
      <ChakraProvider>
        <PoolCreationModal isOpen onClose={onClose} onOpen={vi.fn()} />
      </ChakraProvider>
    )

    fireEvent.click(screen.getByRole('button', { name: 'Create another pool' }))

    rerender(
      <ChakraProvider>
        <PoolCreationModal isOpen={false} onClose={onClose} onOpen={vi.fn()} />
      </ChakraProvider>
    )

    expect(mockResetTransactionSteps).toHaveBeenCalledTimes(1)
    expect(mockResetPoolCreationForm).toHaveBeenCalledTimes(1)
  })

  it('does not reset a deployed but uninitialized pool when the modal is closed', () => {
    mockUseIsPoolInitialized.mockReturnValue({ isPoolInitialized: false })

    render(
      <ChakraProvider>
        <PoolCreationModal isOpen={false} onClose={vi.fn()} onOpen={vi.fn()} />
      </ChakraProvider>
    )

    expect(mockResetTransactionSteps).not.toHaveBeenCalled()
    expect(mockResetPoolCreationForm).not.toHaveBeenCalled()
  })
})

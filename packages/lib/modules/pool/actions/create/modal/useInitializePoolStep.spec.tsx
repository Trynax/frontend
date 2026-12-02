import { Permit2, PoolType } from '@frontier-fi/sdk'
import { ManagedResult } from '@repo/lib/modules/transactions/transaction-steps/lib'
import { Permit2SignatureContext } from '@repo/lib/modules/tokens/approvals/permit2/Permit2SignatureProvider'
import { SignatureState } from '@repo/lib/modules/web3/signatures/signature.helpers'
import { act, renderHook, waitFor } from '@testing-library/react'
import { createElement, ReactNode } from 'react'
import { Address, Hex } from 'viem'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { isStalePermit2Error, useInitializePoolStep } from './useInitializePoolStep'

const refetchIsPoolInitializedMock = vi.fn()
const useInitializePoolBuildCallMock = vi.fn()

let capturedOnTransactionChange: ((tx: ManagedResult) => void) | undefined

vi.mock('@repo/lib/modules/pool/queries/useIsPoolInitialized', () => ({
  useIsPoolInitialized: () => ({
    isPoolInitialized: false,
    refetchIsPoolInitialized: refetchIsPoolInitializedMock,
  }),
}))

vi.mock('@repo/lib/modules/pool/actions/initialize/useInitializePoolBuildCall', () => ({
  useInitializePoolBuildCall: (...args: unknown[]) => useInitializePoolBuildCallMock(...args),
}))

vi.mock('@repo/lib/modules/transactions/transaction-steps/TransactionButton', () => ({
  ManagedSendTransactionButton: (props: { onTransactionChange: (tx: ManagedResult) => void }) => {
    capturedOnTransactionChange = props.onTransactionChange
    return null
  },
}))

const POOL_ADDRESS = '0xabc9b3344ca6f000e106fe5fa3abe63ace6c995f' as Address
const TOKEN_A = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48' as Address

const INIT_INPUT = {
  chainId: 8453,
  minBptAmountOut: 0n,
  amountsIn: [{ address: TOKEN_A, decimals: 6, rawAmount: 1_000_000n }],
  wethIsEth: false,
}

const FAKE_PERMIT2 = { signature: '0xace923' as Hex } as unknown as Permit2

function makeErroredTransaction({
  simulationError,
  executionError,
  resultError,
}: {
  simulationError?: Error
  executionError?: Error
  resultError?: Error
}): ManagedResult {
  return {
    chainId: 8453,
    simulation: {
      isError: Boolean(simulationError),
      error: simulationError ?? null,
    },
    execution: {
      isError: Boolean(executionError),
      error: executionError ?? null,
    },
    result: {
      isSuccess: false,
      isError: Boolean(resultError),
      error: resultError ?? null,
    },
    isSafeTxLoading: false,
  } as unknown as ManagedResult
}

describe('isStalePermit2Error', () => {
  it('detects InvalidNonce, AllowanceExpired, and SignatureExpired selectors and names across nested causes', () => {
    expect(isStalePermit2Error(new Error('custom error 0x756688fe'))).toBe(true)
    expect(isStalePermit2Error({ cause: { shortMessage: 'Permit2: InvalidNonce()' } })).toBe(true)
    expect(isStalePermit2Error(new Error('execution reverted: 0xd81b2f2e'))).toBe(true)

    expect(
      isStalePermit2Error({ cause: { shortMessage: 'Permit2: AllowanceExpired(uint256)' } })
    ).toBe(true)

    expect(isStalePermit2Error(new Error('custom error 0xcd21db4f'))).toBe(true)

    expect(
      isStalePermit2Error({ cause: { shortMessage: 'Permit2: SignatureExpired(uint256)' } })
    ).toBe(true)

    expect(isStalePermit2Error(new Error('UserRejectedRequestError'))).toBe(false)
  })
})

describe('useInitializePoolStep error recovery', () => {
  const setPermit2SignatureMock = vi.fn()
  const setSignPermit2StateMock = vi.fn()

  function wrapper({ children }: { children: ReactNode }) {
    return createElement(
      Permit2SignatureContext.Provider,
      {
        value: {
          permit2Signature: FAKE_PERMIT2,
          setPermit2Signature: setPermit2SignatureMock,
          signPermit2State: SignatureState.Completed,
          setSignPermit2State: setSignPermit2StateMock,
        },
      },
      children
    )
  }

  beforeEach(() => {
    vi.clearAllMocks()
    capturedOnTransactionChange = undefined

    useInitializePoolBuildCallMock.mockReturnValue({
      data: {
        chainId: 8453,
        to: POOL_ADDRESS,
        data: '0x1234' as Hex,
        value: 0n,
      },
    })
  })

  it('refetches isPoolInitialized on error and leaves Permit2 untouched when pool is already initialized on-chain', async () => {
    refetchIsPoolInitializedMock.mockResolvedValueOnce({ data: true })

    const { result } = renderHook(
      () =>
        useInitializePoolStep({
          initPoolInput: INIT_INPUT,
          poolAddress: POOL_ADDRESS,
          poolType: PoolType.Stable,
        }),
      { wrapper }
    )

    // Render action element so ManagedSendTransactionButton captures onTransactionChange
    const element = result.current.renderAction() as {
      props: { onTransactionChange: (tx: ManagedResult) => void }
    }

    capturedOnTransactionChange = element.props.onTransactionChange

    act(() => {
      capturedOnTransactionChange?.(
        makeErroredTransaction({
          simulationError: new Error('Execution reverted: custom error 0x756688fe'),
        })
      )
    })

    await waitFor(() => expect(refetchIsPoolInitializedMock).toHaveBeenCalledTimes(1))

    expect(setPermit2SignatureMock).not.toHaveBeenCalled()
    expect(setSignPermit2StateMock).not.toHaveBeenCalled()
  })

  it('clears stale Permit2 signature on InvalidNonce when pool is still uninitialized', async () => {
    refetchIsPoolInitializedMock.mockResolvedValueOnce({ data: false })

    const { result } = renderHook(
      () =>
        useInitializePoolStep({
          initPoolInput: INIT_INPUT,
          poolAddress: POOL_ADDRESS,
          poolType: PoolType.Stable,
        }),
      { wrapper }
    )

    const element = result.current.renderAction() as {
      props: { onTransactionChange: (tx: ManagedResult) => void }
    }

    act(() => {
      element.props.onTransactionChange(
        makeErroredTransaction({
          simulationError: new Error('Execution reverted: custom error 0x756688fe'),
        })
      )
    })

    await waitFor(() => expect(setPermit2SignatureMock).toHaveBeenCalledWith(undefined))
    expect(setSignPermit2StateMock).toHaveBeenCalledWith(SignatureState.Ready)
  })

  it('clears expired Permit2 signature on AllowanceExpired pre-send error when pool is uninitialized', async () => {
    refetchIsPoolInitializedMock.mockResolvedValueOnce({ data: false })

    const { result } = renderHook(
      () =>
        useInitializePoolStep({
          initPoolInput: INIT_INPUT,
          poolAddress: POOL_ADDRESS,
          poolType: PoolType.Stable,
        }),
      { wrapper }
    )

    const element = result.current.renderAction() as {
      props: { onTransactionChange: (tx: ManagedResult) => void }
    }

    act(() => {
      element.props.onTransactionChange(
        makeErroredTransaction({
          executionError: new Error('Execution reverted: custom error 0xd81b2f2e'),
        })
      )
    })

    await waitFor(() => expect(setPermit2SignatureMock).toHaveBeenCalledWith(undefined))
    expect(setSignPermit2StateMock).toHaveBeenCalledWith(SignatureState.Ready)
  })

  it('preserves Permit2 signature when the user merely rejects the wallet prompt', async () => {
    refetchIsPoolInitializedMock.mockResolvedValueOnce({ data: false })

    const { result } = renderHook(
      () =>
        useInitializePoolStep({
          initPoolInput: INIT_INPUT,
          poolAddress: POOL_ADDRESS,
          poolType: PoolType.Stable,
        }),
      { wrapper }
    )

    const element = result.current.renderAction() as {
      props: { onTransactionChange: (tx: ManagedResult) => void }
    }

    act(() => {
      element.props.onTransactionChange(
        makeErroredTransaction({
          executionError: new Error('UserRejectedRequestError: User rejected the request'),
        })
      )
    })

    await waitFor(() => expect(refetchIsPoolInitializedMock).toHaveBeenCalledTimes(1))

    expect(setPermit2SignatureMock).not.toHaveBeenCalled()
    expect(setSignPermit2StateMock).not.toHaveBeenCalled()
  })

  it('clears consumed Permit2 signature in onSuccess', () => {
    const { result } = renderHook(
      () =>
        useInitializePoolStep({
          initPoolInput: INIT_INPUT,
          poolAddress: POOL_ADDRESS,
          poolType: PoolType.Stable,
        }),
      { wrapper }
    )

    act(() => {
      result.current.onSuccess?.()
    })

    expect(setPermit2SignatureMock).toHaveBeenCalledWith(undefined)
    expect(refetchIsPoolInitializedMock).toHaveBeenCalledTimes(1)
  })
})

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import { createElement, ReactNode } from 'react'
import { Address, Hex } from 'viem'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { isSmartContractBytecode, useContractWallet } from './useContractWallet'

const useUserAccountMock = vi.fn()
const usePublicClientMock = vi.fn()

vi.mock('../UserAccountProvider', () => ({ useUserAccount: () => useUserAccountMock() }))
vi.mock('wagmi', () => ({ usePublicClient: (args: unknown) => usePublicClientMock(args) }))

function createWrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })

  return function Wrapper({ children }: { children: ReactNode }) {
    return createElement(QueryClientProvider, { client }, children)
  }
}

describe('isSmartContractBytecode', () => {
  it('returns false for empty bytecode and EIP-7702 delegated EOAs', () => {
    expect(isSmartContractBytecode(undefined)).toBe(false)
    expect(isSmartContractBytecode('0x')).toBe(false)
    expect(isSmartContractBytecode(`0xef0100${'12'.repeat(20)}` as Hex)).toBe(false)
    expect(isSmartContractBytecode(`0xEF0100${'ab'.repeat(20)}` as Hex)).toBe(false)
  })

  it('returns true for smart contract wallets', () => {
    expect(isSmartContractBytecode('0x6080604052' as Hex)).toBe(true)
    expect(isSmartContractBytecode(`0xef0100${'12'.repeat(21)}` as Hex)).toBe(true)
  })
})

describe('useContractWallet', () => {
  const userAddress = '0x00000000000000000000000000000000000000aa' as Address

  beforeEach(() => {
    vi.clearAllMocks()

    useUserAccountMock.mockReturnValue({
      userAddress,
      chainId: 1,
      isConnected: true,
      isLoading: false,
    })
  })

  it('exposes isLoading while getCode is pending and resolves isContractWallet', async () => {
    let resolveCode!: (value: Hex) => void

    const getCode = vi.fn(
      () =>
        new Promise<Hex>(resolve => {
          resolveCode = resolve
        })
    )

    usePublicClientMock.mockReturnValue({ getCode })

    const { result } = renderHook(() => useContractWallet(8453), { wrapper: createWrapper() })

    expect(result.current).toEqual({ isContractWallet: false, isLoading: true, isError: false })
    expect(usePublicClientMock).toHaveBeenCalledWith({ chainId: 8453 })

    resolveCode('0x6080604052')

    await waitFor(() => expect(result.current.isLoading).toBe(false))
    expect(result.current).toEqual({ isContractWallet: true, isLoading: false, isError: false })
  })

  it('sets isError without falsely flagging isContractWallet when getCode fails', async () => {
    usePublicClientMock.mockReturnValue({
      getCode: vi.fn().mockRejectedValue(new Error('RPC timeout')),
    })

    const { result } = renderHook(() => useContractWallet(), { wrapper: createWrapper() })

    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(result.current).toEqual({ isContractWallet: false, isLoading: false, isError: true })
  })
})

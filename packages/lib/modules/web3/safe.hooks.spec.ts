import { renderHook } from '@testing-library/react'
import { Hex } from 'viem'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useTxHash } from './safe.hooks'

const useUserAccountMock = vi.fn()
const useSafeTxQueryMock = vi.fn()

vi.mock('./UserAccountProvider', () => ({ useUserAccount: () => useUserAccountMock() }))

vi.mock('../transactions/transaction-steps/safe/useSafeTxQuery', () => ({
  useSafeTxQuery: (params: unknown) => useSafeTxQueryMock(params),
}))

vi.mock('./wallet-connect/useWalletConnectMetadata', () => ({
  useWalletConnectMetadata: () => ({ isSafeAccountViaWalletConnect: false }),
}))

describe('useTxHash', () => {
  const validHash = `0x${'12'.repeat(32)}` as Hex

  beforeEach(() => {
    vi.clearAllMocks()
    useUserAccountMock.mockReturnValue({ connector: { id: 'injected' } })
    useSafeTxQueryMock.mockReturnValue({ isLoading: false, data: undefined, error: null })
  })

  it('passes through a 32-byte hash and flags non-32-byte wallet responses as external confirmation', () => {
    const { result: valid } = renderHook(() => useTxHash({ chainId: 1, wagmiTxHash: validHash }))

    expect(valid.current).toEqual({
      txHash: validHash,
      isSafeTxLoading: false,
      safeTxError: null,
      isPendingExternalConfirmation: false,
    })

    const sig65 = `0x${'ed'.repeat(65)}` as Hex
    const { result: external } = renderHook(() => useTxHash({ chainId: 1, wagmiTxHash: sig65 }))

    expect(external.current).toEqual({
      txHash: undefined,
      isSafeTxLoading: false,
      safeTxError: null,
      isPendingExternalConfirmation: true,
    })
  })

  it('uses the resolved Safe transaction hash inside Safe Apps', () => {
    const executedTxHash = `0x${'bb'.repeat(32)}` as Hex
    useUserAccountMock.mockReturnValue({ connector: { id: 'safe' } })
    useSafeTxQueryMock.mockReturnValue({ isLoading: false, data: executedTxHash, error: null })

    const { result } = renderHook(() => useTxHash({ chainId: 1, wagmiTxHash: validHash }))

    expect(result.current).toEqual({
      txHash: executedTxHash,
      isSafeTxLoading: false,
      safeTxError: null,
      isPendingExternalConfirmation: false,
    })
  })
})

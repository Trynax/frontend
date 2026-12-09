import { describe, expect, it, vi, beforeEach } from 'vitest'
import { testHook } from '@repo/lib/test/utils/custom-renderers'
import { useCreatePoolBuildCall } from './useCreatePoolBuildCall'
import { defaultTestUserAccount } from '@repo/test/anvil/anvil-setup'
import { waitFor } from '@testing-library/react'

vi.mock('@frontier-fi/sdk', async () => {
  const actual = await vi.importActual<typeof import('@frontier-fi/sdk')>('@frontier-fi/sdk')
  return {
    ...actual,
    CreatePool: vi.fn().mockImplementation(function () {
      return { buildCall: vi.fn() }
    }),
  }
})

vi.mock('wagmi', async () => {
  const actual = await vi.importActual<typeof import('wagmi')>('wagmi')
  return {
    ...actual,
    useBlockNumber: vi.fn(),
  }
})

vi.mock('@repo/lib/modules/web3/UserAccountProvider', async () => {
  const actual = await vi.importActual<typeof import('@repo/lib/modules/web3/UserAccountProvider')>(
    '@repo/lib/modules/web3/UserAccountProvider'
  )

  return {
    ...actual,
    useUserAccount: vi.fn(),
  }
})

describe('useCreatePoolBuildCall', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  const v3Input = { protocolVersion: 3 as const, chainId: 1 }

  async function setupV3Mocks() {
    const { CreatePool } = await import('@frontier-fi/sdk')
    const { useUserAccount } = await import('@repo/lib/modules/web3/UserAccountProvider')
    const { useBlockNumber } = await import('wagmi')

    const mockBuildCall = {
      callData: '0xabcdef',
      to: '0x1234567890123456789012345678901234567890',
    }

    const mockInstance = { buildCall: vi.fn().mockReturnValue(mockBuildCall) }

    ;(CreatePool as ReturnType<typeof vi.fn>).mockImplementation(function () {
      return mockInstance
    })

    ;(useUserAccount as ReturnType<typeof vi.fn>).mockReturnValue({
      userAddress: defaultTestUserAccount,
      isConnected: true,
    })

    ;(useBlockNumber as ReturnType<typeof vi.fn>).mockReturnValue({ data: 12345n })

    return { mockInstance, mockBuildCall }
  }

  it('builds v3 pool call via CreatePool SDK', async () => {
    const { mockInstance, mockBuildCall } = await setupV3Mocks()

    const { result } = testHook(() =>
      useCreatePoolBuildCall({
        createPoolInput: v3Input as any,
        enabled: true,
      })
    )

    await waitFor(() => expect(result.current.isLoading).toBeFalsy())

    expect(mockInstance.buildCall).toHaveBeenCalledWith(v3Input)

    expect(result.current.data).toEqual({
      chainId: 1,
      account: defaultTestUserAccount,
      data: mockBuildCall.callData,
      to: mockBuildCall.to,
    })
  })

  it('does not execute query when disabled', async () => {
    const { CreatePool } = await import('@frontier-fi/sdk')

    const mockInstance = { buildCall: vi.fn() }

    ;(CreatePool as ReturnType<typeof vi.fn>).mockImplementation(function () {
      return mockInstance
    })

    const { useUserAccount } = await import('@repo/lib/modules/web3/UserAccountProvider')

    ;(useUserAccount as ReturnType<typeof vi.fn>).mockReturnValue({
      userAddress: defaultTestUserAccount,
      isConnected: true,
    })

    const { useBlockNumber } = await import('wagmi')

    ;(useBlockNumber as ReturnType<typeof vi.fn>).mockReturnValue({ data: 100n })

    testHook(() =>
      useCreatePoolBuildCall({
        createPoolInput: v3Input as any,
        enabled: false,
      })
    )

    expect(mockInstance.buildCall).not.toHaveBeenCalled()
  })

  it('returns error for unsupported protocol version', async () => {
    const { useUserAccount } = await import('@repo/lib/modules/web3/UserAccountProvider')

    ;(useUserAccount as ReturnType<typeof vi.fn>).mockReturnValue({
      userAddress: defaultTestUserAccount,
      isConnected: true,
    })

    const { useBlockNumber } = await import('wagmi')

    ;(useBlockNumber as ReturnType<typeof vi.fn>).mockReturnValue({ data: 100n })

    const { result } = testHook(() =>
      useCreatePoolBuildCall({
        createPoolInput: { protocolVersion: 2, chainId: 1 } as any,
        enabled: true,
      })
    )

    await waitFor(() => expect(result.current.isError).toBeTruthy())

    expect(result.current.error?.message).toBe(
      'Unsupported protocol version for create pool build call'
    )
  })
})

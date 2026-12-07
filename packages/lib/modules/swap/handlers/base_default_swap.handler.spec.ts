import { describe, expect, it, vi, beforeEach } from 'vitest'
import { ApolloClient } from '@apollo/client'
import type { Permit2 } from '@frontier-fi/sdk'
import { GqlChainValues } from '@repo/lib/shared/services/api/graphql-enums'
import { DefaultSwapHandler } from './DefaultSwap.handler'
import {
  TEST_ADDRESSES,
  createMockSdkSimulateSwapResponse,
  createSdkBuildSwapInputs,
} from '@repo/lib/test/utils/swap-test-utils'

vi.mock('@repo/lib/config/app.config', () => {
  const mockNetworkConfig = {
    chainId: 1,
    chain: GqlChainValues.Mainnet,
    tokens: {
      addresses: {
        wNativeAsset: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
        auraBal: '0x616e8bfa43f920657b3497dbf40d6b1a02d4608d',
        bal: '0xba100000625a3754423978a60c9317c58a424e3d',
      },
      nativeAsset: {
        address: '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
      },
      supportedWrappers: [],
    },
    contracts: {
      balancer: {
        router: '0xAE563E3f82195219505E2F33BenchRouter000000',
      },
    },
  }

  return {
    getNetworkConfig: vi.fn(() => mockNetworkConfig),
    getChainId: vi.fn(() => 1),
    getNativeAssetAddress: vi.fn(() => '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee'),
    getWrappedNativeAssetAddress: vi.fn(() => '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2'),
  }
})

vi.mock('@repo/lib/modules/tokens/token.helpers', () => ({
  isNativeAsset: vi.fn((token: string) => {
    if (!token) return false
    return token.toLowerCase() === '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee'
  }),
  isWrappedNativeAsset: vi.fn((token: string) => {
    if (!token) return false
    return token.toLowerCase() === '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2'.toLowerCase()
  }),
  isSameAddress: vi.fn((a?: string, b?: string) => {
    if (!a || !b) return false
    return a.toLowerCase() === b.toLowerCase()
  }),
}))

vi.mock('@repo/lib/shared/utils/addresses', () => ({
  isSameAddress: vi.fn((a?: string, b?: string) => {
    if (!a || !b) return false
    return a.toLowerCase() === b.toLowerCase()
  }),
  sameAddresses: vi.fn((a1: string[], a2: string[]) => {
    return (
      a1.every((addr1: string) =>
        a2.some((addr2: string) => addr1.toLowerCase() === addr2.toLowerCase())
      ) &&
      a2.every((addr2: string) =>
        a1.some((addr1: string) => addr1.toLowerCase() === addr2.toLowerCase())
      )
    )
  }),
}))

vi.mock('@repo/lib/shared/utils/numbers', () => ({
  bn: vi.fn((val: string | number) => ({
    toString: () => String(val),
    times: (n: number) => ({
      toString: () => String(Number(val) * n),
      div: (n: number | string) => ({
        toString: () => String((Number(val) / (typeof n === 'string' ? Number(n) : n)).toFixed(18)),
      }),
    }),
    div: (n: number | string) => ({
      toString: () => String(Number(val) / (typeof n === 'string' ? Number(n) : n)),
    }),
  })),
}))

vi.mock('@frontier-fi/sdk', () => ({
  Slippage: {
    fromPercentage: vi.fn((pct: string) => ({ value: Number(pct) / 100 })),
  },
  SwapKind: {
    GivenIn: 'GIVEN_IN',
    GivenOut: 'GIVEN_OUT',
  },
  Swap: vi.fn().mockImplementation(function () {
    return {
      buildCall: vi.fn().mockReturnValue({
        callData: '0xdefault_tx_data',
        value: BigInt(0),
        to: TEST_ADDRESSES.router,
      }),
      buildCallWithPermit2: vi.fn().mockReturnValue({
        callData: '0xpermit2_tx_data',
        value: BigInt(0),
        to: TEST_ADDRESSES.router,
      }),
    }
  }),
  Path: vi.fn(),
  TokenAmount: vi.fn(),
}))

vi.mock('@repo/lib/shared/services/viem/viem.client', () => ({
  getViemClient: vi.fn(() => ({
    readContract: vi.fn(),
  })),
}))

vi.mock('@repo/lib/modules/web3/transports', () => ({
  getRpcUrl: vi.fn(() => 'https://mainnet.infura.io/v3/test'),
  withSdkRpcFallback: vi.fn((_chainId: number, fn: (rpcUrl: string) => unknown) =>
    fn('https://mainnet.infura.io/v3/test')
  ),
}))

describe('DefaultSwapHandler', () => {
  let handler: DefaultSwapHandler

  beforeEach(() => {
    handler = new DefaultSwapHandler({
      query: vi.fn().mockResolvedValue({
        data: {
          swaps: {
            protocolVersion: 3,
            routes: [{ hops: [] }],
            paths: [],
          },
        },
      }),
      clearStore: vi.fn(),
    } as unknown as ApolloClient)
  })

  describe('name', () => {
    it('sets the handler name', () => {
      expect(handler.name).toBe('DefaultSwapHandler')
    })
  })

  describe('build', () => {
    it('builds a V3 swap transaction without permit2', () => {
      const v3Inputs = createSdkBuildSwapInputs({ protocolVersion: 3 })

      const tx = handler.build(v3Inputs)

      expect(tx.account).toBe(v3Inputs.account)
      expect(tx.chainId).toBe(1)
      expect(tx.to).toBe(TEST_ADDRESSES.router)
      expect(tx.data).toBe('0xdefault_tx_data')
    })

    it('calls buildCallWithPermit2 for V3 swaps with permit2', () => {
      const { mockBuildCallWithPermit2, simulateResponse } = createMockSdkSimulateSwapResponse({
        protocolVersion: 3,
      })

      const mockPermit2: Permit2 = {
        batch: {
          details: [
            {
              token: TEST_ADDRESSES.weth,
              amount: BigInt(1e18),
              expiration: Math.floor(Date.now() / 1000) + 3600,
              nonce: 0,
            },
          ],
          spender: TEST_ADDRESSES.router,
          sigDeadline: BigInt(Number.MAX_SAFE_INTEGER),
        },
        signature: '0x',
      }

      const v3WithPermit2 = createSdkBuildSwapInputs({
        simulateResponse,
        permit2: mockPermit2,
      })

      const tx = handler.build(v3WithPermit2)

      expect(tx.to).toBe(TEST_ADDRESSES.router)
      expect(tx.data).toBe('0xpermit2_tx_data')

      expect(mockBuildCallWithPermit2).toHaveBeenCalledWith(
        expect.objectContaining({
          slippage: expect.anything(),
          deadline: expect.any(BigInt),
          wethIsEth: false,
          queryOutput: expect.anything(),
        }),
        mockPermit2
      )

      const buildCallArgs = mockBuildCallWithPermit2.mock.calls[0]?.[0]
      expect(buildCallArgs?.deadline).toBeGreaterThan(0n)
      expect(buildCallArgs?.deadline).toBeLessThan(BigInt(Number.MAX_SAFE_INTEGER))
    })

    it('uses a 24-hour deadline when building for a Safe account', () => {
      const { mockBuildCall, simulateResponse } = createMockSdkSimulateSwapResponse({
        protocolVersion: 3,
      })

      const baseInputs = createSdkBuildSwapInputs({ simulateResponse })

      handler.build({ ...baseInputs, isSafeAccount: false })
      handler.build({ ...baseInputs, isSafeAccount: true })

      const eoaDeadline = mockBuildCall.mock.calls[0]?.[0]?.deadline as bigint
      const safeDeadline = mockBuildCall.mock.calls[1]?.[0]?.deadline as bigint
      expect(safeDeadline - eoaDeadline).toBeGreaterThanOrEqual(85195n)
      expect(safeDeadline - eoaDeadline).toBeLessThanOrEqual(85205n)
    })
  })
})

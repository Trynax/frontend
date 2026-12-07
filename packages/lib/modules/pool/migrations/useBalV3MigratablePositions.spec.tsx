import { renderHook, waitFor } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { PropsWithChildren } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GqlChainValues } from '@repo/lib/shared/services/api/graphql-enums'
import { mswServer } from '@repo/lib/test/msw/server'
import { testHook } from '@repo/lib/test/utils/custom-renderers'
import { BALANCER_V2_CONTRACTS, isBalV2SupportedChain } from './balv2.constants'
import { BALANCER_V3_CONTRACTS, isBalV3SupportedChain } from './balv3.constants'
import {
  BALV3_MIGRATION_FALLBACKS,
  getPoolMigrations,
  hasCompatibleMigrationTokenOverlap,
  OnChainMulticallClient,
  parseCompactMigrationItem,
  parseCompactPoolRef,
  PoolMigration,
  resetPoolMigrationsCacheForTests,
} from './getPoolMigrations'
import { PoolMigrationsProvider, usePoolMigrations } from './PoolMigrationsProvider'
import {
  canRedeemAaveStakeWithoutWaiting,
  isAaveCooldownWindowActive,
  useBalV3MigratablePositions,
} from './useBalV3MigratablePositions'

const { useUserAccountMock, useReadContractsMock, useTokensMock, usdValueForTokenAddressMock } =
  vi.hoisted(() => ({
    useUserAccountMock: vi.fn(),
    useReadContractsMock: vi.fn(),
    useTokensMock: vi.fn(),
    usdValueForTokenAddressMock: vi.fn(),
  }))

vi.mock('wagmi', async importOriginal => {
  const actual = await importOriginal<typeof import('wagmi')>()

  return {
    ...actual,
    useReadContracts: useReadContractsMock,
  }
})

vi.mock('@repo/lib/modules/web3/UserAccountProvider', async importOriginal => {
  const actual = await importOriginal<typeof import('@repo/lib/modules/web3/UserAccountProvider')>()

  return {
    ...actual,
    useUserAccount: useUserAccountMock,
  }
})

vi.mock('@repo/lib/modules/tokens/TokensProvider', async importOriginal => {
  const actual = await importOriginal<typeof import('@repo/lib/modules/tokens/TokensProvider')>()

  return {
    ...actual,
    useTokens: useTokensMock,
  }
})

const USER_ADDRESS = '0x1234567890123456789012345678901234567890' as const

const MIGRATIONS_URL =
  'https://raw.githubusercontent.com/frontier-fi/metadata/main/pools/migration.json'

const MAINNET_RETH_WAETHWETH: PoolMigration = {
  old: {
    protocol: 3,
    chainId: 1,
    id: '0x1ea5870f7c037930ce1d5d8d9317c670e89e13e3',
    name: 'rETH-waEthWETH',
    symbol: 'rETH-waEthWETH',
    type: 'STABLE',
    gaugeAddress: '0x62a66eb9abf7a788f48d0ce7c0c065df9e09da19',
    tokens: [
      {
        index: 0,
        address: '0x0bfc9d54fc184518a81162f8fb99c2eaca081202',
        symbol: 'waEthWETH',
        decimals: 18,
        isErc4626: true,
        unwrapOnExit: false,
        underlyingToken: {
          address: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2',
          symbol: 'WETH',
          decimals: 18,
        },
      },
      {
        index: 1,
        address: '0xae78736cd615f374d3085123a210448e74fc6393',
        symbol: 'rETH',
        decimals: 18,
        isErc4626: false,
      },
    ],
  },
  new: {
    protocol: 3,
    chainId: 1,
    id: '0x0a22eae1008c218d22c27a00b6f712483e32229a',
  },
}

const SURGE_TETH_WSTETH: PoolMigration = {
  old: {
    protocol: 3,
    chainId: 1,
    id: '0x9ed5175aecb6653c1bdaa19793c16fd74fbeeb37',
    name: 'Surge tETH-Lido wstETH',
    symbol: 'Surge tETH-Lido wstETH',
    type: 'STABLE',
    gaugeAddress: '0xd5a0eb558d62780b10ecc202d0049b89f6145073',
    tokens: [
      {
        index: 0,
        address: '0x775f661b0bd1739349b9a2a3ef60be277c5d2d29',
        symbol: 'waEthLidowstETH',
        decimals: 18,
        isErc4626: true,
        unwrapOnExit: true,
        underlyingToken: {
          address: '0x7f39c581f595b53c5cb19bd0b3f8da6c935e2ca0',
          symbol: 'wstETH',
          decimals: 18,
        },
      },
      {
        index: 1,
        address: '0xd11c452fc99cf405034ee446803b6f6c1f6d5ed8',
        symbol: 'tETH',
        decimals: 18,
        isErc4626: true,
        unwrapOnExit: false,
      },
    ],
  },
  new: {
    protocol: 3,
    chainId: 1,
    id: '0x2222222222222222222222222222222222222222',
  },
}

const OSETH_WAWETH: PoolMigration = {
  old: {
    protocol: 3,
    chainId: 1,
    id: '0x57c23c58b1d8c3292c15becf07c62c5c52457a42',
    name: 'osETH-waWETH',
    symbol: 'osETH-waWETH',
    type: 'STABLE',
    gaugeAddress: '0x70a1c01902dab7a45dca1098ca76a8314dd8adba',
    tokens: [
      {
        index: 0,
        address: '0x0bfc9d54fc184518a81162f8fb99c2eaca081202',
        symbol: 'waEthWETH',
        decimals: 18,
        isErc4626: true,
        unwrapOnExit: false,
        underlyingToken: {
          address: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2',
          symbol: 'WETH',
          decimals: 18,
        },
      },
      {
        index: 1,
        address: '0xf1c9acdc66974dfb6decb12aa385b9cd01190e38',
        symbol: 'osETH',
        decimals: 18,
      },
    ],
  },
  new: {
    protocol: 3,
    chainId: 1,
    id: '0x3333333333333333333333333333333333333333',
  },
}

const PRL_WETH_80_20: PoolMigration = {
  old: {
    protocol: 3,
    chainId: 1,
    id: '0x1846c6cbe0d433e152fa358e5ff27968e18bce7c',
    name: '80PRL-20WETH',
    symbol: '80PRL-20WETH',
    type: 'WEIGHTED',
    gaugeAddress: '0x30fb447441195a5b72a382ef14c5865c0fc1a9aa',
    tokens: [
      {
        index: 0,
        address: '0x6c0aeceedc55c9d55d8b99216a670d85330941c3',
        symbol: 'PRL',
        decimals: 18,
      },
      {
        index: 1,
        address: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2',
        symbol: 'WETH',
        decimals: 18,
      },
    ],
  },
  new: {
    protocol: 3,
    chainId: 1,
    id: '0x4444444444444444444444444444444444444444',
  },
}

const BASE_NO_GAUGE_POOL: PoolMigration = {
  old: {
    protocol: 3,
    chainId: 8453,
    id: '0xb7b8b3afc010169779c5c2385ec0eb0477fe3347',
    name: 'Balancer rETH-Aave wETH',
    symbol: 'rETH-waBasWETH',
    type: 'STABLE',
    tokens: [
      {
        index: 0,
        address: '0xb6fe221fe9eef5aba221c348ba20a1bf5e73624c',
        symbol: 'rETH',
        decimals: 18,
      },
      {
        index: 1,
        address: '0xe298b938631f750dd409fb18227c4a23dcdaab9b',
        symbol: 'waBasWETH',
        decimals: 18,
        isErc4626: true,
        underlyingToken: {
          address: '0x4200000000000000000000000000000000000006',
          symbol: 'WETH',
          decimals: 18,
        },
      },
    ],
  },
  new: {
    protocol: 3,
    chainId: 8453,
    id: '0x9999999999999999999999999999999999999999',
  },
}

describe('BALANCER_V3_CONTRACTS & isBalV3SupportedChain', () => {
  it('exposes verified Balancer V3 addresses for Mainnet, Base, and Monad', () => {
    expect(isBalV3SupportedChain(1)).toBe(true)
    expect(isBalV3SupportedChain(8453)).toBe(true)
    expect(isBalV3SupportedChain(143)).toBe(true)
    expect(isBalV3SupportedChain(11155111)).toBe(false)
    expect(isBalV3SupportedChain(42161)).toBe(false)

    expect(BALANCER_V3_CONTRACTS[1]).toEqual({
      vault: '0xbA1333333333a1BA1108E8412f11850A5C319bA9',
      router: '0xAE563E3f8219521950555F5962419C8919758Ea2',
      compositeLiquidityRouter: '0xb21A277466e7dB6934556a1Ce12eb3F032815c8A',
      permit2: '0x000000000022D473030F116dDEE9F6B43aC78BA3',
    })

    expect(BALANCER_V3_CONTRACTS[8453]).toEqual({
      vault: '0xbA1333333333a1BA1108E8412f11850A5C319bA9',
      router: '0x3f170631ed9821Ca51A59D996aB095162438DC10',
      compositeLiquidityRouter: '0x9dA18982a33FD0c7051B19F0d7C76F2d5E7e017c',
      permit2: '0x000000000022D473030F116dDEE9F6B43aC78BA3',
    })

    expect(BALANCER_V3_CONTRACTS[143]).toEqual({
      vault: '0xbA1333333333a1BA1108E8412f11850A5C319bA9',
      router: '0x9dA18982a33FD0c7051B19F0d7C76F2d5E7e017c',
      compositeLiquidityRouter: '0x3f170631ed9821Ca51A59D996aB095162438DC10',
      permit2: '0x000000000022D473030F116dDEE9F6B43aC78BA3',
    })
  })
})

describe('getPoolMigrations', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('returns BALV3_MIGRATION_FALLBACKS when fetched JSON is empty and NEXT_PUBLIC_MIGRATIONS_FALLBACK is true', async () => {
    vi.stubEnv('NEXT_PUBLIC_MIGRATIONS_FALLBACK', 'true')
    mswServer.use(http.get(MIGRATIONS_URL, () => HttpResponse.json([])))

    const migrations = await getPoolMigrations()

    expect(migrations).toEqual(BALV3_MIGRATION_FALLBACKS)
    expect(migrations[0]?.old.id).toBe('0x85b2b559bc2d21104c4defdd6efca8a20343361d')
    expect(migrations[0]?.old.isPaused).toBe(true)
    expect(migrations[0]?.old.isInRecoveryMode).toBe(true)
    expect(migrations[0]?.new.id).toBe('0x0a22eae1008c218d22c27a00b6f712483e32229a')
    expect(migrations[1]?.old.chainId).toBe(143)
    expect(migrations[1]?.old.id).toBe('0x2daa146dfb7eaef0038f9f15b2ec1e4de003f72b')
    expect(migrations[1]?.new.chainId).toBe(143)
    expect(migrations[1]?.new.id).toBe('0xdcf3c45696cc9e81ecc48330f7f0e764dae27c44')
  })

  it('returns empty array when fetched JSON is empty and fallback flag is disabled', async () => {
    vi.stubEnv('NEXT_PUBLIC_MIGRATIONS_FALLBACK', 'false')
    mswServer.use(http.get(MIGRATIONS_URL, () => HttpResponse.json([])))

    const migrations = await getPoolMigrations()

    expect(migrations).toEqual([])
  })

  it('prefers fetched migrations over fallback when remote JSON is non-empty', async () => {
    vi.stubEnv('NEXT_PUBLIC_MIGRATIONS_FALLBACK', 'true')
    mswServer.use(http.get(MIGRATIONS_URL, () => HttpResponse.json([SURGE_TETH_WSTETH])))

    const migrations = await getPoolMigrations()

    expect(migrations).toEqual([SURGE_TETH_WSTETH])
  })

  it('parses compact chain/v3/address refs and compact objects with checksummed or /pools/-prefixed paths', () => {
    expect(parseCompactPoolRef('base/v3/0x2be9d6899432e988a8b71eb80ee29a49521e2cba')).toEqual({
      protocol: 3,
      gqlChain: GqlChainValues.Base,
      chainId: 8453,
      id: '0x2be9d6899432e988a8b71eb80ee29a49521e2cba',
    })

    expect(parseCompactPoolRef('base/v3/0xc1D4D6608D346a3aCBF1614881A8C11564143970')).toEqual({
      protocol: 3,
      gqlChain: GqlChainValues.Base,
      chainId: 8453,
      id: '0xc1d4d6608d346a3acbf1614881a8c11564143970',
    })

    expect(
      parseCompactPoolRef('/pools/ethereum/v3/0x85b2b559bc2d21104c4defdd6efca8a20343361d')
    ).toEqual({
      protocol: 3,
      gqlChain: GqlChainValues.Mainnet,
      chainId: 1,
      id: '0x85b2b559bc2d21104c4defdd6efca8a20343361d',
    })

    expect(
      parseCompactMigrationItem({
        old: 'base/v3/0x2be9d6899432e988a8b71eb80ee29a49521e2cba',
        new: 'base/v3/0xc1D4D6608D346a3aCBF1614881A8C11564143970',
      })
    ).toEqual({
      old: {
        protocol: 3,
        gqlChain: GqlChainValues.Base,
        chainId: 8453,
        id: '0x2be9d6899432e988a8b71eb80ee29a49521e2cba',
      },
      new: {
        protocol: 3,
        gqlChain: GqlChainValues.Base,
        chainId: 8453,
        id: '0xc1d4d6608d346a3acbf1614881a8c11564143970',
      },
    })

    expect(parseCompactPoolRef('base/v2/0x2be9d6899432e988a8b71eb80ee29a49521e2cba')).toEqual({
      protocol: 2,
      gqlChain: GqlChainValues.Base,
      chainId: 8453,
      id: '0x2be9d6899432e988a8b71eb80ee29a49521e2cba',
    })

    expect(
      parseCompactPoolRef('monad/v2/0x2be9d6899432e988a8b71eb80ee29a49521e2cba')
    ).toBeUndefined()

    expect(isBalV2SupportedChain(1)).toBe(true)
    expect(isBalV2SupportedChain(8453)).toBe(true)
    expect(isBalV2SupportedChain(143)).toBe(false)
  })

  function createMockOnChainClients(
    handlersByChain: Record<
      number,
      (call: {
        address: string
        functionName: string
        args?: readonly unknown[]
      }) => { status: 'success'; result: unknown } | { status: 'failure'; error: Error }
    >
  ): (chainId: number) => OnChainMulticallClient | undefined {
    return (chainId: number) => {
      const handler = handlersByChain[chainId]
      if (!handler) return undefined

      return {
        multicall: async ({ contracts }) =>
          contracts.map(contract =>
            handler({
              address: contract.address.toLowerCase(),
              functionName: contract.functionName,
              args: contract.args,
            })
          ),
      }
    }
  }

  it('hydrates V3 and V2 compact mappings via on-chain RPC + Frontier GraphQL without calling api-v3.balancer.fi', async () => {
    const frontierApiUrl = process.env.NEXT_PUBLIC_API_URL || 'https://api.frontier.fi/graphql'
    const balancerApiSpy = vi.fn()

    const v3BasePool = '0x2be9d6899432e988a8b71eb80ee29a49521e2cba'
    const v3MonadPool = '0x2daa146dfb7eaef0038f9f15b2ec1e4de003f72b'
    const v2WeightedV1Pool = '0x96646936b91d6b9d7d0c47c496afbf3d6ec7b6f8'
    const v2ComposablePool = '0x8353157092ed8be69a9df8f95af097bbf33cb2af'

    const v2WeightedPoolId =
      '0x96646936b91d6b9d7d0c47c496afbf3d6ec7b6f8000200000000000000000019' as const

    const v2ComposablePoolId =
      '0x8353157092ed8be69a9df8f95af097bbf33cb2af0000000000000000000005d9' as const

    const zeroAddr = '0x0000000000000000000000000000000000000000'

    const tokenMeta: Record<string, { symbol: string; decimals: number; bufferAsset?: string }> = {
      // Base V3 tokens
      '0x0830820d1a9aa1554364752d6d8f55c836871b74': {
        symbol: 'waBaswstETH',
        decimals: 18,
        bufferAsset: '0xc1cba3fcea344f92d9239c08c0568f6f2f0ee452',
      },
      '0xc1cba3fcea344f92d9239c08c0568f6f2f0ee452': { symbol: 'wstETH', decimals: 18 },
      '0xd09acb80c1e8f2291862c4978a008791c9167003': {
        symbol: 'tETH',
        decimals: 18,
        bufferAsset: zeroAddr, // non-buffered ERC-4626 must stay isErc4626: false
      },
      // Monad V3 tokens
      '0x4e8aaecce10ad9394e96fe5f2bd4e587a7b04298': {
        symbol: 'wnUSDT0',
        decimals: 6,
        bufferAsset: '0xe7cd86e13ac4309349f30b3435a9d337750fc82d',
      },
      '0xe7cd86e13ac4309349f30b3435a9d337750fc82d': { symbol: 'USDT0', decimals: 6 },
      '0x82c370ba90e38ef6acd8b1b078d34fd86fc6bac9': {
        symbol: 'wnAUSD',
        decimals: 6,
        bufferAsset: '0x00000000efe302beaa2b3e6e1b18d08d69a9012a',
      },
      '0x00000000efe302beaa2b3e6e1b18d08d69a9012a': { symbol: 'AUSD', decimals: 6 },
      '0x8d5c2df3eef09088fcccf3376d8ecd0dd505f642': {
        symbol: 'wnUSDC',
        decimals: 6,
        bufferAsset: '0x754704bc059f8c67012fed69bc8a327a5aafb603',
      },
      '0x754704bc059f8c67012fed69bc8a327a5aafb603': { symbol: 'USDC', decimals: 6 },
      // Mainnet V2 tokens
      '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48': { symbol: 'USDC', decimals: 6 },
      '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2': { symbol: 'WETH', decimals: 18 },
      '0x40d16fc0246ad3160ccc09b8d0d3a2cd28ae6c2f': { symbol: 'GHO', decimals: 18 },
      '0xdac17f958d2ee523a2206206994597c13d831ec7': { symbol: 'USDT', decimals: 6 },
    }

    const ok = (result: unknown) => ({ status: 'success' as const, result })
    const fail = (msg = 'revert') => ({ status: 'failure' as const, error: new Error(msg) })

    const getClient = createMockOnChainClients({
      8453: ({ address, functionName, args }) => {
        if (address === v3BasePool && functionName === 'name') return ok('tETH waBaswstETH')
        if (address === v3BasePool && functionName === 'symbol') return ok('tETH-waBaswstETH')

        if (functionName === 'getPoolTokenInfo') {
          return ok([
            [
              '0x0830820d1a9aa1554364752d6d8f55c836871b74',
              '0xd09acb80c1e8f2291862c4978a008791c9167003',
            ],
            [],
            [],
            [],
          ])
        }

        if (functionName === 'isVaultPaused') return ok(false)
        if (functionName === 'isPoolPaused') return ok(false)
        if (functionName === 'isPoolInRecoveryMode') return ok(false)

        if (functionName === 'getBufferAsset') {
          const t = String(args?.[0] ?? '').toLowerCase()
          return ok(tokenMeta[t]?.bufferAsset ?? zeroAddr)
        }

        if (functionName === 'symbol' && tokenMeta[address]) return ok(tokenMeta[address]!.symbol)

        if (functionName === 'decimals' && tokenMeta[address]) {
          return ok(tokenMeta[address]!.decimals)
        }

        return fail()
      },
      143: ({ address, functionName, args }) => {
        if (address === v3MonadPool && functionName === 'name') {
          return ok('wnAUSD / wnUSDC / wnUSDT0')
        }

        if (address === v3MonadPool && functionName === 'symbol') {
          return ok('wnAUSD-wnUSDC-wnUSDT0')
        }

        if (functionName === 'getPoolTokenInfo') {
          return ok([
            [
              '0x4e8aaecce10ad9394e96fe5f2bd4e587a7b04298',
              '0x82c370ba90e38ef6acd8b1b078d34fd86fc6bac9',
              '0x8d5c2df3eef09088fcccf3376d8ecd0dd505f642',
            ],
            [],
            [],
            [],
          ])
        }

        if (functionName === 'isVaultPaused') return ok(false)
        if (functionName === 'isPoolPaused') return ok(false)
        if (functionName === 'isPoolInRecoveryMode') return ok(false)

        if (functionName === 'getBufferAsset') {
          const t = String(args?.[0] ?? '').toLowerCase()
          return ok(tokenMeta[t]?.bufferAsset ?? zeroAddr)
        }

        if (functionName === 'symbol' && tokenMeta[address]) return ok(tokenMeta[address]!.symbol)

        if (functionName === 'decimals' && tokenMeta[address]) {
          return ok(tokenMeta[address]!.decimals)
        }

        return fail()
      },
      1: ({ address, functionName, args }) => {
        if (address === v2WeightedV1Pool) {
          if (functionName === 'name') return ok('Balancer 50 USDC 50 WETH')
          if (functionName === 'symbol') return ok('B-50USDC-50WETH')
          if (functionName === 'getPoolId') return ok(v2WeightedPoolId)
          if (functionName === 'getPausedState') return ok([false, 0n, 0n])
          if (functionName === 'inRecoveryMode') return fail('Weighted V1 lacks inRecoveryMode')
        }

        if (address === v2ComposablePool) {
          if (functionName === 'name') return ok('Balancer GHO/USDT/USDC')
          if (functionName === 'symbol') return ok('GHO/USDT/USDC')
          if (functionName === 'getPoolId') return ok(v2ComposablePoolId)
          if (functionName === 'getPausedState') return ok([false, 0n, 0n])
          if (functionName === 'inRecoveryMode') return ok(true)
        }

        if (functionName === 'getPoolGauge') {
          const p = String(args?.[0] ?? '').toLowerCase()
          if (p === v2WeightedV1Pool) return ok('0x9ab7b0c720b4c14e94a4b38896c79a416b793888')
          return ok(zeroAddr)
        }

        if (functionName === 'getPoolTokens') {
          const pid = String(args?.[0] ?? '').toLowerCase()

          if (pid === v2WeightedPoolId) {
            return ok([
              [
                '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
                '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2',
              ],
              [100n, 200n],
              1n,
            ])
          }

          if (pid === v2ComposablePoolId) {
            return ok([
              [
                '0x40d16fc0246ad3160ccc09b8d0d3a2cd28ae6c2f',
                v2ComposablePool,
                '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
                '0xdac17f958d2ee523a2206206994597c13d831ec7',
              ],
              [100n, 999n, 200n, 300n],
              1n,
            ])
          }
        }

        if (functionName === 'symbol' && tokenMeta[address]) return ok(tokenMeta[address]!.symbol)

        if (functionName === 'decimals' && tokenMeta[address]) {
          return ok(tokenMeta[address]!.decimals)
        }

        return fail()
      },
    })

    mswServer.use(
      http.get(MIGRATIONS_URL, () =>
        HttpResponse.json([
          {
            old: `base/v3/${v3BasePool}`,
            new: 'base/v3/0xc1D4D6608D346a3aCBF1614881A8C11564143970',
            gauges: ['0x5b0ceddf480846b123a61732297aaa2e4388e93e'],
          },
          {
            old: `monad/v3/${v3MonadPool}`,
            new: 'monad/v3/0xdcf3c45696cc9e81ecc48330f7f0e764dae27c44',
          },
          {
            old: `ethereum/v2/${v2WeightedV1Pool}`,
            new: 'ethereum/v3/0x58B4C62dE18e1F8f0A0e1234567890abcdef1234',
          },
          {
            old: `ethereum/v2/${v2ComposablePool}`,
            new: 'ethereum/v3/0x86e0c250e5163a727a2785850c5884f48204136c',
            gauges: ['0xf720e9133a5e8f81450226755469a473a134f212'],
            aaveStakeToken: '0x9eDA81C21C273a82BE9Bbc19B6A6182212068101',
          },
        ])
      ),
      http.post('https://api-v3.balancer.fi/graphql', () => {
        balancerApiSpy()
        return HttpResponse.error()
      }),
      http.post(frontierApiUrl, () =>
        HttpResponse.json({
          data: {
            poolGetPools: [
              {
                id: '0xc1d4d6608d346a3acbf1614881a8c11564143970',
                chain: GqlChainValues.Base,
                poolTokens: [
                  {
                    index: 0,
                    address: '0x0830820d1a9aa1554364752d6d8f55c836871b74',
                    useUnderlyingForAddRemove: true,
                    underlyingToken: {
                      address: '0xc1cba3fcea344f92d9239c08c0568f6f2f0ee452',
                    },
                  },
                  {
                    index: 1,
                    address: '0xd09acb80c1e8f2291862c4978a008791c9167003',
                    useUnderlyingForAddRemove: null,
                    underlyingToken: null,
                  },
                ],
              },
              {
                id: '0xdcf3c45696cc9e81ecc48330f7f0e764dae27c44',
                chain: GqlChainValues.Monad,
                poolTokens: [
                  {
                    index: 0,
                    address: '0xaaaa000000000000000000000000000000000001',
                    useUnderlyingForAddRemove: true,
                    underlyingToken: {
                      address: '0x00000000efe302beaa2b3e6e1b18d08d69a9012a',
                    },
                  },
                  {
                    index: 1,
                    address: '0xaaaa000000000000000000000000000000000002',
                    useUnderlyingForAddRemove: true,
                    underlyingToken: {
                      address: '0x754704bc059f8c67012fed69bc8a327a5aafb603',
                    },
                  },
                ],
              },
              {
                id: '0x58b4c62de18e1f8f0a0e1234567890abcdef1234',
                chain: GqlChainValues.Mainnet,
                name: 'Frontier GYROE USDC/WETH',
                symbol: '0xFF-USDC-WETH',
                poolTokens: [
                  {
                    index: 0,
                    address: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
                    useUnderlyingForAddRemove: null,
                    underlyingToken: null,
                  },
                  {
                    index: 1,
                    address: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2',
                    useUnderlyingForAddRemove: null,
                    underlyingToken: null,
                  },
                ],
              },
              {
                id: '0x86e0c250e5163a727a2785850c5884f48204136c',
                chain: GqlChainValues.Mainnet,
                name: 'Frontier Boosted GHO/USDT/USDC',
                symbol: '0xFF-GHO-USDT-USDC',
                poolTokens: [
                  {
                    index: 0,
                    address: '0xc71ea051a5f82c67adcf634c36ffe6334793d24c',
                    useUnderlyingForAddRemove: true,
                    underlyingToken: { address: '0x40d16fc0246ad3160ccc09b8d0d3a2cd28ae6c2f' },
                  },
                  {
                    index: 1,
                    address: '0xd4fa2d31b7968e448877f69a96de69f5de8cd23e',
                    useUnderlyingForAddRemove: true,
                    underlyingToken: { address: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48' },
                  },
                  {
                    index: 2,
                    address: '0x7bc3485026ac48b6cf9baf0a377477fff5703af8',
                    useUnderlyingForAddRemove: true,
                    underlyingToken: { address: '0xdac17f958d2ee523a2206206994597c13d831ec7' },
                  },
                ],
              },
            ],
          },
        })
      )
    )

    const migrations = await getPoolMigrations({ getClient })

    expect(balancerApiSpy).not.toHaveBeenCalled()
    expect(migrations).toHaveLength(4)

    const [baseMigration, monadMigration, v2WeightedMigration, v2ComposableMigration] = migrations

    expect(baseMigration).toEqual({
      old: {
        protocol: 3,
        chainId: 8453,
        id: v3BasePool,
        name: 'tETH waBaswstETH',
        symbol: 'tETH-waBaswstETH',
        type: 'V3',
        gaugeAddress: '0x5b0ceddf480846b123a61732297aaa2e4388e93e',
        gaugeAddresses: ['0x5b0ceddf480846b123a61732297aaa2e4388e93e'],
        isPaused: false,
        isInRecoveryMode: false,
        isVaultPaused: false,
        tokens: [
          {
            index: 0,
            address: '0x0830820d1a9aa1554364752d6d8f55c836871b74',
            symbol: 'waBaswstETH',
            decimals: 18,
            isErc4626: true,
            unwrapOnExit: false,
            underlyingToken: {
              address: '0xc1cba3fcea344f92d9239c08c0568f6f2f0ee452',
              symbol: 'wstETH',
              decimals: 18,
            },
          },
          {
            index: 1,
            address: '0xd09acb80c1e8f2291862c4978a008791c9167003',
            symbol: 'tETH',
            decimals: 18,
            isErc4626: false,
            unwrapOnExit: false,
          },
        ],
      },
      new: {
        protocol: 3,
        chainId: 8453,
        id: '0xc1d4d6608d346a3acbf1614881a8c11564143970',
      },
    })

    expect(monadMigration?.old.gaugeAddress).toBeUndefined()
    expect(monadMigration?.old.tokens[0]?.unwrapOnExit).toBe(false) // dropped wnUSDT0
    expect(monadMigration?.old.tokens[1]?.unwrapOnExit).toBe(true) // wnAUSD -> waMonAUSD
    expect(monadMigration?.old.tokens[2]?.unwrapOnExit).toBe(true) // wnUSDC -> waMonUSDC

    // V2 Weighted V1 fallback when inRecoveryMode reverts + Mainnet gauge factory fallback
    expect(v2WeightedMigration?.old).toMatchObject({
      protocol: 2,
      chainId: 1,
      id: v2WeightedV1Pool,
      poolId: v2WeightedPoolId,
      v2PoolKind: 'standard',
      isPaused: false,
      isInRecoveryMode: false,
      gaugeAddress: '0x9ab7b0c720b4c14e94a4b38896c79a416b793888',
      gaugeAddresses: ['0x9ab7b0c720b4c14e94a4b38896c79a416b793888'],
      vaultAssets: [
        '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
        '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2',
      ],
    })

    // V2 ComposableStable detects bptIndex, strips BPT from tokens, preserves vaultAssets & aaveStakeToken
    expect(v2ComposableMigration?.old).toMatchObject({
      protocol: 2,
      chainId: 1,
      id: v2ComposablePool,
      poolId: v2ComposablePoolId,
      v2PoolKind: 'composableStable',
      bptIndex: 1,
      isInRecoveryMode: true,
      aaveStakeToken: '0x9eda81c21c273a82be9bbc19b6a6182212068101',
      vaultAssets: [
        '0x40d16fc0246ad3160ccc09b8d0d3a2cd28ae6c2f',
        v2ComposablePool,
        '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
        '0xdac17f958d2ee523a2206206994597c13d831ec7',
      ],
    })

    expect(v2ComposableMigration?.old.tokens.map(t => t.symbol)).toEqual(['GHO', 'USDC', 'USDT'])
  })

  it('falls back to Frontier poolGetPool for zero-TVL targets omitted from poolGetPools and drops unreadable source pools', async () => {
    const frontierApiUrl = process.env.NEXT_PUBLIC_API_URL || 'https://api.frontier.fi/graphql'
    const curvanceSource = '0x47a4aaf5bbe897c4558c5780b150535eee6aa58b'
    const zeroAddr = '0x0000000000000000000000000000000000000000'

    const tokenMeta: Record<string, { symbol: string; decimals: number; bufferAsset?: string }> = {
      '0x215394b5677cb7a18b6fa8cc2cd155c024ee6b2e': {
        symbol: 'blbUSDC',
        decimals: 6,
        bufferAsset: '0x754704bc059f8c67012fed69bc8a327a5aafb603',
      },
      '0x754704bc059f8c67012fed69bc8a327a5aafb603': { symbol: 'USDC', decimals: 6 },
      '0xc2ddc1004ca0d6cc4bfd1dcd03dcf855bed8e670': {
        symbol: 'blbAUSD',
        decimals: 6,
        bufferAsset: '0x00000000efe302beaa2b3e6e1b18d08d69a9012a',
      },
      '0x00000000efe302beaa2b3e6e1b18d08d69a9012a': { symbol: 'AUSD', decimals: 6 },
    }

    const ok = (result: unknown) => ({ status: 'success' as const, result })
    const fail = () => ({ status: 'failure' as const, error: new Error('revert') })

    const getClient = createMockOnChainClients({
      143: ({ address, functionName, args }) => {
        const arg0 = String(args?.[0] ?? '').toLowerCase()
        if (address === curvanceSource && functionName === 'name') return ok('Curvance AUSD-USDC')
        if (address === curvanceSource && functionName === 'symbol') return ok('Curvance-AUSD-USDC')

        if (functionName === 'getPoolTokenInfo' && arg0 === curvanceSource) {
          return ok([
            [
              '0x215394b5677cb7a18b6fa8cc2cd155c024ee6b2e',
              '0xc2ddc1004ca0d6cc4bfd1dcd03dcf855bed8e670',
            ],
            [],
            [],
            [],
          ])
        }

        if (functionName === 'isVaultPaused') return ok(false)
        if (functionName === 'isPoolPaused' && arg0 === curvanceSource) return ok(false)
        if (functionName === 'isPoolInRecoveryMode' && arg0 === curvanceSource) return ok(false)
        if (functionName === 'getBufferAsset') return ok(tokenMeta[arg0]?.bufferAsset ?? zeroAddr)
        if (functionName === 'symbol' && tokenMeta[address]) return ok(tokenMeta[address]!.symbol)

        if (functionName === 'decimals' && tokenMeta[address]) {
          return ok(tokenMeta[address]!.decimals)
        }

        return fail()
      },
    })

    mswServer.use(
      http.get(MIGRATIONS_URL, () =>
        HttpResponse.json([
          {
            old: `monad/v3/${curvanceSource}`,
            new: 'monad/v3/0x14884CD9aC81c018E6C5156F8785bD57BeeAB2C5',
          },
          {
            old: 'monad/v3/0x8888888888888888888888888888888888888888',
            new: 'monad/v3/0x14884CD9aC81c018E6C5156F8785bD57BeeAB2C5',
          },
        ])
      ),
      http.post(frontierApiUrl, async ({ request }) => {
        const body = (await request.json()) as {
          query?: string
          variables?: { id?: string }
        }

        if (body.query?.includes('poolGetPools')) {
          return HttpResponse.json({
            data: { poolGetPools: [] },
          })
        }

        return HttpResponse.json({
          data: {
            poolGetPool: {
              id: '0x14884cd9ac81c018e6c5156f8785bd57beeab2c5',
              chain: GqlChainValues.Monad,
              protocolVersion: 3,
              name: 'Curvance blbUSDC-blbAUSD',
              symbol: '0xFF-blbUSDC-blbAUSD',
              poolTokens: [
                {
                  index: 0,
                  address: '0x215394b5677cb7a18b6fa8cc2cd155c024ee6b2e',
                  useUnderlyingForAddRemove: true,
                  underlyingToken: {
                    address: '0x754704bc059f8c67012fed69bc8a327a5aafb603',
                  },
                },
                {
                  index: 1,
                  address: '0xc2ddc1004ca0d6cc4bfd1dcd03dcf855bed8e670',
                  useUnderlyingForAddRemove: true,
                  underlyingToken: {
                    address: '0x00000000efe302beaa2b3e6e1b18d08d69a9012a',
                  },
                },
              ],
            },
          },
        })
      })
    )

    const migrations = await getPoolMigrations({ getClient })

    expect(migrations).toHaveLength(1)
    expect(migrations[0]?.old.symbol).toBe('Curvance-AUSD-USDC')

    expect(migrations[0]?.new).toEqual({
      protocol: 3,
      chainId: 143,
      id: '0x14884cd9ac81c018e6c5156f8785bd57beeab2c5',
      name: 'Curvance blbUSDC-blbAUSD',
      symbol: '0xFF-blbUSDC-blbAUSD',
    })
  })

  it('hasCompatibleMigrationTokenOverlap filters mismatched routes and respects recovery-mode unwrap restrictions', () => {
    // Monad Avant: avUSD-AUSD -> avUSD-USDC only matches 1 of 2 target tokens (AUSD != USDC)
    expect(
      hasCompatibleMigrationTokenOverlap(
        [
          {
            address: '0x0d9d740000000000000000000000000000000001',
            symbol: 'avUSD',
            decimals: 18,
            isErc4626: false,
          },
          {
            address: '0x9e1acc0000000000000000000000000000000002',
            symbol: 'waMonAUSD',
            decimals: 6,
            isErc4626: true,
            underlyingToken: {
              address: '0x00000000efe302beaa2b3e6e1b18d08d69a9012a',
              symbol: 'AUSD',
              decimals: 6,
            },
          },
        ],
        [
          {
            address: '0x0d9d740000000000000000000000000000000001',
            useUnderlyingForAddRemove: null,
            underlyingToken: null,
          },
          {
            address: '0xc554af0000000000000000000000000000000003',
            useUnderlyingForAddRemove: true,
            underlyingToken: {
              address: '0x754704bc059f8c67012fed69bc8a327a5aafb603',
            },
          },
        ]
      )
    ).toBe(false)

    // Mainnet 80TREE-20AavePrimeWETH is paused: recovery exit returns waEthLidoWETH (cannot unwrap to WETH),
    // which does not match target waEthWETH
    const treeWethSource = [
      {
        address: '0x0fe9060000000000000000000000000000000001' as const,
        symbol: 'waEthLidoWETH',
        decimals: 18,
        isErc4626: true,
        underlyingToken: {
          address: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2' as const,
          symbol: 'WETH',
          decimals: 18,
        },
      },
      {
        address: '0x7714670000000000000000000000000000000002' as const,
        symbol: 'TREE',
        decimals: 18,
        isErc4626: false,
      },
    ]

    const treeWethTarget = [
      {
        address: '0x0bfc9d54fc184518a81162f8fb99c2eaca081202',
        useUnderlyingForAddRemove: true,
        underlyingToken: {
          address: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2',
        },
      },
      {
        address: '0x7714670000000000000000000000000000000002',
        useUnderlyingForAddRemove: null,
        underlyingToken: null,
      },
    ]

    expect(hasCompatibleMigrationTokenOverlap(treeWethSource, treeWethTarget, true)).toBe(false)
    expect(hasCompatibleMigrationTokenOverlap(treeWethSource, treeWethTarget, false)).toBe(true)
  })

  it('drops mismatched routes during hydrateCompactMigrations and keeps compatible ones', async () => {
    const frontierApiUrl = process.env.NEXT_PUBLIC_API_URL || 'https://api.frontier.fi/graphql'
    const zeroAddr = '0x0000000000000000000000000000000000000000'
    const avantPool = '0x234b49e87a7fff921a060c21d2c013291bbd7ff1'
    const treePool = '0xdaba3d8ccf79ef289a7e2dbce51871b39ea445a2'
    const alcxPool = '0x1535d7ca00323aa32bd62aeddf7ca651e4b95966'

    const tokenMeta: Record<string, { symbol: string; decimals: number; bufferAsset?: string }> = {
      '0x0d9d740000000000000000000000000000000001': { symbol: 'avUSD', decimals: 18 },
      '0x9e1acc0000000000000000000000000000000002': {
        symbol: 'waMonAUSD',
        decimals: 6,
        bufferAsset: '0x00000000efe302beaa2b3e6e1b18d08d69a9012a',
      },
      '0x00000000efe302beaa2b3e6e1b18d08d69a9012a': { symbol: 'AUSD', decimals: 6 },
      '0x0fe9060000000000000000000000000000000001': {
        symbol: 'waEthLidoWETH',
        decimals: 18,
        bufferAsset: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2',
      },
      '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2': { symbol: 'WETH', decimals: 18 },
      '0x7714670000000000000000000000000000000002': { symbol: 'TREE', decimals: 18 },
      '0xdbdb4d16eda451d0503b854cf79d55697f90c8df': { symbol: 'ALCX', decimals: 18 },
    }

    const ok = (result: unknown) => ({ status: 'success' as const, result })
    const fail = () => ({ status: 'failure' as const, error: new Error('revert') })

    const getClient = createMockOnChainClients({
      143: ({ address, functionName, args }) => {
        const arg0 = String(args?.[0] ?? '').toLowerCase()
        if (address === avantPool && functionName === 'name') return ok('Avant avUSD-AUSD')
        if (address === avantPool && functionName === 'symbol') return ok('avUSD-AUSD')

        if (functionName === 'getPoolTokenInfo' && arg0 === avantPool) {
          return ok([
            [
              '0x0d9d740000000000000000000000000000000001',
              '0x9e1acc0000000000000000000000000000000002',
            ],
            [],
            [],
            [],
          ])
        }

        if (functionName === 'isVaultPaused') return ok(false)
        if (functionName === 'isPoolPaused') return ok(false)
        if (functionName === 'isPoolInRecoveryMode') return ok(false)
        if (functionName === 'getBufferAsset') return ok(tokenMeta[arg0]?.bufferAsset ?? zeroAddr)
        if (functionName === 'symbol' && tokenMeta[address]) return ok(tokenMeta[address]!.symbol)

        if (functionName === 'decimals' && tokenMeta[address]) {
          return ok(tokenMeta[address]!.decimals)
        }

        return fail()
      },
      1: ({ address, functionName, args }) => {
        const arg0 = String(args?.[0] ?? '').toLowerCase()
        if (address === treePool && functionName === 'name') return ok('80TREE-20AavePrimeWETH')
        if (address === treePool && functionName === 'symbol') return ok('80TREE-20AavePrimeWETH')
        if (address === alcxPool && functionName === 'name') return ok('80ALCX-20WETH')
        if (address === alcxPool && functionName === 'symbol') return ok('80ALCX-20WETH')

        if (functionName === 'getPoolTokenInfo' && arg0 === treePool) {
          return ok([
            [
              '0x0fe9060000000000000000000000000000000001',
              '0x7714670000000000000000000000000000000002',
            ],
            [],
            [],
            [],
          ])
        }

        if (functionName === 'getPoolTokenInfo' && arg0 === alcxPool) {
          return ok([
            [
              '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2',
              '0xdbdb4d16eda451d0503b854cf79d55697f90c8df',
            ],
            [],
            [],
            [],
          ])
        }

        if (functionName === 'isVaultPaused') return ok(false)
        if (functionName === 'isPoolPaused') return ok(true)
        if (functionName === 'isPoolInRecoveryMode') return ok(true)
        if (functionName === 'getPoolGauge') return ok(zeroAddr)
        if (functionName === 'getBufferAsset') return ok(tokenMeta[arg0]?.bufferAsset ?? zeroAddr)
        if (functionName === 'symbol' && tokenMeta[address]) return ok(tokenMeta[address]!.symbol)

        if (functionName === 'decimals' && tokenMeta[address]) {
          return ok(tokenMeta[address]!.decimals)
        }

        return fail()
      },
    })

    mswServer.use(
      http.get(MIGRATIONS_URL, () =>
        HttpResponse.json([
          {
            old: `monad/v3/${avantPool}`,
            new: 'monad/v3/0x43b9B77653f4240E764546D921Df5C08B4c66a28',
          },
          {
            old: `ethereum/v3/${treePool}`,
            new: 'ethereum/v3/0xfbdC1B996B4A0AF6F2A049d3AA4a960099dEa1e9',
          },
          {
            old: `ethereum/v3/${alcxPool}`,
            new: 'ethereum/v3/0x16B14c92bC1926D64a5Ded68528A5135E4C00d23',
          },
        ])
      ),
      http.post(frontierApiUrl, () =>
        HttpResponse.json({
          data: {
            poolGetPools: [
              {
                id: '0x43b9b77653f4240e764546d921df5c08b4c66a28',
                chain: GqlChainValues.Monad,
                poolTokens: [
                  {
                    index: 0,
                    address: '0x0d9d740000000000000000000000000000000001',
                    useUnderlyingForAddRemove: null,
                    underlyingToken: null,
                  },
                  {
                    index: 1,
                    address: '0xc554af0000000000000000000000000000000003',
                    useUnderlyingForAddRemove: true,
                    underlyingToken: { address: '0x754704bc059f8c67012fed69bc8a327a5aafb603' },
                  },
                ],
              },
              {
                id: '0xfbdc1b996b4a0af6f2a049d3aa4a960099dea1e9',
                chain: GqlChainValues.Mainnet,
                poolTokens: [
                  {
                    index: 0,
                    address: '0x0bfc9d54fc184518a81162f8fb99c2eaca081202',
                    useUnderlyingForAddRemove: true,
                    underlyingToken: { address: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2' },
                  },
                  {
                    index: 1,
                    address: '0x7714670000000000000000000000000000000002',
                    useUnderlyingForAddRemove: null,
                    underlyingToken: null,
                  },
                ],
              },
              {
                id: '0x16b14c92bc1926d64a5ded68528a5135e4c00d23',
                chain: GqlChainValues.Mainnet,
                poolTokens: [
                  {
                    index: 0,
                    address: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2',
                    useUnderlyingForAddRemove: null,
                    underlyingToken: null,
                  },
                  {
                    index: 1,
                    address: '0xdbdb4d16eda451d0503b854cf79d55697f90c8df',
                    useUnderlyingForAddRemove: null,
                    underlyingToken: null,
                  },
                ],
              },
            ],
          },
        })
      )
    )

    const migrations = await getPoolMigrations({ getClient })

    expect(migrations).toHaveLength(1)
    expect(migrations[0]?.old.id).toBe(alcxPool)
  })

  it('forces shouldUnwrap false and marks isVaultPaused when Vault.isVaultPaused() or isPoolInRecoveryMode() is true while isPoolPaused is false', async () => {
    const frontierApiUrl = process.env.NEXT_PUBLIC_API_URL || 'https://api.frontier.fi/graphql'
    const zeroAddr = '0x0000000000000000000000000000000000000000'
    const vaultV3 = BALANCER_V3_CONTRACTS[1].vault.toLowerCase()

    // Mainnet: Vault is paused (isVaultPaused = true), individual pool isPaused & isInRecoveryMode are false.
    // treePool requires unwrapping waEthLidoWETH -> WETH (must be dropped); alcxPool is direct-token (must stay with isVaultPaused: true).
    const treePool = '0xdaba3d8ccf79ef289a7e2dbce51871b39ea445a2'
    const alcxPool = '0x1535d7ca00323aa32bd62aeddf7ca651e4b95966'

    // Base: Vault is NOT paused, pool isPaused is false, but isPoolInRecoveryMode is true.
    // baseUnwrapPool requires unwrapping (must be dropped); baseMatchedPool matches wrapper directly (must stay with unwrapOnExit: false).
    const baseUnwrapPool = '0x3333333333333333333333333333333333333333'
    const baseMatchedPool = '0x2be9d6899432e988a8b71eb80ee29a49521e2cba'

    const tokenMeta: Record<string, { symbol: string; decimals: number; bufferAsset?: string }> = {
      '0x0fe9060000000000000000000000000000000001': {
        symbol: 'waEthLidoWETH',
        decimals: 18,
        bufferAsset: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2',
      },
      '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2': { symbol: 'WETH', decimals: 18 },
      '0x7714670000000000000000000000000000000002': { symbol: 'TREE', decimals: 18 },
      '0xdbdb4d16eda451d0503b854cf79d55697f90c8df': { symbol: 'ALCX', decimals: 18 },
      '0x0830820d1a9aa1554364752d6d8f55c836871b74': {
        symbol: 'waBaswstETH',
        decimals: 18,
        bufferAsset: '0xc1cba3fcea344f92d9239c08c0568f6f2f0ee452',
      },
      '0x1111111111111111111111111111111111111111': {
        symbol: 'waOtherWstETH',
        decimals: 18,
        bufferAsset: '0xc1cba3fcea344f92d9239c08c0568f6f2f0ee452',
      },
      '0xc1cba3fcea344f92d9239c08c0568f6f2f0ee452': { symbol: 'wstETH', decimals: 18 },
      '0xd09acb80c1e8f2291862c4978a008791c9167003': { symbol: 'tETH', decimals: 18 },
    }

    const ok = (result: unknown) => ({ status: 'success' as const, result })
    const fail = () => ({ status: 'failure' as const, error: new Error('revert') })

    const getClient = createMockOnChainClients({
      1: ({ address, functionName, args }) => {
        const arg0 = String(args?.[0] ?? '').toLowerCase()
        if (address === vaultV3 && functionName === 'isVaultPaused') return ok(true)
        if (address === treePool && functionName === 'name') return ok('80TREE-20AavePrimeWETH')
        if (address === treePool && functionName === 'symbol') return ok('80TREE-20AavePrimeWETH')
        if (address === alcxPool && functionName === 'name') return ok('80ALCX-20WETH')
        if (address === alcxPool && functionName === 'symbol') return ok('80ALCX-20WETH')

        if (functionName === 'getPoolTokenInfo' && arg0 === treePool) {
          return ok([
            [
              '0x0fe9060000000000000000000000000000000001',
              '0x7714670000000000000000000000000000000002',
            ],
            [],
            [],
            [],
          ])
        }

        if (functionName === 'getPoolTokenInfo' && arg0 === alcxPool) {
          return ok([
            [
              '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2',
              '0xdbdb4d16eda451d0503b854cf79d55697f90c8df',
            ],
            [],
            [],
            [],
          ])
        }

        if (functionName === 'isPoolPaused') return ok(false)
        if (functionName === 'isPoolInRecoveryMode') return ok(false)
        if (functionName === 'getPoolGauge') return ok(zeroAddr)
        if (functionName === 'getBufferAsset') return ok(tokenMeta[arg0]?.bufferAsset ?? zeroAddr)
        if (functionName === 'symbol' && tokenMeta[address]) return ok(tokenMeta[address]!.symbol)

        if (functionName === 'decimals' && tokenMeta[address]) {
          return ok(tokenMeta[address]!.decimals)
        }

        return fail()
      },
      8453: ({ address, functionName, args }) => {
        const arg0 = String(args?.[0] ?? '').toLowerCase()
        if (address === vaultV3 && functionName === 'isVaultPaused') return ok(false)
        if (address === baseUnwrapPool && functionName === 'name') return ok('Unwrap Only Pool')
        if (address === baseUnwrapPool && functionName === 'symbol') return ok('UNWRAP-ONLY')
        if (address === baseMatchedPool && functionName === 'name') return ok('tETH waBaswstETH')
        if (address === baseMatchedPool && functionName === 'symbol') return ok('tETH-waBaswstETH')

        if (functionName === 'getPoolTokenInfo' && arg0 === baseUnwrapPool) {
          return ok([
            [
              '0x1111111111111111111111111111111111111111',
              '0xd09acb80c1e8f2291862c4978a008791c9167003',
            ],
            [],
            [],
            [],
          ])
        }

        if (functionName === 'getPoolTokenInfo' && arg0 === baseMatchedPool) {
          return ok([
            [
              '0x0830820d1a9aa1554364752d6d8f55c836871b74',
              '0xd09acb80c1e8f2291862c4978a008791c9167003',
            ],
            [],
            [],
            [],
          ])
        }

        if (functionName === 'isPoolPaused') return ok(false)
        if (functionName === 'isPoolInRecoveryMode') return ok(true)
        if (functionName === 'getBufferAsset') return ok(tokenMeta[arg0]?.bufferAsset ?? zeroAddr)
        if (functionName === 'symbol' && tokenMeta[address]) return ok(tokenMeta[address]!.symbol)

        if (functionName === 'decimals' && tokenMeta[address]) {
          return ok(tokenMeta[address]!.decimals)
        }

        return fail()
      },
    })

    mswServer.use(
      http.get(MIGRATIONS_URL, () =>
        HttpResponse.json([
          {
            old: `ethereum/v3/${treePool}`,
            new: 'ethereum/v3/0xfbdC1B996B4A0AF6F2A049d3AA4a960099dEa1e9',
          },
          {
            old: `ethereum/v3/${alcxPool}`,
            new: 'ethereum/v3/0x16B14c92bC1926D64a5Ded68528A5135E4C00d23',
          },
          {
            old: `base/v3/${baseUnwrapPool}`,
            new: 'base/v3/0xc1D4D6608D346a3aCBF1614881A8C11564143970',
          },
          {
            old: `base/v3/${baseMatchedPool}`,
            new: 'base/v3/0xc1D4D6608D346a3aCBF1614881A8C11564143970',
          },
        ])
      ),
      http.post(frontierApiUrl, () =>
        HttpResponse.json({
          data: {
            poolGetPools: [
              {
                id: '0xfbdc1b996b4a0af6f2a049d3aa4a960099dea1e9',
                chain: GqlChainValues.Mainnet,
                poolTokens: [
                  {
                    index: 0,
                    address: '0x0bfc9d54fc184518a81162f8fb99c2eaca081202',
                    useUnderlyingForAddRemove: true,
                    underlyingToken: {
                      address: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2',
                    },
                  },
                  {
                    index: 1,
                    address: '0x7714670000000000000000000000000000000002',
                    useUnderlyingForAddRemove: null,
                    underlyingToken: null,
                  },
                ],
              },
              {
                id: '0x16b14c92bc1926d64a5ded68528a5135e4c00d23',
                chain: GqlChainValues.Mainnet,
                poolTokens: [
                  {
                    index: 0,
                    address: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2',
                    useUnderlyingForAddRemove: null,
                    underlyingToken: null,
                  },
                  {
                    index: 1,
                    address: '0xdbdb4d16eda451d0503b854cf79d55697f90c8df',
                    useUnderlyingForAddRemove: null,
                    underlyingToken: null,
                  },
                ],
              },
              {
                id: '0xc1d4d6608d346a3acbf1614881a8c11564143970',
                chain: GqlChainValues.Base,
                poolTokens: [
                  {
                    index: 0,
                    address: '0x0830820d1a9aa1554364752d6d8f55c836871b74',
                    useUnderlyingForAddRemove: true,
                    underlyingToken: {
                      address: '0xc1cba3fcea344f92d9239c08c0568f6f2f0ee452',
                    },
                  },
                  {
                    index: 1,
                    address: '0xd09acb80c1e8f2291862c4978a008791c9167003',
                    useUnderlyingForAddRemove: null,
                    underlyingToken: null,
                  },
                ],
              },
            ],
          },
        })
      )
    )

    const migrations = await getPoolMigrations({ getClient })

    expect(migrations.map(m => m.old.id)).toEqual([alcxPool, baseMatchedPool])

    const mainnetMigration = migrations[0]!
    expect(mainnetMigration.old.protocol).toBe(3)

    if (mainnetMigration.old.protocol === 3) {
      expect(mainnetMigration.old.isPaused).toBe(false)
      expect(mainnetMigration.old.isInRecoveryMode).toBe(false)
      expect(mainnetMigration.old.isVaultPaused).toBe(true)
      expect(mainnetMigration.old.tokens.every(t => t.unwrapOnExit === false)).toBe(true)
    }

    const baseMigration = migrations[1]!
    expect(baseMigration.old.protocol).toBe(3)

    if (baseMigration.old.protocol === 3) {
      expect(baseMigration.old.isPaused).toBe(false)
      expect(baseMigration.old.isInRecoveryMode).toBe(true)
      expect(baseMigration.old.isVaultPaused).toBe(false)
      expect(baseMigration.old.tokens.every(t => t.unwrapOnExit === false)).toBe(true)
    }
  })

  it('enforces an overall hydration deadline and returns completed chains when one chain hangs', async () => {
    const frontierApiUrl = process.env.NEXT_PUBLIC_API_URL || 'https://api.frontier.fi/graphql'
    const zeroAddr = '0x0000000000000000000000000000000000000000'
    const fastMainnetPool = '0x1535d7ca00323aa32bd62aeddf7ca651e4b95966'
    const slowBasePool = '0x2be9d6899432e988a8b71eb80ee29a49521e2cba'

    const tokenMeta: Record<string, { symbol: string; decimals: number }> = {
      '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2': { symbol: 'WETH', decimals: 18 },
      '0xdbdb4d16eda451d0503b854cf79d55697f90c8df': { symbol: 'ALCX', decimals: 18 },
    }

    const ok = (result: unknown) => ({ status: 'success' as const, result })
    const fail = () => ({ status: 'failure' as const, error: new Error('revert') })

    const fastMainnetClient = createMockOnChainClients({
      1: ({ address, functionName, args }) => {
        const arg0 = String(args?.[0] ?? '').toLowerCase()
        if (address === fastMainnetPool && functionName === 'name') return ok('80ALCX-20WETH')
        if (address === fastMainnetPool && functionName === 'symbol') return ok('80ALCX-20WETH')

        if (functionName === 'getPoolTokenInfo' && arg0 === fastMainnetPool) {
          return ok([
            [
              '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2',
              '0xdbdb4d16eda451d0503b854cf79d55697f90c8df',
            ],
            [],
            [],
            [],
          ])
        }

        if (functionName === 'isVaultPaused') return ok(false)
        if (functionName === 'isPoolPaused') return ok(false)
        if (functionName === 'isPoolInRecoveryMode') return ok(false)
        if (functionName === 'getPoolGauge') return ok(zeroAddr)
        if (functionName === 'getBufferAsset') return ok(zeroAddr)
        if (functionName === 'symbol' && tokenMeta[address]) return ok(tokenMeta[address]!.symbol)

        if (functionName === 'decimals' && tokenMeta[address]) {
          return ok(tokenMeta[address]!.decimals)
        }

        return fail()
      },
    })

    let baseSignalAborted = false

    const getClient = (
      chainId: number,
      signal?: AbortSignal
    ): OnChainMulticallClient | undefined => {
      if (chainId === 1) return fastMainnetClient(1)

      if (chainId === 8453) {
        signal?.addEventListener('abort', () => {
          baseSignalAborted = true
        })

        return {
          multicall: () => new Promise(() => {}),
        }
      }

      return undefined
    }

    mswServer.use(
      http.get(MIGRATIONS_URL, () =>
        HttpResponse.json([
          {
            old: `ethereum/v3/${fastMainnetPool}`,
            new: 'ethereum/v3/0x16B14c92bC1926D64a5Ded68528A5135E4C00d23',
          },
          {
            old: `base/v3/${slowBasePool}`,
            new: 'base/v3/0xc1D4D6608D346a3aCBF1614881A8C11564143970',
          },
        ])
      ),
      http.post(frontierApiUrl, () =>
        HttpResponse.json({
          data: {
            poolGetPools: [
              {
                id: '0x16b14c92bc1926d64a5ded68528a5135e4c00d23',
                chain: GqlChainValues.Mainnet,
                poolTokens: [
                  {
                    index: 0,
                    address: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2',
                    useUnderlyingForAddRemove: null,
                    underlyingToken: null,
                  },
                  {
                    index: 1,
                    address: '0xdbdb4d16eda451d0503b854cf79d55697f90c8df',
                    useUnderlyingForAddRemove: null,
                    underlyingToken: null,
                  },
                ],
              },
              {
                id: '0xc1d4d6608d346a3acbf1614881a8c11564143970',
                chain: GqlChainValues.Base,
                poolTokens: [
                  {
                    index: 0,
                    address: '0x0830820d1a9aa1554364752d6d8f55c836871b74',
                    useUnderlyingForAddRemove: true,
                    underlyingToken: {
                      address: '0xc1cba3fcea344f92d9239c08c0568f6f2f0ee452',
                    },
                  },
                ],
              },
            ],
          },
        })
      )
    )

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const startedAt = Date.now()
    const migrations = await getPoolMigrations({ getClient, hydrationDeadlineMs: 60 })
    const elapsedMs = Date.now() - startedAt
    warnSpy.mockRestore()

    expect(elapsedMs).toBeLessThan(1_000)
    expect(baseSignalAborted).toBe(true)
    expect(migrations).toHaveLength(1)
    expect(migrations[0]?.old.id).toBe(fastMainnetPool)
  })

  it('redacts DRPC_API_KEY from structured server error logs when on-chain hydration fails', async () => {
    const frontierApiUrl = process.env.NEXT_PUBLIC_API_URL || 'https://api.frontier.fi/graphql'
    const secretKey = 'drpc-secret-test-key-998877'
    vi.stubEnv('DRPC_API_KEY', secretKey)
    vi.stubEnv('NEXT_PUBLIC_MIGRATIONS_FALLBACK', 'false')

    const poolId = '0x1535d7ca00323aa32bd62aeddf7ca651e4b95966'

    const getClient = (): OnChainMulticallClient => ({
      multicall: () =>
        Promise.reject(
          new Error(
            `HTTP request failed. URL: https://lb.drpc.org/ogrpc?network=ethereum&dkey=${secretKey}`
          )
        ),
    })

    mswServer.use(
      http.get(MIGRATIONS_URL, () =>
        HttpResponse.json([
          {
            old: `ethereum/v3/${poolId}`,
            new: 'ethereum/v3/0x16B14c92bC1926D64a5Ded68528A5135E4C00d23',
          },
        ])
      ),
      http.post(frontierApiUrl, () => HttpResponse.json({ data: { poolGetPools: [] } }))
    )

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    try {
      const migrations = await getPoolMigrations({ getClient })
      expect(migrations).toEqual([])
      expect(errorSpy).toHaveBeenCalled()

      const loggedOutput = errorSpy.mock.calls.map(args => args.join(' ')).join('\n')
      expect(loggedOutput).toContain('[REDACTED]')
      expect(loggedOutput).not.toContain(secretKey)
    } finally {
      errorSpy.mockRestore()
    }
  })

  it('caches empty/fallback results briefly during outages so repeated requests do not stall', async () => {
    vi.stubEnv('NEXT_PUBLIC_MIGRATIONS_FALLBACK', 'false')
    resetPoolMigrationsCacheForTests()

    let metadataFetchCount = 0

    mswServer.use(
      http.get(MIGRATIONS_URL, () => {
        metadataFetchCount += 1
        return HttpResponse.json({ error: 'upstream outage' }, { status: 503 })
      })
    )

    try {
      const first = await getPoolMigrations({ enableCacheInTests: true })
      const second = await getPoolMigrations({ enableCacheInTests: true })

      expect(first).toEqual([])
      expect(second).toEqual([])
      expect(metadataFetchCount).toBe(1)
    } finally {
      resetPoolMigrationsCacheForTests()
    }
  })

  it('drops source pools when token decimals() fails instead of fabricating 18 decimals', async () => {
    const frontierApiUrl = process.env.NEXT_PUBLIC_API_URL || 'https://api.frontier.fi/graphql'
    const zeroAddr = '0x0000000000000000000000000000000000000000'
    const brokenPool = '0x1111111111111111111111111111111111111111'
    const healthyPool = '0x2222222222222222222222222222222222222222'
    const usdc = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48'
    const weth = '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2'
    const dai = '0x6b175474e89094c44da98b954eedeac495271d0f'

    const ok = (result: unknown) => ({ status: 'success' as const, result })
    const fail = () => ({ status: 'failure' as const, error: new Error('rpc failure') })

    const getClient = createMockOnChainClients({
      1: ({ address, functionName, args }) => {
        const arg0 = String(args?.[0] ?? '').toLowerCase()

        if (address === brokenPool && functionName === 'name') return ok('Broken USDC/WETH')
        if (address === brokenPool && functionName === 'symbol') return ok('BROKEN')
        if (address === healthyPool && functionName === 'name') return ok('Healthy DAI/WETH')
        if (address === healthyPool && functionName === 'symbol') return ok('HEALTHY')

        if (functionName === 'getPoolTokenInfo' && arg0 === brokenPool) {
          return ok([[usdc, weth], [], [], []])
        }

        if (functionName === 'getPoolTokenInfo' && arg0 === healthyPool) {
          return ok([[dai, weth], [], [], []])
        }

        if (functionName === 'isVaultPaused') return ok(false)
        if (functionName === 'isPoolPaused') return ok(false)
        if (functionName === 'isPoolInRecoveryMode') return ok(false)
        if (functionName === 'getPoolGauge') return ok(zeroAddr)
        if (functionName === 'getBufferAsset') return ok(zeroAddr)

        if (functionName === 'symbol') {
          if (address === usdc) return ok('USDC')
          if (address === weth) return ok('WETH')
          if (address === dai) return ok('DAI')
        }

        if (functionName === 'decimals') {
          if (address === usdc) return fail()
          if (address === weth) return ok(18)
          if (address === dai) return ok(18)
        }

        return fail()
      },
    })

    mswServer.use(
      http.get(MIGRATIONS_URL, () =>
        HttpResponse.json([
          {
            old: `ethereum/v3/${brokenPool}`,
            new: 'ethereum/v3/0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
          },
          {
            old: `ethereum/v3/${healthyPool}`,
            new: 'ethereum/v3/0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
          },
        ])
      ),
      http.post(frontierApiUrl, () =>
        HttpResponse.json({
          data: {
            poolGetPools: [
              {
                id: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
                chain: GqlChainValues.Mainnet,
                poolTokens: [
                  {
                    index: 0,
                    address: usdc,
                    useUnderlyingForAddRemove: null,
                    underlyingToken: null,
                  },
                  {
                    index: 1,
                    address: weth,
                    useUnderlyingForAddRemove: null,
                    underlyingToken: null,
                  },
                ],
              },
              {
                id: '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
                chain: GqlChainValues.Mainnet,
                poolTokens: [
                  {
                    index: 0,
                    address: dai,
                    useUnderlyingForAddRemove: null,
                    underlyingToken: null,
                  },
                  {
                    index: 1,
                    address: weth,
                    useUnderlyingForAddRemove: null,
                    underlyingToken: null,
                  },
                ],
              },
            ],
          },
        })
      )
    )

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

    try {
      const migrations = await getPoolMigrations({ getClient })
      expect(migrations).toHaveLength(1)
      expect(migrations[0]?.old.id).toBe(healthyPool)
    } finally {
      warnSpy.mockRestore()
    }
  })

  it('drops non-recovery V2 ComposableStable V1 pools lacking getActualSupply while keeping V2+ pools', async () => {
    const frontierApiUrl = process.env.NEXT_PUBLIC_API_URL || 'https://api.frontier.fi/graphql'
    const zeroAddr = '0x0000000000000000000000000000000000000000'
    const csV1Pool = '0x3333333333333333333333333333333333333333'
    const csV1PoolId = `${csV1Pool}000000000000000000000001`
    const csV2Pool = '0x4444444444444444444444444444444444444444'
    const csV2PoolId = `${csV2Pool}000000000000000000000002`
    const usdc = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48'
    const dai = '0x6b175474e89094c44da98b954eedeac495271d0f'

    const ok = (result: unknown) => ({ status: 'success' as const, result })
    const fail = () => ({ status: 'failure' as const, error: new Error('revert') })

    const getClient = createMockOnChainClients({
      1: ({ address, functionName, args }) => {
        if (address === csV1Pool) {
          if (functionName === 'name') return ok('Legacy CS V1')
          if (functionName === 'symbol') return ok('CS-V1')
          if (functionName === 'getPoolId') return ok(csV1PoolId)
          if (functionName === 'getPausedState') return ok([false, 0n, 0n])
          if (functionName === 'inRecoveryMode') return ok(false)
          if (functionName === 'getActualSupply') return fail()
        }

        if (address === csV2Pool) {
          if (functionName === 'name') return ok('Modern CS V5')
          if (functionName === 'symbol') return ok('CS-V5')
          if (functionName === 'getPoolId') return ok(csV2PoolId)
          if (functionName === 'getPausedState') return ok([false, 0n, 0n])
          if (functionName === 'inRecoveryMode') return ok(false)
          if (functionName === 'getActualSupply') return ok(1_000_000n)
        }

        if (functionName === 'getPoolGauge') return ok(zeroAddr)

        if (functionName === 'getPoolTokens') {
          const pid = String(args?.[0] ?? '').toLowerCase()
          if (pid === csV1PoolId) return ok([[csV1Pool, usdc, dai], [100n, 200n, 300n], 1n])
          if (pid === csV2PoolId) return ok([[csV2Pool, usdc, dai], [100n, 200n, 300n], 1n])
        }

        if (functionName === 'symbol') {
          if (address === usdc) return ok('USDC')
          if (address === dai) return ok('DAI')
        }

        if (functionName === 'decimals') {
          if (address === usdc) return ok(6)
          if (address === dai) return ok(18)
        }

        return fail()
      },
    })

    mswServer.use(
      http.get(MIGRATIONS_URL, () =>
        HttpResponse.json([
          {
            old: `ethereum/v2/${csV1Pool}`,
            new: 'ethereum/v3/0xcccccccccccccccccccccccccccccccccccccccc',
          },
          {
            old: `ethereum/v2/${csV2Pool}`,
            new: 'ethereum/v3/0xdddddddddddddddddddddddddddddddddddddddd',
          },
        ])
      ),
      http.post(frontierApiUrl, () =>
        HttpResponse.json({
          data: {
            poolGetPools: [
              {
                id: '0xcccccccccccccccccccccccccccccccccccccccc',
                chain: GqlChainValues.Mainnet,
                poolTokens: [
                  {
                    index: 0,
                    address: usdc,
                    useUnderlyingForAddRemove: null,
                    underlyingToken: null,
                  },
                  {
                    index: 1,
                    address: dai,
                    useUnderlyingForAddRemove: null,
                    underlyingToken: null,
                  },
                ],
              },
              {
                id: '0xdddddddddddddddddddddddddddddddddddddddd',
                chain: GqlChainValues.Mainnet,
                poolTokens: [
                  {
                    index: 0,
                    address: usdc,
                    useUnderlyingForAddRemove: null,
                    underlyingToken: null,
                  },
                  {
                    index: 1,
                    address: dai,
                    useUnderlyingForAddRemove: null,
                    underlyingToken: null,
                  },
                ],
              },
            ],
          },
        })
      )
    )

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

    try {
      const migrations = await getPoolMigrations({ getClient })
      expect(migrations).toHaveLength(1)
      expect(migrations[0]?.old.id).toBe(csV2Pool)
    } finally {
      warnSpy.mockRestore()
    }
  })

  it('treats an all-failure multicall batch as partial (1m TTL, redacted error log) so failed chains recover before 5m', async () => {
    const frontierApiUrl = process.env.NEXT_PUBLIC_API_URL || 'https://api.frontier.fi/graphql'
    const zeroAddr = '0x0000000000000000000000000000000000000000'
    const secretKey = 'drpc-batch-secret-554433'
    vi.stubEnv('DRPC_API_KEY', secretKey)
    vi.stubEnv('NEXT_PUBLIC_MIGRATIONS_FALLBACK', 'false')
    resetPoolMigrationsCacheForTests()

    const mainnetPool = '0x1535d7ca00323aa32bd62aeddf7ca651e4b95966'
    const basePool = '0x2be9d6899432e988a8b71eb80ee29a49521e2cba'
    const weth = '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2'
    const alcx = '0xdbdb4d16eda451d0503b854cf79d55697f90c8df'
    const teth = '0xd09acb80c1e8f2291862c4978a008791c9167003'
    const wsteth = '0xc1cba3fcea344f92d9239c08c0568f6f2f0ee452'

    const ok = (result: unknown) => ({ status: 'success' as const, result })

    const rpcFail = () => ({
      status: 'failure' as const,
      error: new Error(
        `HTTP request failed. URL: https://lb.drpc.org/ogrpc?network=ethereum&dkey=${secretKey}`
      ),
    })

    let mainnetHealthy = false

    const getClient = createMockOnChainClients({
      1: ({ address, functionName, args }) => {
        if (!mainnetHealthy) return rpcFail()
        const arg0 = String(args?.[0] ?? '').toLowerCase()
        if (address === mainnetPool && functionName === 'name') return ok('80ALCX-20WETH')
        if (address === mainnetPool && functionName === 'symbol') return ok('80ALCX-20WETH')

        if (functionName === 'getPoolTokenInfo' && arg0 === mainnetPool) {
          return ok([[weth, alcx], [], [], []])
        }

        if (functionName === 'isVaultPaused') return ok(false)
        if (functionName === 'isPoolPaused') return ok(false)
        if (functionName === 'isPoolInRecoveryMode') return ok(false)
        if (functionName === 'getPoolGauge') return ok(zeroAddr)
        if (functionName === 'getBufferAsset') return ok(zeroAddr)
        if (functionName === 'symbol' && address === weth) return ok('WETH')
        if (functionName === 'symbol' && address === alcx) return ok('ALCX')
        if (functionName === 'decimals' && (address === weth || address === alcx)) return ok(18)
        return rpcFail()
      },
      8453: ({ address, functionName, args }) => {
        const arg0 = String(args?.[0] ?? '').toLowerCase()
        if (address === basePool && functionName === 'name') return ok('tETH-wstETH')
        if (address === basePool && functionName === 'symbol') return ok('tETH-wstETH')

        if (functionName === 'getPoolTokenInfo' && arg0 === basePool) {
          return ok([[wsteth, teth], [], [], []])
        }

        if (functionName === 'isVaultPaused') return ok(false)
        if (functionName === 'isPoolPaused') return ok(false)
        if (functionName === 'isPoolInRecoveryMode') return ok(false)
        if (functionName === 'getBufferAsset') return ok(zeroAddr)
        if (functionName === 'symbol' && address === wsteth) return ok('wstETH')
        if (functionName === 'symbol' && address === teth) return ok('tETH')
        if (functionName === 'decimals' && (address === wsteth || address === teth)) return ok(18)
        return rpcFail()
      },
    })

    mswServer.use(
      http.get(MIGRATIONS_URL, () =>
        HttpResponse.json([
          {
            old: `ethereum/v3/${mainnetPool}`,
            new: 'ethereum/v3/0x16B14c92bC1926D64a5Ded68528A5135E4C00d23',
          },
          {
            old: `base/v3/${basePool}`,
            new: 'base/v3/0xc1D4D6608D346a3aCBF1614881A8C11564143970',
          },
        ])
      ),
      http.post(frontierApiUrl, () =>
        HttpResponse.json({
          data: {
            poolGetPools: [
              {
                id: '0x16b14c92bc1926d64a5ded68528a5135e4c00d23',
                chain: GqlChainValues.Mainnet,
                poolTokens: [
                  {
                    index: 0,
                    address: weth,
                    useUnderlyingForAddRemove: null,
                    underlyingToken: null,
                  },
                  {
                    index: 1,
                    address: alcx,
                    useUnderlyingForAddRemove: null,
                    underlyingToken: null,
                  },
                ],
              },
              {
                id: '0xc1d4d6608d346a3acbf1614881a8c11564143970',
                chain: GqlChainValues.Base,
                poolTokens: [
                  {
                    index: 0,
                    address: wsteth,
                    useUnderlyingForAddRemove: null,
                    underlyingToken: null,
                  },
                  {
                    index: 1,
                    address: teth,
                    useUnderlyingForAddRemove: null,
                    underlyingToken: null,
                  },
                ],
              },
            ],
          },
        })
      )
    )

    let now = 1_700_000_000_000
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => now)
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    try {
      // Cold start: Mainnet multicall resolves with all `failure` entries (viem allowFailure behavior)
      const initial = await getPoolMigrations({ getClient, enableCacheInTests: true })
      expect(initial.map(m => m.old.id)).toEqual([basePool])

      const loggedOutput = errorSpy.mock.calls.map(args => args.join(' ')).join('\n')
      expect(loggedOutput).toContain('[REDACTED]')
      expect(loggedOutput).not.toContain(secretKey)

      // Advance 65s (past 1-minute partial TTL, well before 5-minute full TTL) and restore Mainnet
      mainnetHealthy = true
      now += 65_000

      // SWR call triggers background refresh
      await getPoolMigrations({ getClient, enableCacheInTests: true })

      await waitFor(async () => {
        const refreshed = await getPoolMigrations({ getClient, enableCacheInTests: true })
        expect(refreshed.map(m => m.old.id)).toEqual([mainnetPool, basePool])
      })
    } finally {
      nowSpy.mockRestore()
      errorSpy.mockRestore()
      resetPoolMigrationsCacheForTests()
    }
  })

  it('merges partial refreshes with the previous good cache while dropping routes removed from migration.json', async () => {
    const frontierApiUrl = process.env.NEXT_PUBLIC_API_URL || 'https://api.frontier.fi/graphql'
    const zeroAddr = '0x0000000000000000000000000000000000000000'
    vi.stubEnv('NEXT_PUBLIC_MIGRATIONS_FALLBACK', 'false')
    resetPoolMigrationsCacheForTests()

    const mainnetPool = '0x1535d7ca00323aa32bd62aeddf7ca651e4b95966'
    const basePool = '0x2be9d6899432e988a8b71eb80ee29a49521e2cba'
    const monadPool = '0x47a4aaf5bbe897c4558c5780b150535eee6aa58b'

    const weth = '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2'
    const alcx = '0xdbdb4d16eda451d0503b854cf79d55697f90c8df'
    const teth = '0xd09acb80c1e8f2291862c4978a008791c9167003'
    const wsteth = '0xc1cba3fcea344f92d9239c08c0568f6f2f0ee452'
    const ausd = '0x00000000efe302beaa2b3e6e1b18d08d69a9012a'
    const monUsdc = '0x754704bc059f8c67012fed69bc8a327a5aafb603'

    const ok = (result: unknown) => ({ status: 'success' as const, result })
    const fail = () => ({ status: 'failure' as const, error: new Error('rpc down') })

    let mainnetHealthy = true
    let mainnetSymbol = 'MAINNET-INITIAL'
    let baseSymbol = 'BASE-INITIAL'
    let includeMonadRoute = true

    const getClient = createMockOnChainClients({
      1: ({ address, functionName, args }) => {
        if (!mainnetHealthy) return fail()
        const arg0 = String(args?.[0] ?? '').toLowerCase()
        if (address === mainnetPool && functionName === 'name') return ok(mainnetSymbol)
        if (address === mainnetPool && functionName === 'symbol') return ok(mainnetSymbol)

        if (functionName === 'getPoolTokenInfo' && arg0 === mainnetPool) {
          return ok([[weth, alcx], [], [], []])
        }

        if (functionName === 'isVaultPaused') return ok(false)
        if (functionName === 'isPoolPaused') return ok(false)
        if (functionName === 'isPoolInRecoveryMode') return ok(false)
        if (functionName === 'getPoolGauge') return ok(zeroAddr)
        if (functionName === 'getBufferAsset') return ok(zeroAddr)
        if (functionName === 'symbol' && address === weth) return ok('WETH')
        if (functionName === 'symbol' && address === alcx) return ok('ALCX')
        if (functionName === 'decimals' && (address === weth || address === alcx)) return ok(18)
        return fail()
      },
      8453: ({ address, functionName, args }) => {
        const arg0 = String(args?.[0] ?? '').toLowerCase()
        if (address === basePool && functionName === 'name') return ok(baseSymbol)
        if (address === basePool && functionName === 'symbol') return ok(baseSymbol)

        if (functionName === 'getPoolTokenInfo' && arg0 === basePool) {
          return ok([[wsteth, teth], [], [], []])
        }

        if (functionName === 'isVaultPaused') return ok(false)
        if (functionName === 'isPoolPaused') return ok(false)
        if (functionName === 'isPoolInRecoveryMode') return ok(false)
        if (functionName === 'getBufferAsset') return ok(zeroAddr)
        if (functionName === 'symbol' && address === wsteth) return ok('wstETH')
        if (functionName === 'symbol' && address === teth) return ok('tETH')
        if (functionName === 'decimals' && (address === wsteth || address === teth)) return ok(18)
        return fail()
      },
      143: ({ address, functionName, args }) => {
        const arg0 = String(args?.[0] ?? '').toLowerCase()
        if (address === monadPool && functionName === 'name') return ok('MONAD-ROUTE')
        if (address === monadPool && functionName === 'symbol') return ok('MONAD-ROUTE')

        if (functionName === 'getPoolTokenInfo' && arg0 === monadPool) {
          return ok([[ausd, monUsdc], [], [], []])
        }

        if (functionName === 'isVaultPaused') return ok(false)
        if (functionName === 'isPoolPaused') return ok(false)
        if (functionName === 'isPoolInRecoveryMode') return ok(false)
        if (functionName === 'getBufferAsset') return ok(zeroAddr)
        if (functionName === 'symbol' && address === ausd) return ok('AUSD')
        if (functionName === 'symbol' && address === monUsdc) return ok('USDC')
        if (functionName === 'decimals' && (address === ausd || address === monUsdc)) return ok(6)
        return fail()
      },
    })

    mswServer.use(
      http.get(MIGRATIONS_URL, () =>
        HttpResponse.json([
          {
            old: `ethereum/v3/${mainnetPool}`,
            new: 'ethereum/v3/0x16B14c92bC1926D64a5Ded68528A5135E4C00d23',
          },
          {
            old: `base/v3/${basePool}`,
            new: 'base/v3/0xc1D4D6608D346a3aCBF1614881A8C11564143970',
          },
          ...(includeMonadRoute
            ? [
                {
                  old: `monad/v3/${monadPool}`,
                  new: 'monad/v3/0x14884CD9aC81c018E6C5156F8785bD57BeeAB2C5',
                },
              ]
            : []),
        ])
      ),
      http.post(frontierApiUrl, () =>
        HttpResponse.json({
          data: {
            poolGetPools: [
              {
                id: '0x16b14c92bc1926d64a5ded68528a5135e4c00d23',
                chain: GqlChainValues.Mainnet,
                poolTokens: [
                  {
                    index: 0,
                    address: weth,
                    useUnderlyingForAddRemove: null,
                    underlyingToken: null,
                  },
                  {
                    index: 1,
                    address: alcx,
                    useUnderlyingForAddRemove: null,
                    underlyingToken: null,
                  },
                ],
              },
              {
                id: '0xc1d4d6608d346a3acbf1614881a8c11564143970',
                chain: GqlChainValues.Base,
                poolTokens: [
                  {
                    index: 0,
                    address: wsteth,
                    useUnderlyingForAddRemove: null,
                    underlyingToken: null,
                  },
                  {
                    index: 1,
                    address: teth,
                    useUnderlyingForAddRemove: null,
                    underlyingToken: null,
                  },
                ],
              },
              {
                id: '0x14884cd9ac81c018e6c5156f8785bd57beeab2c5',
                chain: GqlChainValues.Monad,
                poolTokens: [
                  {
                    index: 0,
                    address: ausd,
                    useUnderlyingForAddRemove: null,
                    underlyingToken: null,
                  },
                  {
                    index: 1,
                    address: monUsdc,
                    useUnderlyingForAddRemove: null,
                    underlyingToken: null,
                  },
                ],
              },
            ],
          },
        })
      )
    )

    let now = 1_700_000_000_000
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => now)
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    try {
      // Warm healthy cache with all 3 chains
      const initial = await getPoolMigrations({ getClient, enableCacheInTests: true })
      expect(initial.map(m => m.old.id)).toEqual([mainnetPool, basePool, monadPool])

      // 5m later: Mainnet RPC fails completely, Base updates, Monad route is removed from migration.json
      now += 301_000
      mainnetHealthy = false
      baseSymbol = 'BASE-UPDATED'
      includeMonadRoute = false

      // Trigger SWR background refresh
      await getPoolMigrations({ getClient, enableCacheInTests: true })

      // Merged cache preserves Mainnet from previous good cache, updates Base, and drops removed Monad
      await waitFor(async () => {
        const merged = await getPoolMigrations({ getClient, enableCacheInTests: true })

        expect(merged.map(m => `${m.old.id}:${m.old.symbol}`)).toEqual([
          `${mainnetPool}:MAINNET-INITIAL`,
          `${basePool}:BASE-UPDATED`,
        ])
      })

      // Because the refresh was partial, it retries after 1m and picks up Mainnet's recovered state
      now += 61_000
      mainnetHealthy = true
      mainnetSymbol = 'MAINNET-RECOVERED'

      await getPoolMigrations({ getClient, enableCacheInTests: true })

      await waitFor(async () => {
        const recovered = await getPoolMigrations({ getClient, enableCacheInTests: true })

        expect(recovered.map(m => `${m.old.id}:${m.old.symbol}`)).toEqual([
          `${mainnetPool}:MAINNET-RECOVERED`,
          `${basePool}:BASE-UPDATED`,
        ])
      })
    } finally {
      nowSpy.mockRestore()
      errorSpy.mockRestore()
      resetPoolMigrationsCacheForTests()
    }
  })
})

describe('useBalV3MigratablePositions', () => {
  const refetchMock = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()

    useUserAccountMock.mockReturnValue({
      userAddress: USER_ADDRESS,
      isConnected: true,
    })

    usdValueForTokenAddressMock.mockImplementation((address: string, _chain, amount) => {
      const lower = address.toLowerCase()
      const numericAmount = Number(amount)

      if (lower === '0x0bfc9d54fc184518a81162f8fb99c2eaca081202') {
        return String(numericAmount * 3000)
      }

      if (lower === '0xae78736cd615f374d3085123a210448e74fc6393') {
        return String(numericAmount * 3300)
      }

      if (lower === '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2') {
        return String(numericAmount * 3000)
      }

      if (lower === '0xb6fe221fe9eef5aba221c348ba20a1bf5e73624c') {
        return String(numericAmount * 3300)
      }

      if (lower === '0x4200000000000000000000000000000000000006') {
        return String(numericAmount * 3000)
      }

      if (lower === '0xdac17f958d2ee523a2206206994597c13d831ec7') {
        return String(numericAmount * 1)
      }

      if (lower === '0x40d16fc0246ad3160ccc09b8d0d3a2cd28ae6c2f') {
        return String(numericAmount * 1)
      }

      if (lower === '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48') {
        return String(numericAmount * 1)
      }

      if (
        lower === '0x00000000efe302beaa2b3e6e1b18d08d69a9012a' ||
        lower === '0x754704bc059f8c67012fed69bc8a327a5aafb603' ||
        lower === '0xe7cd86e13ac4309349f30b3435a9d337750fc82d'
      ) {
        return String(numericAmount * 1)
      }

      return '0'
    })

    useTokensMock.mockReturnValue({
      usdValueForTokenAddress: usdValueForTokenAddressMock,
    })
  })

  it('detects wallet-only BPT balance and estimates USD value', async () => {
    useReadContractsMock.mockReturnValue({
      data: [
        { status: 'success', result: 2_000_000_000_000_000_000n },
        { status: 'success', result: 0n },
        { status: 'success', result: 10_000_000_000_000_000_000n },
        {
          status: 'success',
          result: [
            [
              '0x0bfc9d54fc184518a81162f8fb99c2eaca081202',
              '0xae78736cd615f374d3085123a210448e74fc6393',
            ],
            [],
            [5_000_000_000_000_000_000n, 5_000_000_000_000_000_000n],
            [5_000_000_000_000_000_000n, 5_000_000_000_000_000_000n],
          ],
        },
      ],
      isLoading: false,
      refetch: refetchMock,
    })

    const { result } = testHook(() => useBalV3MigratablePositions([MAINNET_RETH_WAETHWETH]))

    await waitFor(() => expect(result.current.hasMigratablePositions).toBe(true))

    expect(result.current.migratablePositions).toHaveLength(1)

    expect(result.current.migratablePositions[0]).toEqual({
      migration: MAINNET_RETH_WAETHWETH,
      walletBptBalance: 2_000_000_000_000_000_000n,
      stakedBptBalance: 0n,
      gaugeBalances: [],
      totalBptBalance: 2_000_000_000_000_000_000n,
      estimatedUsdValue: 6300,
    })
  })

  it('detects gauge-staked-only BPT balance', () => {
    useReadContractsMock.mockReturnValue({
      data: [
        { status: 'success', result: 0n },
        { status: 'success', result: 5_000_000_000_000_000_000n },
        { status: 'success', result: 10_000_000_000_000_000_000n },
        {
          status: 'success',
          result: [
            [
              '0x0bfc9d54fc184518a81162f8fb99c2eaca081202',
              '0xae78736cd615f374d3085123a210448e74fc6393',
            ],
            [],
            [4_000_000_000_000_000_000n, 4_000_000_000_000_000_000n],
            [4_000_000_000_000_000_000n, 4_000_000_000_000_000_000n],
          ],
        },
      ],
      isLoading: false,
      refetch: refetchMock,
    })

    const { result } = testHook(() => useBalV3MigratablePositions([MAINNET_RETH_WAETHWETH]))

    expect(result.current.hasMigratablePositions).toBe(true)

    expect(result.current.migratablePositions[0]).toEqual({
      migration: MAINNET_RETH_WAETHWETH,
      walletBptBalance: 0n,
      stakedBptBalance: 5_000_000_000_000_000_000n,
      gaugeBalances: [
        {
          gaugeAddress: MAINNET_RETH_WAETHWETH.old.gaugeAddress!,
          balance: 5_000_000_000_000_000_000n,
        },
      ],
      totalBptBalance: 5_000_000_000_000_000_000n,
      estimatedUsdValue: 12600,
    })
  })

  it('combines wallet + gauge-staked BPT across Mainnet and Base in a single multicall', () => {
    useReadContractsMock.mockReturnValue({
      data: [
        // Mainnet pool (with gauge: 4 calls)
        { status: 'success', result: 1_000_000_000_000_000_000n },
        { status: 'success', result: 3_000_000_000_000_000_000n },
        { status: 'success', result: 10_000_000_000_000_000_000n },
        {
          status: 'success',
          result: [
            [
              '0x0bfc9d54fc184518a81162f8fb99c2eaca081202',
              '0xae78736cd615f374d3085123a210448e74fc6393',
            ],
            [],
            [5_000_000_000_000_000_000n, 5_000_000_000_000_000_000n],
            [5_000_000_000_000_000_000n, 5_000_000_000_000_000_000n],
          ],
        },
        // Base pool (without gauge: 3 calls)
        { status: 'success', result: 2_000_000_000_000_000_000n },
        { status: 'success', result: 4_000_000_000_000_000_000n },
        {
          status: 'success',
          result: [
            [
              '0xb6fe221fe9eef5aba221c348ba20a1bf5e73624c',
              '0xe298b938631f750dd409fb18227c4a23dcdaab9b',
            ],
            [],
            [2_000_000_000_000_000_000n, 2_000_000_000_000_000_000n],
            [2_000_000_000_000_000_000n, 2_000_000_000_000_000_000n],
          ],
        },
      ],
      isLoading: false,
      refetch: refetchMock,
    })

    const { result } = testHook(() =>
      useBalV3MigratablePositions([MAINNET_RETH_WAETHWETH, BASE_NO_GAUGE_POOL])
    )

    expect(useReadContractsMock).toHaveBeenCalledTimes(1)

    const callArg = useReadContractsMock.mock.calls[0]?.[0]

    expect(callArg.allowFailure).toBe(true)
    expect(callArg.query.enabled).toBe(true)
    expect(callArg.contracts).toHaveLength(7)
    expect(callArg.contracts[3].address).toBe(BALANCER_V3_CONTRACTS[1].vault)
    expect(callArg.contracts[6].address).toBe(BALANCER_V3_CONTRACTS[8453].vault)

    expect(result.current.migratablePositions).toHaveLength(2)

    expect(result.current.migratablePositions[0]).toMatchObject({
      walletBptBalance: 1_000_000_000_000_000_000n,
      stakedBptBalance: 3_000_000_000_000_000_000n,
      totalBptBalance: 4_000_000_000_000_000_000n,
      estimatedUsdValue: 12600,
    })

    expect(result.current.migratablePositions[1]).toMatchObject({
      walletBptBalance: 2_000_000_000_000_000_000n,
      stakedBptBalance: 0n,
      totalBptBalance: 2_000_000_000_000_000_000n,
      estimatedUsdValue: 6300,
    })
  })

  it('prices mixed 6-decimal and 18-decimal tokens accurately via underlying fallback', () => {
    const pausedStableMigration = BALV3_MIGRATION_FALLBACKS[0]!

    useReadContractsMock.mockReturnValue({
      data: [
        { status: 'success', result: 250_000_000_000_000_000_000n },
        { status: 'success', result: 250_000_000_000_000_000_000n },
        { status: 'success', result: 1_000_000_000_000_000_000_000n },
        {
          status: 'success',
          result: [
            [
              '0x7bc3485026ac48b6cf9baf0a377477fff5703af8',
              '0xc71ea051a5f82c67adcf634c36ffe6334793d24c',
              '0xd4fa2d31b7968e448877f69a96de69f5de8cd23e',
            ],
            [],
            [300_000_000n, 400_000_000_000_000_000_000n, 300_000_000n],
            [],
          ],
        },
      ],
      isLoading: false,
      refetch: refetchMock,
    })

    const { result } = testHook(() => useBalV3MigratablePositions([pausedStableMigration]))

    expect(result.current.migratablePositions).toHaveLength(1)

    expect(result.current.migratablePositions[0]).toMatchObject({
      walletBptBalance: 250_000_000_000_000_000_000n,
      stakedBptBalance: 250_000_000_000_000_000_000n,
      totalBptBalance: 500_000_000_000_000_000_000n,
      estimatedUsdValue: 500,
    })
  })

  it('detects Monad (chainId 143) Balancer V3 position and estimates USD via underlying fallback', () => {
    const monadMigration = BALV3_MIGRATION_FALLBACKS[1]!

    useReadContractsMock.mockReturnValue({
      data: [
        { status: 'success', result: 200_000_000_000_000_000_000n },
        { status: 'success', result: 1_000_000_000_000_000_000_000n },
        {
          status: 'success',
          result: [
            [
              '0x4e8aaecce10ad9394e96fe5f2bd4e587a7b04298',
              '0x82c370ba90e38ef6acd8b1b078d34fd86fc6bac9',
              '0x8d5c2df3eef09088fcccf3376d8ecd0dd505f642',
            ],
            [],
            [300_000_000n, 400_000_000n, 300_000_000n],
            [],
          ],
        },
      ],
      isLoading: false,
      refetch: refetchMock,
    })

    const { result } = testHook(() => useBalV3MigratablePositions([monadMigration]))

    const callArg = useReadContractsMock.mock.calls[0]?.[0]
    expect(callArg.contracts).toHaveLength(3)
    expect(callArg.contracts[0].chainId).toBe(143)
    expect(callArg.contracts[2].chainId).toBe(143)
    expect(callArg.contracts[2].address).toBe(BALANCER_V3_CONTRACTS[143].vault)

    expect(result.current.migratablePositions).toHaveLength(1)

    expect(result.current.migratablePositions[0]).toMatchObject({
      migration: monadMigration,
      walletBptBalance: 200_000_000_000_000_000_000n,
      stakedBptBalance: 0n,
      totalBptBalance: 200_000_000_000_000_000_000n,
      estimatedUsdValue: 200,
    })
  })

  it('filters out 0n and failed balance reads', () => {
    useReadContractsMock.mockReturnValue({
      data: [
        { status: 'success', result: 0n },
        { status: 'success', result: 0n },
        { status: 'success', result: 10_000_000_000_000_000_000n },
        { status: 'failure', error: new Error('revert') },
        { status: 'failure', error: new Error('rpc error') },
        { status: 'success', result: 4_000_000_000_000_000_000n },
        { status: 'failure', error: new Error('revert') },
      ],
      isLoading: false,
      refetch: refetchMock,
    })

    const { result } = testHook(() =>
      useBalV3MigratablePositions([MAINNET_RETH_WAETHWETH, BASE_NO_GAUGE_POOL])
    )

    expect(result.current.hasMigratablePositions).toBe(false)
    expect(result.current.migratablePositions).toEqual([])
  })

  it('makes zero RPC calls when wallet is disconnected or migrations list is empty', () => {
    useUserAccountMock.mockReturnValue({
      userAddress: '',
      isConnected: false,
    })

    useReadContractsMock.mockReturnValue({
      data: [{ status: 'success', result: 999n }],
      isLoading: true,
      refetch: refetchMock,
    })

    const { result: disconnectedResult } = testHook(() =>
      useBalV3MigratablePositions([MAINNET_RETH_WAETHWETH])
    )

    expect(useReadContractsMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        query: { enabled: false },
        contracts: [],
      })
    )

    expect(disconnectedResult.current.hasMigratablePositions).toBe(false)
    expect(disconnectedResult.current.migratablePositions).toEqual([])
    expect(disconnectedResult.current.isLoading).toBe(false)

    useUserAccountMock.mockReturnValue({
      userAddress: USER_ADDRESS,
      isConnected: true,
    })

    const { result: emptyMigrationsResult } = testHook(() => useBalV3MigratablePositions([]))

    expect(useReadContractsMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        query: { enabled: false },
        contracts: [],
      })
    )

    expect(emptyMigrationsResult.current.hasMigratablePositions).toBe(false)
    expect(emptyMigrationsResult.current.migratablePositions).toEqual([])
  })

  it('falls back to underlyingToken price and never drops a funded position if USD valuation fails', () => {
    // Wrapped waEthWETH returns '0', so hook must fall back to underlying WETH
    usdValueForTokenAddressMock.mockImplementation((address: string, chain, amount) => {
      if (
        chain === GqlChainValues.Mainnet &&
        address.toLowerCase() === '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2'
      ) {
        return String(Number(amount) * 3000)
      }

      return '0'
    })

    useReadContractsMock.mockReturnValue({
      data: [
        { status: 'success', result: 1_000_000_000_000_000_000n },
        { status: 'success', result: 0n },
        { status: 'success', result: 10_000_000_000_000_000_000n },
        {
          status: 'success',
          result: [
            [
              '0x0bfc9d54fc184518a81162f8fb99c2eaca081202',
              '0xae78736cd615f374d3085123a210448e74fc6393',
            ],
            [],
            [10_000_000_000_000_000_000n, 10_000_000_000_000_000_000n],
            [10_000_000_000_000_000_000n, 10_000_000_000_000_000_000n],
          ],
        },
        // Base pool has failed totalSupply & getPoolTokenInfo calls
        { status: 'success', result: 2_500_000_000_000_000_000n },
        { status: 'failure', error: new Error('totalSupply failed') },
        { status: 'failure', error: new Error('getPoolTokenInfo failed') },
      ],
      isLoading: false,
      refetch: refetchMock,
    })

    const { result } = testHook(() =>
      useBalV3MigratablePositions([MAINNET_RETH_WAETHWETH, BASE_NO_GAUGE_POOL])
    )

    expect(result.current.migratablePositions).toHaveLength(2)

    expect(result.current.migratablePositions[0]).toMatchObject({
      totalBptBalance: 1_000_000_000_000_000_000n,
      estimatedUsdValue: 3000,
    })

    expect(result.current.migratablePositions[1]).toMatchObject({
      totalBptBalance: 2_500_000_000_000_000_000n,
      estimatedUsdValue: 0,
    })
  })

  it('keeps funded position with 0 estimatedUsdValue if price lookup throws', () => {
    usdValueForTokenAddressMock.mockImplementation(() => {
      throw new Error('price lookup failure')
    })

    useReadContractsMock.mockReturnValue({
      data: [
        { status: 'success', result: 1_000_000_000_000_000_000n },
        { status: 'success', result: 0n },
        { status: 'success', result: 1_000_000_000_000_000_000n },
        {
          status: 'success',
          result: [
            ['0x0bfc9d54fc184518a81162f8fb99c2eaca081202'],
            [],
            [1_000_000_000_000_000_000n],
            [1_000_000_000_000_000_000n],
          ],
        },
      ],
      isLoading: false,
      refetch: refetchMock,
    })

    const { result } = testHook(() => useBalV3MigratablePositions([MAINNET_RETH_WAETHWETH]))

    expect(result.current.hasMigratablePositions).toBe(true)
    expect(result.current.migratablePositions).toHaveLength(1)

    expect(result.current.migratablePositions[0]).toMatchObject({
      totalBptBalance: 1_000_000_000_000_000_000n,
      estimatedUsdValue: 0,
    })
  })

  it('detects V2 ComposableStable multi-gauge positions and values USD via getActualSupply and BPT-slot filtering', () => {
    const v2ComposableVaultAssets = [
      '0x40d16fc0246ad3160ccc09b8d0d3a2cd28ae6c2f',
      '0x8353157092ed8be69a9df8f95af097bbf33cb2af',
      '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
      '0xdac17f958d2ee523a2206206994597c13d831ec7',
    ] as const

    const v2Composable: PoolMigration = {
      old: {
        protocol: 2,
        chainId: 1,
        id: '0x8353157092ed8be69a9df8f95af097bbf33cb2af',
        poolId: '0x8353157092ed8be69a9df8f95af097bbf33cb2af0000000000000000000005d9',
        name: 'Balancer GHO/USDT/USDC',
        symbol: 'GHO/USDT/USDC',
        type: 'COMPOSABLE_STABLE',
        v2PoolKind: 'composableStable',
        bptIndex: 1,
        vaultAssets: [...v2ComposableVaultAssets],
        gaugeAddress: '0xf720e9133a5e8f81450226755469a473a134f212',
        gaugeAddresses: [
          '0xf720e9133a5e8f81450226755469a473a134f212',
          '0x1111111111111111111111111111111111111111',
        ],
        isPaused: false,
        isInRecoveryMode: true,
        tokens: [
          {
            index: 0,
            address: '0x40d16fc0246ad3160ccc09b8d0d3a2cd28ae6c2f',
            symbol: 'GHO',
            decimals: 18,
          },
          {
            index: 2,
            address: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
            symbol: 'USDC',
            decimals: 6,
          },
          {
            index: 3,
            address: '0xdac17f958d2ee523a2206206994597c13d831ec7',
            symbol: 'USDT',
            decimals: 6,
          },
        ],
      },
      new: {
        protocol: 3,
        chainId: 1,
        id: '0x86e0c250e5163a727a2785850c5884f48204136c',
      },
    }

    // Calls: wallet, gauge1, gauge2, totalSupply, getActualSupply, VaultV2.getPoolTokens
    useReadContractsMock.mockReturnValue({
      data: [
        { status: 'success', result: 100_000_000_000_000_000_000n },
        { status: 'success', result: 200_000_000_000_000_000_000n },
        { status: 'success', result: 200_000_000_000_000_000_000n },
        // Preminted totalSupply is huge, getActualSupply returns circulating 1000 BPT
        { status: 'success', result: 1_000_000_000_000_000_000_000_000_000n },
        { status: 'success', result: 1_000_000_000_000_000_000_000n },
        {
          status: 'success',
          result: [
            v2ComposableVaultAssets,
            [
              400_000_000_000_000_000_000n, // 400 GHO
              999_999_000_000_000_000_000_000_000n, // Vault BPT slot (must be skipped)
              300_000_000n, // 300 USDC
              300_000_000n, // 300 USDT
            ],
            12345n,
          ],
        },
      ],
      isLoading: false,
      refetch: refetchMock,
    })

    const { result } = testHook(() => useBalV3MigratablePositions([v2Composable]))

    const callArg = useReadContractsMock.mock.calls[0]?.[0]
    expect(callArg.contracts).toHaveLength(6)
    expect(callArg.contracts[4].functionName).toBe('getActualSupply')
    expect(callArg.contracts[5].address).toBe(BALANCER_V2_CONTRACTS[1].vault)

    expect(result.current.migratablePositions).toHaveLength(1)

    expect(result.current.migratablePositions[0]).toMatchObject({
      walletBptBalance: 100_000_000_000_000_000_000n,
      stakedBptBalance: 400_000_000_000_000_000_000n,
      totalBptBalance: 500_000_000_000_000_000_000n,
      gaugeBalances: [
        {
          gaugeAddress: '0xf720e9133a5e8f81450226755469a473a134f212',
          balance: 200_000_000_000_000_000_000n,
        },
        {
          gaugeAddress: '0x1111111111111111111111111111111111111111',
          balance: 200_000_000_000_000_000_000n,
        },
      ],
      // User holds 500/1000 = 50% of (400 GHO + 300 USDC + 300 USDT) = $500
      estimatedUsdValue: 500,
    })
  })

  it('detects Aave stkABPTv2 stake when cooldownSeconds === 0 and excludes locked stake when cooldown > 0 outside window', () => {
    const v2AaveVaultAssets = [
      '0x7fc66500c84a76ad7e9c93437bfc5ac33e2ddae9',
      '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2',
    ] as const

    const v2AavePool: PoolMigration = {
      old: {
        protocol: 2,
        chainId: 1,
        id: '0x3de27efa2f1aa663ae5d458857e731c129069f29',
        poolId: '0x3de27efa2f1aa663ae5d458857e731c129069f29000200000000000000000588',
        name: 'Balancer 20wstETH-80AAVE',
        symbol: '20wstETH-80AAVE',
        type: 'WEIGHTED',
        v2PoolKind: 'standard',
        vaultAssets: [...v2AaveVaultAssets],
        aaveStakeToken: '0x9eda81c21c273a82be9bbc19b6a6182212068101',
        isPaused: false,
        isInRecoveryMode: true,
        tokens: [
          {
            index: 0,
            address: '0x7fc66500c84a76ad7e9c93437bfc5ac33e2ddae9',
            symbol: 'AAVE',
            decimals: 18,
          },
          {
            index: 1,
            address: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2',
            symbol: 'WETH',
            decimals: 18,
          },
        ],
      },
      new: {
        protocol: 3,
        chainId: 1,
        id: '0x9f1e29bb3148a3474a57a2900f155a9bb426ff0a',
      },
    }

    // Calls: wallet, aave(balanceOf, getCooldownSeconds, UNSTAKE_WINDOW, inPostSlashingPeriod, stakersCooldowns, previewRedeem), totalSupply, getPoolTokens
    useReadContractsMock.mockReturnValue({
      data: [
        { status: 'success', result: 1_000_000_000_000_000_000n },
        { status: 'success', result: 4_000_000_000_000_000_000n }, // stkABPTv2 shares
        { status: 'success', result: 0n }, // getCooldownSeconds() === 0
        { status: 'success', result: 172_800n }, // UNSTAKE_WINDOW
        { status: 'success', result: false }, // inPostSlashingPeriod
        { status: 'success', result: [0n, 0n] }, // stakersCooldowns
        { status: 'success', result: 1_000_000_000_000_000_000n }, // previewRedeem(1e18) = 1:1
        { status: 'success', result: 10_000_000_000_000_000_000n },
        {
          status: 'success',
          result: [
            v2AaveVaultAssets,
            [0n, 2_000_000_000_000_000_000n], // 2 WETH = $6000 total
            1n,
          ],
        },
      ],
      isLoading: false,
      refetch: refetchMock,
    })

    const { result } = testHook(() => useBalV3MigratablePositions([v2AavePool]))

    expect(result.current.migratablePositions).toHaveLength(1)

    expect(result.current.migratablePositions[0]).toMatchObject({
      walletBptBalance: 1_000_000_000_000_000_000n,
      stakedBptBalance: 4_000_000_000_000_000_000n,
      totalBptBalance: 5_000_000_000_000_000_000n,
      estimatedUsdValue: 3000,
      aaveStake: {
        stakeTokenAddress: '0x9eda81c21c273a82be9bbc19b6a6182212068101',
        sharesBalance: 4_000_000_000_000_000_000n,
        bptBalance: 4_000_000_000_000_000_000n,
        cooldownSeconds: 0n,
        canRedeemImmediately: true,
      },
    })

    // Non-zero cooldown with no active unstake window cannot be redeemed immediately
    expect(
      canRedeemAaveStakeWithoutWaiting(
        {
          sharesBalance: 4_000_000_000_000_000_000n,
          cooldownSeconds: 1_728_000n,
          unstakeWindow: 172_800n,
          cooldownTimestamp: 0n,
          cooldownAmount: 0n,
          inPostSlashingPeriod: false,
        },
        1_700_000_000n
      )
    ).toBe(false)

    // Active cooldown window IS immediately redeemable even with non-zero cooldownSeconds
    expect(
      isAaveCooldownWindowActive(
        {
          sharesBalance: 4_000_000_000_000_000_000n,
          cooldownSeconds: 1_728_000n,
          unstakeWindow: 172_800n,
          cooldownTimestamp: 1_698_000_000n,
          cooldownAmount: 4_000_000_000_000_000_000n,
          inPostSlashingPeriod: false,
        },
        1_699_728_100n
      )
    ).toBe(true)

    // Locked stake with zero wallet balance should not surface as an immediately migratable position
    useReadContractsMock.mockReturnValue({
      data: [
        { status: 'success', result: 0n },
        { status: 'success', result: 4_000_000_000_000_000_000n },
        { status: 'success', result: 1_728_000n }, // 20-day cooldown
        { status: 'success', result: 172_800n },
        { status: 'success', result: false },
        { status: 'success', result: [0n, 0n] },
        { status: 'success', result: 1_000_000_000_000_000_000n },
        { status: 'success', result: 10_000_000_000_000_000_000n },
        { status: 'success', result: [v2AaveVaultAssets, [0n, 2n], 1n] },
      ],
      isLoading: false,
      refetch: refetchMock,
    })

    const { result: lockedResult } = testHook(() => useBalV3MigratablePositions([v2AavePool]))
    expect(lockedResult.current.migratablePositions).toEqual([])
  })
})

describe('PoolMigrationsProvider', () => {
  beforeEach(() => {
    vi.clearAllMocks()

    useUserAccountMock.mockReturnValue({
      userAddress: USER_ADDRESS,
      isConnected: true,
    })

    usdValueForTokenAddressMock.mockReturnValue('0')

    useTokensMock.mockReturnValue({
      usdValueForTokenAddress: usdValueForTokenAddressMock,
    })

    useReadContractsMock.mockReturnValue({
      data: [
        { status: 'success', result: 1_000_000_000_000_000_000n },
        { status: 'success', result: 0n },
        { status: 'success', result: 1_000_000_000_000_000_000n },
        { status: 'failure', error: new Error('unavailable') },
      ],
      isLoading: false,
      refetch: vi.fn(),
    })
  })

  it('supports case-insensitive source and target lookups across Spec pool types and exposes migratable positions', () => {
    const migrations = [
      MAINNET_RETH_WAETHWETH,
      SURGE_TETH_WSTETH,
      OSETH_WAWETH,
      PRL_WETH_80_20,
      BASE_NO_GAUGE_POOL,
    ]

    const wrapper = ({ children }: PropsWithChildren) => (
      <PoolMigrationsProvider poolMigrations={migrations}>{children}</PoolMigrationsProvider>
    )

    const { result } = renderHook(() => usePoolMigrations(), { wrapper })

    expect(result.current.poolMigrations).toEqual(migrations)

    expect(
      result.current.getMigrationBySource(1, '0x9ED5175AECB6653C1BDAA19793C16FD74FBEEB37')
    ).toEqual(SURGE_TETH_WSTETH)

    expect(
      result.current.getMigrationBySource(1, '0x1846C6CBE0D433E152FA358E5FF27968E18BCE7C')
    ).toEqual(PRL_WETH_80_20)

    expect(
      result.current.getMigrationBySource(8453, '0xB7B8B3AFC010169779C5C2385EC0EB0477FE3347')
    ).toEqual(BASE_NO_GAUGE_POOL)

    expect(
      result.current.getMigrationsForTarget(1, '0x0A22EAE1008C218D22C27A00B6F712483E32229A')
    ).toEqual([MAINNET_RETH_WAETHWETH])

    expect(
      result.current.getMigrationsForTarget(8453, '0x0A22EAE1008C218D22C27A00B6F712483E32229A')
    ).toEqual([])

    expect(result.current.hasMigratablePositions).toBe(true)
    expect(result.current.migratablePositions).toHaveLength(1)
  })
})

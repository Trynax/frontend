import { mswServer } from '@repo/lib/test/msw/server'
import { http, HttpResponse } from 'msw'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  BALV3_MIGRATION_FALLBACKS,
  getPoolMigrations,
  isValidExpandedPoolMigration,
  parseCompactMigrationItem,
  PoolMigration,
} from './getPoolMigrations'

const MIGRATIONS_URL =
  'https://raw.githubusercontent.com/frontier-fi/metadata/main/pools/migration.json'

const OTHER_ADDRESS = '0x000000000000000000000000000000000000dead'

function validMigration(): PoolMigration {
  // Base tETH / waBaswstETH route: two tokens, one ERC-4626 wrapper with an underlying token
  return structuredClone(BALV3_MIGRATION_FALLBACKS[2]!)
}

type MutableEntry = {
  old: Record<string, any>
  new: Record<string, any>
}

function invalidMigration(mutate: (entry: MutableEntry) => void): unknown {
  const entry = validMigration() as unknown as MutableEntry
  mutate(entry)
  return entry
}

function validV2StandardMigration(): PoolMigration {
  return {
    old: {
      protocol: 2,
      chainId: 1,
      id: '0x3de27efa2f1aa663ae5d458857e731c129069f29',
      poolId: '0x3de27efa2f1aa663ae5d458857e731c129069f29000200000000000000000588',
      name: 'Balancer 20wstETH-80AAVE',
      symbol: '20wstETH-80AAVE',
      type: 'WEIGHTED',
      v2PoolKind: 'standard',
      vaultAssets: [
        '0x7fc66500c84a76ad7e9c93437bfc5ac33e2ddae9',
        '0x7f39c581f595b53c5cb19bd0b3f8da6c935e2ca0',
      ],
      aaveStakeToken: '0x9eda81c21c273a82be9bbc19b6a6182212068101',
      isPaused: false,
      isInRecoveryMode: true,
      tokens: [
        {
          index: 0,
          address: '0x7fc66500c84a76ad7e9c93437bfc5ac33e2ddae9',
          symbol: 'AAVE',
          decimals: 18,
          isErc4626: false,
          unwrapOnExit: false,
        },
        {
          index: 1,
          address: '0x7f39c581f595b53c5cb19bd0b3f8da6c935e2ca0',
          symbol: 'wstETH',
          decimals: 18,
          isErc4626: false,
          unwrapOnExit: false,
        },
      ],
    },
    new: {
      protocol: 3,
      chainId: 1,
      id: '0x9f1e29bb3148a3474a57a2900f155a9bb426ff0a',
    },
  }
}

function validV2ComposableStableMigration(): PoolMigration {
  return {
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
      vaultAssets: [
        '0x40d16fc0246ad3160ccc09b8d0d3a2cd28ae6c2f',
        '0x8353157092ed8be69a9df8f95af097bbf33cb2af',
        '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
        '0xdac17f958d2ee523a2206206994597c13d831ec7',
      ],
      gaugeAddress: '0xf720e9133a5e8f81450226755469a473a134f212',
      gaugeAddresses: ['0xf720e9133a5e8f81450226755469a473a134f212'],
      isPaused: false,
      isInRecoveryMode: true,
      tokens: [
        {
          index: 0,
          address: '0x40d16fc0246ad3160ccc09b8d0d3a2cd28ae6c2f',
          symbol: 'GHO',
          decimals: 18,
          isErc4626: false,
          unwrapOnExit: false,
        },
        {
          index: 2,
          address: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
          symbol: 'USDC',
          decimals: 6,
          isErc4626: false,
          unwrapOnExit: false,
        },
        {
          index: 3,
          address: '0xdac17f958d2ee523a2206206994597c13d831ec7',
          symbol: 'USDT',
          decimals: 6,
          isErc4626: false,
          unwrapOnExit: false,
        },
      ],
    },
    new: {
      protocol: 3,
      chainId: 1,
      id: '0x86e0c250e5163a727a2785850c5884f48204136c',
    },
  }
}

function invalidV2Migration(
  base: () => PoolMigration,
  mutate: (entry: MutableEntry) => void
): unknown {
  const entry = base() as unknown as MutableEntry
  mutate(entry)
  return entry
}

describe('isValidExpandedPoolMigration', () => {
  it('accepts every built-in fallback route and valid expanded V2 routes', () => {
    expect(BALV3_MIGRATION_FALLBACKS.length).toBeGreaterThan(0)

    for (const migration of BALV3_MIGRATION_FALLBACKS) {
      expect(isValidExpandedPoolMigration(migration)).toBe(true)
    }

    expect(isValidExpandedPoolMigration(validV2StandardMigration())).toBe(true)
    expect(isValidExpandedPoolMigration(validV2ComposableStableMigration())).toBe(true)
  })

  it.each<[string, unknown]>([
    ['a non-object entry', 'base/v3/0x2be9d6899432e988a8b71eb80ee29a49521e2cba'],
    ['a missing token list', invalidMigration(entry => delete entry.old.tokens)],
    ['an empty token list', invalidMigration(entry => (entry.old.tokens = []))],
    ['a token without decimals', invalidMigration(entry => delete entry.old.tokens[0].decimals)],
    [
      'a token with fractional decimals',
      invalidMigration(entry => (entry.old.tokens[0].decimals = 6.5)),
    ],
    ['a malformed token address', invalidMigration(entry => (entry.old.tokens[1].address = '0x1'))],
    [
      'tokens sharing a vault index',
      invalidMigration(entry => (entry.old.tokens[1].index = entry.old.tokens[0].index)),
    ],
    [
      'an unwrapping token without its underlying token',
      invalidMigration(entry => {
        entry.old.tokens[0].unwrapOnExit = true
        delete entry.old.tokens[0].underlyingToken
      }),
    ],
    [
      'a malformed underlying token',
      invalidMigration(entry => (entry.old.tokens[0].underlyingToken.decimals = '18')),
    ],
    ['a malformed source pool id', invalidMigration(entry => (entry.old.id = 'not-an-address'))],
    ['a missing source symbol', invalidMigration(entry => (entry.old.symbol = ''))],
    ['a malformed gauge address', invalidMigration(entry => (entry.old.gaugeAddress = '0xabc'))],
    ['a non-boolean paused flag', invalidMigration(entry => (entry.old.isPaused = 'true'))],
    [
      'a non-boolean vault paused flag',
      invalidMigration(entry => (entry.old.isVaultPaused = 'true')),
    ],
    [
      'a V2 source pool missing V2 vault metadata',
      invalidMigration(entry => (entry.old.protocol = 2)),
    ],
    [
      'a V2 source pool missing poolId',
      invalidV2Migration(validV2StandardMigration, entry => delete entry.old.poolId),
    ],
    [
      'a V2 composableStable pool missing bptIndex',
      invalidV2Migration(validV2ComposableStableMigration, entry => delete entry.old.bptIndex),
    ],
    [
      'a V2 standard pool with bptIndex set',
      invalidV2Migration(validV2StandardMigration, entry => (entry.old.bptIndex = 0)),
    ],
    [
      'a V2 source pool on an unsupported chain (Monad)',
      invalidV2Migration(validV2StandardMigration, entry => {
        entry.old.chainId = 143
        entry.new.chainId = 143
      }),
    ],
    [
      'a V2 source pool with a malformed aaveStakeToken',
      invalidV2Migration(validV2StandardMigration, entry => (entry.old.aaveStakeToken = '0x123')),
    ],
    [
      'a source chain without Balancer V3 routers configured',
      invalidMigration(entry => {
        entry.old.chainId = 42161
        entry.new.chainId = 42161
      }),
    ],
    ['a malformed target pool id', invalidMigration(entry => (entry.new.id = OTHER_ADDRESS + '0'))],
    ['a target pool that is not V3', invalidMigration(entry => (entry.new.protocol = 2))],
    ['a target on another chain', invalidMigration(entry => (entry.new.chainId = 1))],
  ])('rejects %s', (_, entry) => {
    expect(isValidExpandedPoolMigration(entry)).toBe(false)
  })
})

describe('parseCompactMigrationItem', () => {
  it('rejects a pair whose source and target are on different chains', () => {
    expect(
      parseCompactMigrationItem({
        old: 'ethereum/v3/0x9ed5175aecb6653c1bdaa19793c16fd74fbeeb37',
        new: 'base/v3/0xc1d4d6608d346a3acbf1614881a8c11564143970',
      })
    ).toBeUndefined()
  })

  it('accepts V2 source pairs with optional gauges and aaveStakeToken and rejects unsupported V2 chains or targets', () => {
    expect(
      parseCompactMigrationItem({
        old: 'ethereum/v2/0x3de27efa2f1aa663ae5d458857e731c129069f29',
        new: 'ethereum/v3/0x9F1e29bb3148a3474A57A2900f155a9bb426fF0a',
        gauges: ['0x4e3c048beea718d5bc877d9055b93b01c83631c3'],
        aaveStakeToken: '0x9eDA81C21C273a82BE9Bbc19B6A6182212068101',
      })
    ).toEqual({
      old: {
        protocol: 2,
        gqlChain: 'MAINNET',
        chainId: 1,
        id: '0x3de27efa2f1aa663ae5d458857e731c129069f29',
      },
      new: {
        protocol: 3,
        gqlChain: 'MAINNET',
        chainId: 1,
        id: '0x9f1e29bb3148a3474a57a2900f155a9bb426ff0a',
      },
      gauges: ['0x4e3c048beea718d5bc877d9055b93b01c83631c3'],
      aaveStakeToken: '0x9eda81c21c273a82be9bbc19b6a6182212068101',
    })

    // Monad does not have Balancer V2
    expect(
      parseCompactMigrationItem({
        old: 'monad/v2/0x3de27efa2f1aa663ae5d458857e731c129069f29',
        new: 'monad/v3/0x9f1e29bb3148a3474a57a2900f155a9bb426ff0a',
      })
    ).toBeUndefined()

    // Target pool must always be Frontier V3
    expect(
      parseCompactMigrationItem({
        old: 'ethereum/v2/0x3de27efa2f1aa663ae5d458857e731c129069f29',
        new: 'ethereum/v2/0x9f1e29bb3148a3474a57a2900f155a9bb426ff0a',
      })
    ).toBeUndefined()
  })
})

describe('getPoolMigrations', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('keeps valid expanded entries and drops malformed ones', async () => {
    vi.stubEnv('NEXT_PUBLIC_MIGRATIONS_FALLBACK', 'false')

    const withoutTokens = invalidMigration(entry => delete entry.old.tokens)
    const crossChain = invalidMigration(entry => (entry.new.chainId = 1))
    const valid = validMigration()

    mswServer.use(
      http.get(MIGRATIONS_URL, () => HttpResponse.json([withoutTokens, valid, crossChain]))
    )

    expect(await getPoolMigrations()).toEqual([valid])
  })

  it('returns no routes when every expanded entry is malformed', async () => {
    vi.stubEnv('NEXT_PUBLIC_MIGRATIONS_FALLBACK', 'false')

    mswServer.use(
      http.get(MIGRATIONS_URL, () =>
        HttpResponse.json([invalidMigration(entry => (entry.old.id = 'not-an-address'))])
      )
    )

    expect(await getPoolMigrations()).toEqual([])
  })
})

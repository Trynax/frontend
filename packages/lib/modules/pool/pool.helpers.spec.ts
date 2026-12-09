import { Pool } from './pool.types'
import { getApiPoolMock } from './__mocks__/api-mocks/api-mocks'
import { v3SepoliaNestedBoostedMock } from './__mocks__/api-mocks/v3SepoliaNestedBoostedMock'
import { auraBal, staBALv2Nested } from './__mocks__/pool-examples/nested'
import { supportsNestedActions } from './actions/LiquidityActionHelpers'
import {
  getActionableTokenSymbol,
  getPoolActionableTokens,
  getStandardRootTokens,
  isStandardOrUnderlyingRootToken,
} from './pool-tokens.utils'
import { sDAIWeighted } from './__mocks__/pool-examples/flat'
import { subDays } from 'date-fns'
import {
  getPoolAddBlockedReason,
  hasReviewedHook,
  shouldBlockAddLiquidity,
  getPoolActivityDateCaption,
  getPoolActivityTitle,
} from './pool.helpers'
import {
  stableSurgeBoosted,
  usdcUsdtAaveBoosted,
  v3SepoliaNestedBoosted,
} from './__mocks__/pool-examples/boosted'
import { GqlChainValues } from '@repo/lib/shared/services/api/graphql-enums'
import { PROJECT_CONFIG } from '@repo/lib/config/getProjectConfig'
import { zeroAddress } from 'viem'

describe('getPoolActionableTokens', () => {
  it('when nested pool supports nested actions (default behavior)', () => {
    const pool = getApiPoolMock(staBALv2Nested)
    const result = getPoolActionableTokens(pool)
    expect(result.map(t => t.symbol)).toEqual(['USDT', 'USDC', 'WXDAI', 'WETH', 'WBTC']) // contains 'staBAL3' nested tokens (USDT, USDC, WXDAI)
  })

  it('when nested pool does not support nested actions (poolId in disallowNestedActions)', () => {
    const pool = getApiPoolMock(auraBal)
    const result = getPoolActionableTokens(pool)
    expect(result.map(t => t.symbol)).toEqual(['B-80BAL-20WETH', 'auraBAL']) // BPTs should be used to add
  })
})

it('supportsNestedActions', () => {
  const pool = {
    id: '0x12345',
  } as unknown as Pool

  expect(supportsNestedActions(pool)).toBeFalsy()

  expect(
    supportsNestedActions(
      // Chain with nested actions enabled by default
      {
        ...fakeNestedPool('0xdacf5fa19b1f720111609043ac67a9818262850c000000000000000000000635'),
        chain: GqlChainValues.Arbitrum as any,
      }
    )
  ).toBeTruthy()

  expect(
    supportsNestedActions(
      // Balancer 80 BAL 20 WETH auraBAL',
      fakeNestedPool('0x3dd0843a028c86e0b760b1a76929d1c5ef93a2dd000200000000000000000249')
    )
  ).toBeFalsy()
})

it('disables nested liquidity actions on Frontier Mainnet, Base, Monad, and Sepolia', () => {
  const nested = fakeNestedPool('0x12345')
  expect(supportsNestedActions({ ...nested, chain: GqlChainValues.Mainnet })).toBe(false)
  expect(supportsNestedActions({ ...nested, chain: GqlChainValues.Base })).toBe(false)
  expect(supportsNestedActions({ ...nested, chain: GqlChainValues.Monad })).toBe(false)
  expect(supportsNestedActions({ ...nested, chain: GqlChainValues.Sepolia })).toBe(false)
})

function fakeNestedPool(poolId: string): Pool {
  return {
    id: poolId, // Balancer 80 BAL 20 WETH auraBAL',
    chain: GqlChainValues.Mainnet,
    poolTokens: [
      {
        hasNestedPool: true,
      },
    ],
  } as unknown as Pool
}

describe('pool helper', async () => {
  const pool = v3SepoliaNestedBoostedMock // Sepolia 50% WETH - 50% boosted USDC/USDT

  const wethAddress = '0x7b79995e5f793a07bc00c21412e50ecae098e7f9' // root token
  const usdcSepoliaAddress = '0x94a9d9ac8a22534e3faca9f4e7f2e2cf85d5e4c8' // underlying token
  const usdtSepoliaAddress = '0xaa8e23fb1079ea71e0a56f48a2aa51851d8433d0' // underlying token

  it('uses root tokens when nested actions are unavailable on Sepolia', async () => {
    const poolActionableTokens = getPoolActionableTokens(pool)

    expect(poolActionableTokens.map(t => t.address).sort()).toEqual([
      '0x59fa488dda749cdd41772bb068bb23ee955a6d7a',
      wethAddress,
    ])
  })

  it('isStandardRootToken', async () => {
    expect(isStandardOrUnderlyingRootToken(pool, wethAddress)).toBeTruthy()
    expect(isStandardOrUnderlyingRootToken(pool, usdcSepoliaAddress)).toBeFalsy()
    expect(isStandardOrUnderlyingRootToken(pool, usdtSepoliaAddress)).toBeFalsy()
  })

  it('getStandardRootTokens', async () => {
    const poolActionableTokens = getPoolActionableTokens(pool)

    const standardRootTokens = getStandardRootTokens(pool, poolActionableTokens)
    expect(standardRootTokens.map(t => t.address).sort()).toEqual([wethAddress]) // only WETH is a standard root token
  })

  it('getActionableTokenSymbol ', async () => {
    expect(getActionableTokenSymbol(wethAddress, pool)).toEqual('WETH')
  })
})

describe('shouldBlockAddLiquidity', () => {
  describe('v2 pool with ERC4626 token', () => {
    it('should block liquidity if one of the tokens is not allowed', () => {
      const pool = getApiPoolMock(sDAIWeighted)
      getPoolToken(pool, 0).isAllowed = false

      expect(shouldBlockAddLiquidity(pool)).toBe(true)
      expect(getPoolAddBlockedReason(pool)).toHaveLength(1)
    })

    it('does not treat non-API pool types as managed (Frontier has no INVESTMENT)', () => {
      const pool = getApiPoolMock(sDAIWeighted)
      // Managed / Investment helpers always return false for Frontier
      expect(shouldBlockAddLiquidity(pool)).toBe(false)
    })

    it('should not block liquidity if all tokens are allowed', () => {
      const pool = getApiPoolMock(sDAIWeighted)
      getPoolToken(pool, 0).isAllowed = true

      expect(shouldBlockAddLiquidity(pool)).toBe(false)
    })
  })

  describe('v3 pool with ERC4626 tokens', () => {
    it('Should not block liquidity if all tokenized vaults are reviewed and safe', () => {
      const pool = getApiPoolMock(usdcUsdtAaveBoosted)
      expect(getPoolToken(pool, 0).erc4626ReviewData?.summary).toBe('safe')
      expect(getPoolToken(pool, 1).erc4626ReviewData?.summary).toBe('safe')
      expect(shouldBlockAddLiquidity(pool)).toBe(false)
    })

    it('should block liquidity if the usdt tokenized vault is not reviewed', () => {
      const pool = getApiPoolMock(usdcUsdtAaveBoosted)
      getPoolToken(pool, 0).erc4626ReviewData = null
      expect(shouldBlockAddLiquidity(pool)).toBe(true)
      expect(getPoolAddBlockedReason(pool)).toHaveLength(1)
    })

    it('Should block liquidity if the usdt tokenized vault is not reviewed as safe', () => {
      const pool = getApiPoolMock(usdcUsdtAaveBoosted)
      getPoolToken(pool, 0).erc4626ReviewData!.summary = 'unsafe'
      expect(shouldBlockAddLiquidity(pool)).toBe(true)
      expect(getPoolAddBlockedReason(pool)).toHaveLength(1)
    })

    it('should block if pool is paused', () => {
      const pool = getApiPoolMock(usdcUsdtAaveBoosted)
      pool.dynamicData.isPaused = true

      expect(shouldBlockAddLiquidity(pool)).toBe(true)
      expect(getPoolAddBlockedReason(pool)).toHaveLength(1)
    })

    it('should block if pool is in recovery mode', () => {
      const pool = getApiPoolMock(usdcUsdtAaveBoosted)
      pool.dynamicData.isInRecoveryMode = true

      expect(shouldBlockAddLiquidity(pool)).toBe(true)
      expect(getPoolAddBlockedReason(pool)).toHaveLength(1)
    })

    it('should block if pool has a hook that is not reviewed', () => {
      const pool = getApiPoolMock(stableSurgeBoosted)

      ;(pool.hook as { reviewData?: null }).reviewData = null

      expect(shouldBlockAddLiquidity(pool)).toBe(true)
      expect(getPoolAddBlockedReason(pool)).toHaveLength(1)
    })

    it('treats hook omitting reviewData as N/A when requireHookReview is false', () => {
      const pool = getApiPoolMock(stableSurgeBoosted)
      const hookWithoutReviewData = { ...pool.hook } as Record<string, unknown>
      delete hookWithoutReviewData.reviewData
      pool.hook = hookWithoutReviewData as Pool['hook']

      expect(hasReviewedHook(pool.hook!)).toBe(true)
      expect(getPoolAddBlockedReason(pool)).not.toContain('Unreviewed hook')
    })

    it('blocks when hook omits reviewData and requireHookReview is true', () => {
      const pool = getApiPoolMock(stableSurgeBoosted)
      const hookWithoutReviewData = { ...pool.hook } as Record<string, unknown>
      delete hookWithoutReviewData.reviewData
      pool.hook = hookWithoutReviewData as Pool['hook']

      const previous = PROJECT_CONFIG.options.requireHookReview
      PROJECT_CONFIG.options.requireHookReview = true

      try {
        expect(hasReviewedHook(pool.hook!)).toBe(false)
        expect(shouldBlockAddLiquidity(pool)).toBe(true)
        expect(getPoolAddBlockedReason(pool)).toContain('Unreviewed hook')
      } finally {
        PROJECT_CONFIG.options.requireHookReview = previous
      }
    })

    it('returns true in hasReviewedHook when reviewData is present', () => {
      const pool = getApiPoolMock(stableSurgeBoosted)

      ;(pool.hook as { reviewData?: { summary: string } }).reviewData = { summary: 'safe' }

      expect(hasReviewedHook(pool.hook!)).toBe(true)
    })

    it('should block if pool has a hook that is unsafe', () => {
      const pool = getApiPoolMock(stableSurgeBoosted)

      ;(pool.hook as { reviewData?: { summary?: string } }).reviewData = { summary: 'unsafe' }

      expect(shouldBlockAddLiquidity(pool)).toBe(true)
      expect(getPoolAddBlockedReason(pool)).toHaveLength(1)
    })

    it('should block if pool token is not reviewed', () => {
      const pool = getApiPoolMock(usdcUsdtAaveBoosted)
      getPoolToken(pool, 0).priceRateProviderData = null

      expect(shouldBlockAddLiquidity(pool)).toBe(true)
      expect(getPoolAddBlockedReason(pool)).toHaveLength(1)
    })

    it('should block if pool token is not safe', () => {
      const pool = getApiPoolMock(usdcUsdtAaveBoosted)
      getPoolToken(pool, 0).priceRateProviderData!.summary = 'unsafe'

      expect(shouldBlockAddLiquidity(pool)).toBe(true)
      expect(getPoolAddBlockedReason(pool)).toHaveLength(1)
    })

    it('should block if pool token is not allowed', () => {
      const pool = getApiPoolMock(usdcUsdtAaveBoosted)
      getPoolToken(pool, 0).isAllowed = false

      expect(shouldBlockAddLiquidity(pool)).toBe(true)
      expect(getPoolAddBlockedReason(pool)).toHaveLength(1)
    })

    it('should not block if no reviewer', () => {
      const pool = getApiPoolMock(usdcUsdtAaveBoosted)
      getPoolToken(pool, 0).priceRateProvider = null

      expect(shouldBlockAddLiquidity(pool)).toBe(false)
    })

    it('should not block if reviewer is zero address', () => {
      const pool = getApiPoolMock(usdcUsdtAaveBoosted)
      getPoolToken(pool, 0).priceRateProvider = zeroAddress
      getPoolToken(pool, 0).priceRateProviderData!.summary = 'unsafe'

      expect(shouldBlockAddLiquidity(pool)).toBe(false)
    })

    it('should not block if reviewer is the nested pool', () => {
      const pool = getApiPoolMock(v3SepoliaNestedBoosted)
      pool.chain = GqlChainValues.Mainnet // Sepolia pools are never blocked
      getPoolToken(pool, 0).priceRateProvider = getPoolToken(pool, 0).nestedPool!.address
      getPoolToken(pool, 0).priceRateProviderData = null

      expect(shouldBlockAddLiquidity(pool)).toBe(false)
    })

    it('should return multiple reasons if present', () => {
      const pool = getApiPoolMock(usdcUsdtAaveBoosted)
      getPoolToken(pool, 0).erc4626ReviewData!.summary = 'unsafe'
      getPoolToken(pool, 1).erc4626ReviewData!.summary = 'unsafe'
      expect(getPoolAddBlockedReason(pool)).toHaveLength(2)
    })
  })

  it('should not block add liquidity if the metadata explicitly allows it', () => {
    const pool = getApiPoolMock(usdcUsdtAaveBoosted)
    expect(shouldBlockAddLiquidity(pool, { allowAddLiquidity: true })).toBe(false)
  })

  it('should not block Sepolia pools for unreviewed tokens or rate providers', () => {
    const pool = getApiPoolMock(usdcUsdtAaveBoosted)
    getPoolToken(pool, 0).isAllowed = false
    getPoolToken(pool, 0).erc4626ReviewData = null
    pool.chain = GqlChainValues.Sepolia

    expect(shouldBlockAddLiquidity(pool)).toBe(false)
    expect(getPoolAddBlockedReason(pool)).toHaveLength(0)
  })

  it('should still block Sepolia pools when paused', () => {
    const pool = getApiPoolMock(usdcUsdtAaveBoosted)
    pool.dynamicData.isPaused = true
    pool.chain = GqlChainValues.Sepolia

    expect(shouldBlockAddLiquidity(pool)).toBe(true)
    expect(getPoolAddBlockedReason(pool)).toEqual(['Paused pool'])
  })
})

describe('getPoolActivityTitle', () => {
  it('returns singular labels for a single event', () => {
    expect(getPoolActivityTitle('all', 1)).toBe('transaction')
    expect(getPoolActivityTitle('adds', 1)).toBe('add')
    expect(getPoolActivityTitle('removes', 1)).toBe('remove')
    expect(getPoolActivityTitle('swaps', 1)).toBe('swap')
  })

  it('returns plural labels for multiple events', () => {
    expect(getPoolActivityTitle('all', 2)).toBe('transactions')
    expect(getPoolActivityTitle('adds', 2)).toBe('adds')
    expect(getPoolActivityTitle('removes', 2)).toBe('removes')
    expect(getPoolActivityTitle('swaps', 2)).toBe('swaps')
  })

  it('returns an empty label when there is no active tab', () => {
    expect(getPoolActivityTitle(undefined, 0)).toBe('')
  })
})

// Helper: converts "N days ago" → Unix timestamp in seconds
function daysAgo(n: number): number {
  return Math.floor(subDays(new Date(), n).getTime() / 1000)
}

describe('getPoolActivityDateCaption', () => {
  it('returns "today" when activity is from today (0 days ago)', () => {
    expect(getPoolActivityDateCaption(daysAgo(0))).toBe('today')
  })

  it('returns "since yesterday" for activity from 1 day ago', () => {
    expect(getPoolActivityDateCaption(daysAgo(1))).toBe('since yesterday')
  })

  it('returns "in last 2 days" for activity from 2 days ago', () => {
    expect(getPoolActivityDateCaption(daysAgo(2))).toBe('in last 2 days')
  })

  it('returns "in last 7 days" for activity from a week ago', () => {
    expect(getPoolActivityDateCaption(daysAgo(7))).toBe('in last 7 days')
  })
})

function getPoolToken(pool: Pool, index: number) {
  const token = pool.poolTokens[index]
  if (!token) throw new Error(`Missing pool token at index ${index}`)
  return token
}

import { describe, expect, it } from 'vitest'
import { PoolType } from '@frontier-fi/sdk'
import { zeroAddress } from 'viem'
import { GqlPoolTypeValues } from '@repo/lib/shared/services/api/graphql-enums'
import { ApiOrCustomToken } from '@repo/lib/modules/tokens/token.types'
import {
  COW_AMM_RAW_WEIGHT_20,
  COW_AMM_RAW_WEIGHT_50,
  COW_AMM_RAW_WEIGHT_80,
  WeightedPoolStructure,
} from './constants'
import {
  filterVerifiedRateProviders,
  formatNumber,
  getCowRawWeight,
  getDefaultPaysYieldFees,
  getGqlPoolType,
  getMinSwapFeePercentage,
  getPercentFromPrice,
  getSwapFeePercentageOptions,
  getVerifiedRateProviderAddress,
  isAutoRangePool,
  isBalancerProtocol,
  isCowPool,
  isCowProtocol,
  isCustomWeightedPool,
  isGyroEllipticPool,
  isPoolCreatorEnabled,
  isStablePool,
  isStableSurgePool,
  isWeightedPool,
} from './helpers'

describe('getGqlPoolType', () => {
  it('maps supported SDK pool types to Frontier GQL counterparts', () => {
    expect(getGqlPoolType(PoolType.Weighted)).toBe(GqlPoolTypeValues.Weighted)
    expect(getGqlPoolType(PoolType.Stable)).toBe(GqlPoolTypeValues.Stable)
    expect(getGqlPoolType(PoolType.GyroE)).toBe(GqlPoolTypeValues.GyroE)
  })

  it('throws for unmapped pool types', () => {
    expect(() => getGqlPoolType(undefined as unknown as PoolType)).toThrow(/Invalid pool type/)
    expect(() => getGqlPoolType('CowAmm' as unknown as PoolType)).toThrow(/Invalid pool type/)
    expect(() => getGqlPoolType('ReClamm' as unknown as PoolType)).toThrow(/Invalid pool type/)
    expect(() => getGqlPoolType('StableSurge' as unknown as PoolType)).toThrow(/Invalid pool type/)
  })
})

describe('getSwapFeePercentageOptions', () => {
  it('returns stable fee presets for stable pools', () => {
    const expected = [
      { value: '0.01', tip: 'Best for super stable pairs' },
      { value: '0.05', tip: 'Best for stable-ish pairs' },
    ]

    expect(getSwapFeePercentageOptions(PoolType.Stable)).toEqual(expected)
  })

  it('returns weighted fee presets for weighted pools', () => {
    const expected = [
      { value: '0.30', tip: 'Best for most weighted pairs' },
      { value: '1.00', tip: 'Best for exotic pairs' },
    ]

    expect(getSwapFeePercentageOptions(PoolType.Weighted)).toEqual(expected)
  })

  it('returns Elliptic CLP presets for GyroE pools', () => {
    expect(getSwapFeePercentageOptions(PoolType.GyroE)).toEqual([
      { value: '0.30', tip: 'Best for most Elliptic CLP pairs' },
      { value: '1.00', tip: 'Best for exotic pairs' },
    ])
  })
})

describe('getMinSwapFeePercentage', () => {
  it('allows a lower minimum for stable pools', () => {
    expect(getMinSwapFeePercentage(PoolType.Stable)).toBe(0.0001)
    expect(getMinSwapFeePercentage(PoolType.Weighted)).toBe(0.001)
    expect(getMinSwapFeePercentage(PoolType.GyroE)).toBe(0.001)
  })
})

describe('getPercentFromPrice', () => {
  it('calculates the percent difference between value and price', () => {
    expect(getPercentFromPrice('110', '100')).toBe('10.00')
    expect(getPercentFromPrice('150', '100')).toBe('50.00')
    expect(getPercentFromPrice('80', '100')).toBe('-20.00')
  })

  it('returns 0.00 for unparseable or zero inputs instead of throwing', () => {
    expect(getPercentFromPrice('', '100')).toBe('0.00')
    expect(getPercentFromPrice('110', '')).toBe('0.00')
    expect(getPercentFromPrice('abc', '100')).toBe('0.00')
    expect(getPercentFromPrice('110', '0')).toBe('0.00')
  })
})

describe('getCowRawWeight', () => {
  it('maps supported weight strings to their raw bigint values', () => {
    expect(getCowRawWeight('50')).toBe(COW_AMM_RAW_WEIGHT_50)
    expect(getCowRawWeight('80')).toBe(COW_AMM_RAW_WEIGHT_80)
    expect(getCowRawWeight('20')).toBe(COW_AMM_RAW_WEIGHT_20)
  })

  it('throws for unsupported weights', () => {
    expect(() => getCowRawWeight('30')).toThrow(/Invalid weight for cow amm/)
    expect(() => getCowRawWeight(undefined)).toThrow(/Invalid weight for cow amm/)
  })
})

describe('formatNumber', () => {
  it('formats below 1000 with 6 decimals', () => {
    expect(formatNumber('500')).toBe('500.000000')
  })

  it('formats above 1000 with thousands separators and 2 decimals', () => {
    expect(formatNumber('1000.5')).toBe('1,000.50')
  })

  it('formats above 100000 without decimals', () => {
    expect(formatNumber('200000')).toBe('200,000')
  })
})

describe('pool type predicates', () => {
  it('detects stable pools', () => {
    expect(isStablePool(PoolType.Stable)).toBe(true)
    expect(isStablePool(PoolType.Weighted)).toBe(false)
  })

  it('returns false for unsupported stable surge pools', () => {
    expect(isStableSurgePool(PoolType.Stable)).toBe(false)
    expect(isStableSurgePool(PoolType.Weighted)).toBe(false)
  })

  it('detects weighted pools', () => {
    expect(isWeightedPool(PoolType.Weighted)).toBe(true)
    expect(isWeightedPool(PoolType.Stable)).toBe(false)
  })

  it('detects custom weighted pools', () => {
    expect(isCustomWeightedPool(PoolType.Weighted, WeightedPoolStructure.Custom)).toBe(true)
    expect(isCustomWeightedPool(PoolType.Weighted, WeightedPoolStructure.FiftyFifty)).toBe(false)
    expect(isCustomWeightedPool(PoolType.Stable, WeightedPoolStructure.Custom)).toBe(false)
  })

  it('returns false for unsupported auto range pools', () => {
    expect(isAutoRangePool(PoolType.Weighted)).toBe(false)
    expect(isAutoRangePool(PoolType.GyroE)).toBe(false)
  })

  it('detects gyro elliptic pools', () => {
    expect(isGyroEllipticPool(PoolType.GyroE)).toBe(true)
    expect(isGyroEllipticPool(PoolType.Stable)).toBe(false)
  })

  it('returns false for unsupported cow pools', () => {
    expect(isCowPool(undefined)).toBe(false)
    expect(isCowPool(PoolType.Weighted)).toBe(false)
  })
})

describe('protocol predicates', () => {
  it('detects CoW protocol case-insensitively', () => {
    expect(isCowProtocol('CoW')).toBe(true)
    expect(isCowProtocol('cow')).toBe(true)
    expect(isCowProtocol('Frontier Finance')).toBe(false)
  })

  it('detects Balancer protocol case-insensitively', () => {
    expect(isBalancerProtocol('Frontier Finance')).toBe(true)
    expect(isBalancerProtocol('Frontier Finance v3')).toBe(true)
    expect(isBalancerProtocol('balancer v3')).toBe(true)
    expect(isBalancerProtocol('CoW')).toBe(false)
  })
})

describe('isPoolCreatorEnabled', () => {
  it('is only enabled for stable and weighted pools', () => {
    expect(isPoolCreatorEnabled(PoolType.Stable)).toBe(true)
    expect(isPoolCreatorEnabled(PoolType.Weighted)).toBe(true)
    expect(isPoolCreatorEnabled(PoolType.GyroE)).toBe(false)
  })
})

const verifiedRateProvider = '0x1111111111111111111111111111111111111111' as const
const customRateProvider = '0x2222222222222222222222222222222222222222' as const

function makeToken(
  rateProviderData?: { address: string; name?: string; warnings?: string[] } | null
) {
  return {
    address: '0x3333333333333333333333333333333333333333',
    priceRateProviderData: rateProviderData,
  } as unknown as ApiOrCustomToken
}

describe('filterVerifiedRateProviders', () => {
  it('keeps safe reviewed providers, excludes constant/dynamic/unsafe/unreviewed, and deduplicates', () => {
    const a = {
      address: verifiedRateProvider,
      reviewed: true,
      name: 'ERC4626RateProvider',
      summary: 'safe',
      warnings: [],
    }

    const b = {
      address: customRateProvider,
      reviewed: true,
      name: 'tETH / ETH CombinedRateProvider',
      summary: 'safe',
      warnings: [],
    }

    const filtered = filterVerifiedRateProviders([
      a,
      { ...a, address: verifiedRateProvider.toUpperCase() },
      { ...b, name: 'ConstantRateProvider' },
      { ...b, name: 'DynamicWrappedEtherRateProvider' },
      { ...b, reviewed: false },
      { ...b, summary: 'unsafe' },
      b,
    ])

    expect(filtered).toEqual([a, b])
  })
})

describe('getVerifiedRateProviderAddress', () => {
  it('returns address for standard verified rate providers and excludes constant/dynamic', () => {
    expect(
      getVerifiedRateProviderAddress(makeToken({ address: verifiedRateProvider, name: 'Lido' }))
    ).toBe(verifiedRateProvider)

    expect(
      getVerifiedRateProviderAddress(
        makeToken({ address: verifiedRateProvider, name: 'ConstantRateProvider' })
      )
    ).toBeUndefined()

    expect(
      getVerifiedRateProviderAddress(
        makeToken({ address: verifiedRateProvider, name: 'Dynamic Rate' })
      )
    ).toBeUndefined()

    expect(getVerifiedRateProviderAddress(undefined)).toBeUndefined()
  })
})

describe('getDefaultPaysYieldFees', () => {
  it('returns true only when using a verified non-market rate provider', () => {
    const yieldToken = makeToken({ address: verifiedRateProvider, name: 'Yield' })

    const marketToken = makeToken({
      address: verifiedRateProvider,
      name: 'Market',
      warnings: ['market-rate'],
    })

    expect(getDefaultPaysYieldFees({ rateProvider: zeroAddress, data: yieldToken })).toBe(false)
    expect(getDefaultPaysYieldFees({ rateProvider: '', data: yieldToken })).toBe(false)

    expect(getDefaultPaysYieldFees({ rateProvider: customRateProvider, data: yieldToken })).toBe(
      false
    )

    expect(getDefaultPaysYieldFees({ rateProvider: verifiedRateProvider, data: marketToken })).toBe(
      false
    )

    expect(getDefaultPaysYieldFees({ rateProvider: verifiedRateProvider, data: yieldToken })).toBe(
      true
    )

    expect(
      getDefaultPaysYieldFees({
        rateProvider: verifiedRateProvider.toUpperCase() as `0x${string}`,
        data: yieldToken,
      })
    ).toBe(true)
  })
})

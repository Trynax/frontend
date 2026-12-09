import { waitFor } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { testHook } from '@repo/lib/test/utils/custom-renderers'
import { mockTokenRateProviders } from '@repo/lib/test/msw/handlers/Tokens.handlers'
import { GqlChainValues } from '@repo/lib/shared/services/api/graphql-enums'
import { useTokenRateProviders } from './useTokenRateProviders'

const unlistedToken = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
const multiProviderToken = '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
const chainlinkProvider = '0x1111111111111111111111111111111111111111'
const dynamicProvider = '0x2222222222222222222222222222222222222222'
const constantProvider = '0x3333333333333333333333333333333333333333'
const eurcProvider = '0x4444444444444444444444444444444444444444'
const usdProvider = '0x5555555555555555555555555555555555555555'
const unsafeProvider = '0x6666666666666666666666666666666666666666'

function makeEntry(
  tokenAddress: string,
  address: string,
  name: string,
  overrides: { summary?: string; warnings?: string[] } = {}
) {
  return {
    __typename: 'GqlTokenPriceRateProvider' as const,
    chain: GqlChainValues.Base,
    tokenAddress,
    priceRateProviderData: {
      __typename: 'GqlPriceRateProviderData' as const,
      address,
      reviewed: true,
      name,
      summary: overrides.summary ?? 'safe',
      warnings: overrides.warnings ?? [],
    },
  }
}

describe('useTokenRateProviders', () => {
  it('resolves selectable verified rate providers for unlisted and multi-provider tokens', async () => {
    mockTokenRateProviders([
      makeEntry(unlistedToken, constantProvider, 'ConstantRateProvider'),
      makeEntry(unlistedToken, dynamicProvider, 'DynamicWrappedEtherRateProvider', {
        warnings: ['market-rate'],
      }),
      makeEntry(unlistedToken, chainlinkProvider, 'ChainlinkWrappedEtherRateProvider', {
        warnings: ['market-rate'],
      }),
      makeEntry(multiProviderToken, eurcProvider, 'WrappedAaveBaseEURCRateProvider'),
      makeEntry(multiProviderToken, usdProvider, 'aEURC to USD AaveMarketRateTransformer'),
      makeEntry(multiProviderToken, unsafeProvider, 'UnsafeProvider', { summary: 'unsafe' }),
    ])

    const { result } = testHook(() => useTokenRateProviders(GqlChainValues.Base))

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false)
      expect(result.current.getVerifiedRateProvidersForToken(unlistedToken)).toHaveLength(1)
    })

    // Unlisted token collapses constant + dynamic down to the single selectable verified provider
    expect(result.current.getVerifiedRateProvidersForToken(unlistedToken.toUpperCase())).toEqual([
      expect.objectContaining({
        address: chainlinkProvider,
        name: 'ChainlinkWrappedEtherRateProvider',
      }),
    ])

    // Multi-provider token returns both safe providers and excludes the unsafe one
    expect(
      result.current.getVerifiedRateProvidersForToken(multiProviderToken).map(p => p.address)
    ).toEqual([eurcProvider, usdProvider])
  })
})

import type { GqlPoolAprItem } from '@repo/lib/shared/services/api/graphql-derived-types'
import {
  GqlChainValues,
  GqlPoolAprItemTypeValues,
} from '@repo/lib/shared/services/api/graphql-enums'
import { describe, expect, test } from 'vitest'
import {
  ChainSlug,
  getChainSlug,
  getTotalApr,
  tryGetChainSlug,
  tryGetSupportedChainSlug,
} from './pool.utils'

describe('tryGetChainSlug, tryGetSupportedChainSlug & getChainSlug', () => {
  test('resolves valid chain slugs to their AppChain enum value', () => {
    expect(tryGetChainSlug(ChainSlug.Ethereum)).toBe(GqlChainValues.Mainnet)
    expect(tryGetChainSlug(ChainSlug.Base)).toBe(GqlChainValues.Base)
    expect(tryGetChainSlug(ChainSlug.Monad)).toBe(GqlChainValues.Monad)
    expect(tryGetChainSlug(ChainSlug.Sepolia)).toBe(GqlChainValues.Sepolia)
    expect(tryGetChainSlug(ChainSlug.Arbitrum)).toBe(GqlChainValues.Arbitrum)
    expect(getChainSlug(ChainSlug.Ethereum)).toBe(GqlChainValues.Mainnet)
  })

  test('resolves only PROJECT_CONFIG.supportedNetworks in tryGetSupportedChainSlug', () => {
    expect(tryGetSupportedChainSlug(ChainSlug.Ethereum)).toBe(GqlChainValues.Mainnet)
    expect(tryGetSupportedChainSlug(ChainSlug.Base)).toBe(GqlChainValues.Base)
    expect(tryGetSupportedChainSlug(ChainSlug.Monad)).toBe(GqlChainValues.Monad)
    expect(tryGetSupportedChainSlug(ChainSlug.Sepolia)).toBe(GqlChainValues.Sepolia)

    for (const unsupportedLegacySlug of [
      ChainSlug.Arbitrum,
      ChainSlug.Polygon,
      ChainSlug.Optimisim,
      ChainSlug.Gnosis,
      ChainSlug.Avalanche,
      ChainSlug.HyperEVM,
      ChainSlug.Plasma,
    ]) {
      expect(tryGetSupportedChainSlug(unsupportedLegacySlug)).toBeUndefined()
    }
  })

  test('returns undefined for invalid, scanner, and prototype-key slugs', () => {
    for (const invalidSlug of [
      '<script>',
      '<',
      '%3C',
      'invalid',
      '',
      'mode',
      'constructor',
      'toString',
      '__proto__',
      'hasOwnProperty',
    ]) {
      expect(tryGetChainSlug(invalidSlug)).toBeUndefined()
      expect(tryGetSupportedChainSlug(invalidSlug)).toBeUndefined()
    }
  })

  test('throws from getChainSlug for invalid chain slugs', () => {
    expect(() => getChainSlug('<script>' as ChainSlug)).toThrow(
      'Chain <script> is not a valid chainName'
    )

    expect(() => getChainSlug('toString' as ChainSlug)).toThrow(
      'Chain toString is not a valid chainName'
    )
  })
})

describe('getTotalApr', () => {
  test('skips API APR values that BigNumber cannot parse', () => {
    const aprItems = [
      { type: GqlPoolAprItemTypeValues.SwapFee24h, apr: ' ' } as unknown as GqlPoolAprItem,
    ]

    const [minTotal, maxTotal] = getTotalApr(aprItems)

    expect(minTotal.toString()).toBe('0')
    expect(maxTotal.toString()).toBe('0')
  })
})

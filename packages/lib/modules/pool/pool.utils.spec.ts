import type { GqlPoolAprItem } from '@repo/lib/shared/services/api/graphql-derived-types'
import {
  GqlChainValues,
  GqlPoolAprItemTypeValues,
} from '@repo/lib/shared/services/api/graphql-enums'
import { describe, expect, test } from 'vitest'
import { ChainSlug, getChainSlug, getTotalApr, tryGetChainSlug } from './pool.utils'

describe('tryGetChainSlug & getChainSlug', () => {
  test('resolves valid chain slugs to their AppChain enum value', () => {
    expect(tryGetChainSlug(ChainSlug.Ethereum)).toBe(GqlChainValues.Mainnet)
    expect(tryGetChainSlug(ChainSlug.Base)).toBe(GqlChainValues.Base)
    expect(tryGetChainSlug(ChainSlug.Monad)).toBe(GqlChainValues.Monad)
    expect(tryGetChainSlug(ChainSlug.Sepolia)).toBe(GqlChainValues.Sepolia)
    expect(getChainSlug(ChainSlug.Ethereum)).toBe(GqlChainValues.Mainnet)
  })

  test('returns undefined from tryGetChainSlug for invalid, scanner, and prototype-key slugs', () => {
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

import { describe, expect, it } from 'vitest'
import { AppChain, GqlChainValues } from '@repo/lib/shared/services/api/graphql-enums'
import networkConfigs, { getNetworkConfig } from './index'

describe('getNetworkConfig', () => {
  it('resolves a config for every configured chain', () => {
    const chains: AppChain[] = [
      GqlChainValues.Mainnet,
      GqlChainValues.Base,
      GqlChainValues.Monad,
      GqlChainValues.Sepolia,
      GqlChainValues.Arbitrum,
      GqlChainValues.Avalanche,
    ]

    expect(Object.keys(networkConfigs).sort()).toEqual([...chains].sort())

    for (const chain of chains) {
      const config = getNetworkConfig(chain)
      expect(config.chain).toBe(chain)
      expect(config.chainId).toBeTypeOf('number')
      expect(config.name).toBeTypeOf('string')
      expect(config.shortName).toBeTypeOf('string')
      expect(config.blockExplorer.baseUrl).toMatch(/^https:\/\//)
    }
  })

  it('throws for unknown chains', () => {
    expect(() => getNetworkConfig('UNKNOWN' as AppChain)).toThrow(
      /Missing network config for chain UNKNOWN/
    )
  })
})

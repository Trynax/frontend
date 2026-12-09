import { ApiToken, CustomToken } from '@repo/lib/modules/tokens/token.types'
import { GqlChainValues } from '@repo/lib/shared/services/api/graphql-enums'
import { Address } from 'viem'
import { describe, expect, it } from 'vitest'
import { mergeZapTokens } from './useKyberTokens'

const usdc = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48' as Address
const cbbtc = '0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf' as Address
const custom = '0x1234567890123456789012345678901234567890' as Address

describe('mergeZapTokens', () => {
  it('deduplicates case-insensitively with precedence Frontier > KyberSwap > pasted custom', () => {
    const frontierUsdc = {
      address: usdc,
      symbol: 'USDC',
      name: 'USD Coin (Frontier)',
      decimals: 6,
      chain: GqlChainValues.Mainnet,
      chainId: 1,
      logoURI: 'https://assets.coingecko.com/coins/images/6319/large/usdc.png',
    } as ApiToken

    const kyberTokens: CustomToken[] = [
      {
        address: usdc.toLowerCase() as Address,
        symbol: 'USDC',
        name: 'USD Coin (Kyber)',
        decimals: 6,
        chain: GqlChainValues.Mainnet,
        chainId: 1,
        logoURI: 'https://storage.googleapis.com/kyber/usdc.png',
      },
      {
        address: cbbtc,
        symbol: 'cbBTC',
        name: 'Coinbase Wrapped BTC',
        decimals: 8,
        chain: GqlChainValues.Mainnet,
        chainId: 1,
        logoURI: 'https://assets.coingecko.com/coins/images/40143/large/cbbtc.webp',
      },
    ]

    const customTokens: CustomToken[] = [
      {
        address: cbbtc.toLowerCase() as Address,
        symbol: 'cbBTC-custom',
        name: 'Duplicate custom',
        decimals: 8,
        chain: GqlChainValues.Mainnet,
        chainId: 1,
      },
      {
        address: custom,
        symbol: 'MYTKN',
        name: 'My Unlisted Token',
        decimals: 18,
        chain: GqlChainValues.Mainnet,
        chainId: 1,
      },
    ]

    const merged = mergeZapTokens([frontierUsdc], kyberTokens, customTokens)

    expect(merged.map(t => t.name)).toEqual([
      'USD Coin (Frontier)',
      'Coinbase Wrapped BTC',
      'My Unlisted Token',
    ])
  })
})

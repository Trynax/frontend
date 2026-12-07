import { describe, expect, test } from 'vitest'
import { GqlChainValues } from '../services/api/graphql-enums'
import { type AggregatorExplorerConfig, getAggregatorExplorerTxLink } from './aggregatorExplorer'

const TX_HASH = '0xa15b4b4af6e56f337f01d125d1e93e2fc210e1da520fa5a10984ff42ce14cbc8'

describe('getAggregatorExplorerTxLink', () => {
  test('returns CoW Explorer tx links for supported chains', () => {
    expect(
      getAggregatorExplorerTxLink([{ id: 'aggregator_cowswap' }], TX_HASH, GqlChainValues.Mainnet)
    ).toEqual({
      explorerName: 'CoW Explorer',
      url: `https://explorer.cow.fi/tx/${TX_HASH}`,
    })

    expect(
      getAggregatorExplorerTxLink([{ id: 'aggregator_cowswap' }], TX_HASH, GqlChainValues.Base)
    ).toEqual({
      explorerName: 'CoW Explorer',
      url: `https://explorer.cow.fi/base/tx/${TX_HASH}`,
    })

    expect(
      getAggregatorExplorerTxLink([{ id: 'aggregator_cowswap' }], TX_HASH, GqlChainValues.Sepolia)
    ).toEqual({
      explorerName: 'CoW Explorer',
      url: `https://explorer.cow.fi/sepolia/tx/${TX_HASH}`,
    })
  })

  test('returns LI.FI Scan and Relay tx links', () => {
    expect(
      getAggregatorExplorerTxLink([{ id: 'aggregator_lifi' }], TX_HASH, GqlChainValues.Base)
    ).toEqual({
      explorerName: 'LI.FI Scan',
      url: `https://scan.li.fi/tx/${TX_HASH}`,
    })

    expect(
      getAggregatorExplorerTxLink([{ id: 'aggregator_lifi' }], TX_HASH, GqlChainValues.Monad)
    ).toEqual({
      explorerName: 'LI.FI Scan',
      url: `https://scan.li.fi/tx/${TX_HASH}`,
    })

    expect(
      getAggregatorExplorerTxLink([{ id: 'aggregator_relay' }], TX_HASH, GqlChainValues.Base)
    ).toEqual({
      explorerName: 'Relay',
      url: `https://relay.link/transaction/${TX_HASH}`,
    })
  })

  test('returns undefined for unregistered aggregators, unsupported chains, or invalid hashes', () => {
    expect(
      getAggregatorExplorerTxLink([{ id: 'aggregator_kyberswap' }], TX_HASH, GqlChainValues.Mainnet)
    ).toBeUndefined()

    expect(
      getAggregatorExplorerTxLink([{ id: 'aggregator_cowswap' }], TX_HASH, GqlChainValues.Monad)
    ).toBeUndefined()

    expect(
      getAggregatorExplorerTxLink([{ id: 'aggregator_cowswap' }], '0x1234', GqlChainValues.Mainnet)
    ).toBeUndefined()

    expect(
      getAggregatorExplorerTxLink([{ id: 'aggregator_cowswap' }], '', GqlChainValues.Mainnet)
    ).toBeUndefined()

    expect(
      getAggregatorExplorerTxLink([{ id: 'toString' }], TX_HASH, GqlChainValues.Mainnet)
    ).toBeUndefined()
  })

  test('prefers the outermost supported explorer and falls through when a chain is unsupported or URL is unsafe', () => {
    const customExplorers: Record<string, AggregatorExplorerConfig> = {
      aggregator_outer: {
        explorerName: 'Outer Explorer',
        getTxUrl: (hash, chain) =>
          chain === GqlChainValues.Mainnet ? `https://outer.example/tx/${hash}` : undefined,
      },
      aggregator_unsafe: {
        explorerName: 'Unsafe Explorer',
        getTxUrl: hash => `javascript:alert("${hash}")`,
      },
      aggregator_inner: {
        explorerName: 'Inner Explorer',
        getTxUrl: hash => `https://inner.example/tx/${hash}`,
      },
    }

    expect(
      getAggregatorExplorerTxLink(
        [{ id: 'aggregator_outer' }, { id: 'aggregator_inner' }],
        TX_HASH,
        GqlChainValues.Mainnet,
        customExplorers
      )
    ).toEqual({
      explorerName: 'Outer Explorer',
      url: `https://outer.example/tx/${TX_HASH}`,
    })

    expect(
      getAggregatorExplorerTxLink(
        [{ id: 'aggregator_outer' }, { id: 'aggregator_unsafe' }, { id: 'aggregator_inner' }],
        TX_HASH,
        GqlChainValues.Base,
        customExplorers
      )
    ).toEqual({
      explorerName: 'Inner Explorer',
      url: `https://inner.example/tx/${TX_HASH}`,
    })
  })
})

import { type Hash, isHash } from 'viem'
import { type AppChain, GqlChainValues } from '../services/api/graphql-enums'
import { toSafeHttpsUrl } from './strings'

export type AggregatorExplorerLink = {
  explorerName: string
  url: string
}

export type AggregatorExplorerConfig = {
  explorerName: string
  getTxUrl: (txHash: Hash, chain: AppChain) => string | undefined
}

const COW_EXPLORER_BASE_URLS: Partial<Record<AppChain, string>> = {
  [GqlChainValues.Mainnet]: 'https://explorer.cow.fi',
  [GqlChainValues.Base]: 'https://explorer.cow.fi/base',
  [GqlChainValues.Sepolia]: 'https://explorer.cow.fi/sepolia',
}

const AGGREGATOR_EXPLORERS: Record<string, AggregatorExplorerConfig> = {
  aggregator_cowswap: {
    explorerName: 'CoW Explorer',
    getTxUrl: (txHash, chain) => {
      const baseUrl = COW_EXPLORER_BASE_URLS[chain]
      return baseUrl ? `${baseUrl}/tx/${txHash}` : undefined
    },
  },
  aggregator_lifi: {
    explorerName: 'LI.FI Scan',
    getTxUrl: txHash => `https://scan.li.fi/tx/${txHash}`,
  },
  aggregator_relay: {
    explorerName: 'Relay',
    getTxUrl: txHash => `https://relay.link/transaction/${txHash}`,
  },
}

/**
 * Resolves the transaction explorer link for the first (outermost) aggregator
 * in `aggregators` that has a configured explorer supporting `chain`.
 */
export function getAggregatorExplorerTxLink(
  aggregators: ReadonlyArray<{ id: string }>,
  txHash: string,
  chain: AppChain,
  explorers: Readonly<Record<string, AggregatorExplorerConfig>> = AGGREGATOR_EXPLORERS
): AggregatorExplorerLink | undefined {
  const trimmedHash = txHash.trim()
  if (!isHash(trimmedHash)) return undefined

  for (const aggregator of aggregators) {
    if (!Object.prototype.hasOwnProperty.call(explorers, aggregator.id)) continue

    const config = explorers[aggregator.id]
    if (!config) continue

    const safeUrl = toSafeHttpsUrl(config.getTxUrl(trimmedHash, chain))

    if (safeUrl) {
      return {
        explorerName: config.explorerName,
        url: safeUrl,
      }
    }
  }

  return undefined
}

import { PROJECT_CONFIG } from '@repo/lib/config/getProjectConfig'
import type { GqlChain } from '@repo/lib/shared/services/api/generated/graphql'
import { AppChain, GqlChainValues } from '@repo/lib/shared/services/api/graphql-enums'

// URL slug for each chain
export enum ChainSlug {
  Ethereum = 'ethereum',
  Arbitrum = 'arbitrum',
  Polygon = 'polygon',
  Avalanche = 'avalanche',
  Base = 'base',
  Optimisim = 'optimism',
  Gnosis = 'gnosis',
  Sepolia = 'sepolia',
  Mode = 'mode',
  Fraxtal = 'fraxtal',
  HyperEVM = 'hyperevm',
  Plasma = 'plasma',
  Monad = 'monad',
}

// Maps app chain ids to URL slug (AppChain is a superset of Frontier API GqlChain)
export const chainToSlugMap: Partial<Record<AppChain, ChainSlug>> = {
  [GqlChainValues.Mainnet]: ChainSlug.Ethereum,
  [GqlChainValues.Arbitrum]: ChainSlug.Arbitrum,
  [GqlChainValues.Polygon]: ChainSlug.Polygon,
  [GqlChainValues.Avalanche]: ChainSlug.Avalanche,
  [GqlChainValues.Base]: ChainSlug.Base,
  [GqlChainValues.Optimism]: ChainSlug.Optimisim,
  [GqlChainValues.Gnosis]: ChainSlug.Gnosis,
  [GqlChainValues.Sepolia]: ChainSlug.Sepolia,
  [GqlChainValues.Hyperevm]: ChainSlug.HyperEVM,
  [GqlChainValues.Plasma]: ChainSlug.Plasma,
  [GqlChainValues.Monad]: ChainSlug.Monad,
}

const slugToChainMap = new Map<string, AppChain>(
  Object.entries(chainToSlugMap).flatMap(([chain, slug]) =>
    slug ? [[slug, chain as AppChain]] : []
  )
)

export function tryGetChainSlug(chainSlug: string): AppChain | undefined {
  return slugToChainMap.get(chainSlug)
}

export function tryGetSupportedChainSlug(chainSlug: string): GqlChain | undefined {
  const chain = tryGetChainSlug(chainSlug)
  if (!chain || !PROJECT_CONFIG.supportedNetworks.includes(chain)) return undefined
  return chain
}

export function getChainSlug(chainSlug: ChainSlug): AppChain {
  const chain = tryGetChainSlug(chainSlug)
  if (!chain) throw new Error(`Chain ${chainSlug} is not a valid chainName`)
  return chain
}

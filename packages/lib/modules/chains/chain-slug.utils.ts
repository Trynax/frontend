import { PROJECT_CONFIG } from '@repo/lib/config/getProjectConfig'
import type { GqlChain } from '@repo/lib/shared/services/api/generated/graphql'
import { AppChain, GqlChainValues } from '@repo/lib/shared/services/api/graphql-enums'

// URL slug for each chain
export enum ChainSlug {
  Ethereum = 'ethereum',
  Arbitrum = 'arbitrum',
  Avalanche = 'avalanche',
  Base = 'base',
  Sepolia = 'sepolia',
  Monad = 'monad',
}

// Maps app chain ids to URL slug (AppChain is a superset of Frontier API GqlChain)
export const chainToSlugMap: Partial<Record<AppChain, ChainSlug>> = {
  [GqlChainValues.Mainnet]: ChainSlug.Ethereum,
  [GqlChainValues.Arbitrum]: ChainSlug.Arbitrum,
  [GqlChainValues.Avalanche]: ChainSlug.Avalanche,
  [GqlChainValues.Base]: ChainSlug.Base,
  [GqlChainValues.Sepolia]: ChainSlug.Sepolia,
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

  if (!chain || !(PROJECT_CONFIG.supportedNetworks as readonly AppChain[]).includes(chain)) {
    return undefined
  }

  return chain as GqlChain
}

export function getChainSlug(chainSlug: ChainSlug): AppChain {
  const chain = tryGetChainSlug(chainSlug)
  if (!chain) throw new Error(`Chain ${chainSlug} is not a valid chainName`)
  return chain
}

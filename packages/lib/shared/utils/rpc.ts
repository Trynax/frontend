import { arbitrum, avalanche, base, mainnet, monad, sepolia } from 'viem/chains'
import type { AppChain } from '../services/api/graphql-enums'
import { GqlChainValues } from '../services/api/graphql-enums'

const chainToDrpcName: Partial<Record<AppChain, string | undefined>> = {
  [GqlChainValues.Mainnet]: 'ethereum',
  [GqlChainValues.Arbitrum]: 'arbitrum',
  [GqlChainValues.Base]: 'base',
  [GqlChainValues.Avalanche]: 'avalanche',
  [GqlChainValues.Sepolia]: 'sepolia',
  [GqlChainValues.Monad]: 'monad',
}

const chainIdToDrpcName: Partial<Record<number, string | undefined>> = {
  [mainnet.id]: 'ethereum',
  [arbitrum.id]: 'arbitrum',
  [base.id]: 'base',
  [avalanche.id]: 'avalanche',
  [sepolia.id]: 'sepolia',
  [monad.id]: 'monad',
}

const chainIdByChain: Partial<Record<AppChain, number>> = {
  [GqlChainValues.Mainnet]: mainnet.id,
  [GqlChainValues.Arbitrum]: arbitrum.id,
  [GqlChainValues.Base]: base.id,
  [GqlChainValues.Avalanche]: avalanche.id,
  [GqlChainValues.Sepolia]: sepolia.id,
  [GqlChainValues.Monad]: monad.id,
}

export function chainIdHexForChain(chain: AppChain): string | undefined {
  const id = chainIdByChain[chain]
  return id !== undefined ? `0x${id.toString(16)}` : undefined
}

export function drpcUrl(chain: AppChain, privateKey: string) {
  const chainSlug = chainToDrpcName[chain]
  if (!chainSlug) throw new Error(`Invalid chain: ${chain}`)
  return `https://lb.drpc.live/${chainSlug}/${privateKey}`
}

export function drpcUrlByChainId(chainId: number, privateKey: string) {
  const chainSlug = chainIdToDrpcName[chainId]
  if (!chainSlug) throw new Error(`Invalid chain id: ${chainId}`)
  return `https://lb.drpc.live/${chainSlug}/${privateKey}`
}

'use client'

import { Chain } from '@rainbow-me/rainbowkit'
import { arbitrum, avalanche, base, mainnet, sepolia, monad } from 'wagmi/chains'
import { keyBy } from 'lodash'
import { getBaseUrl } from '@repo/lib/shared/utils/urls'
import { PROJECT_CONFIG } from '@repo/lib/config/getProjectConfig'
import { shouldUseAnvilFork } from '@repo/lib/config/app.config'
import { defaultAnvilForkRpcUrl } from '@repo/lib/test/utils/wagmi/fork.helpers'
import type { GqlChain } from '@repo/lib/shared/services/api/generated/graphql'
import type { AppChain } from '@repo/lib/shared/services/api/graphql-enums'
import { GqlChainValues } from '@repo/lib/shared/services/api/graphql-enums'

/* If a request with the default rpc fails, it will fall back to the next one in the list.
  https://viem.sh/docs/clients/transports/fallback#fallback-transport
*/
export const rpcFallbacks: Partial<Record<AppChain, string | undefined>> = {
  [GqlChainValues.Mainnet]: 'https://mainnet.gateway.tenderly.co',
  [GqlChainValues.Arbitrum]: 'https://1rpc.io/arb',
  [GqlChainValues.Base]: 'https://base.gateway.tenderly.co',
  [GqlChainValues.Avalanche]: 'https://1rpc.io/avax/c',
  [GqlChainValues.Sepolia]: 'https://sepolia.gateway.tenderly.co',
  [GqlChainValues.Monad]: 'https://monad.gateway.tenderly.co',
}

const baseUrl = getBaseUrl()

const getPrivateRpcUrl = (chain: AppChain) => {
  // Use anvil fork for E2E dev tests
  if (shouldUseAnvilFork) return defaultAnvilForkRpcUrl
  return `${baseUrl}/api/rpc/${chain}`
}

export const rpcOverrides: Partial<Record<AppChain, string | undefined>> = {
  [GqlChainValues.Mainnet]: getPrivateRpcUrl(GqlChainValues.Mainnet),
  [GqlChainValues.Arbitrum]: getPrivateRpcUrl(GqlChainValues.Arbitrum),
  [GqlChainValues.Base]: getPrivateRpcUrl(GqlChainValues.Base),
  [GqlChainValues.Avalanche]: getPrivateRpcUrl(GqlChainValues.Avalanche),
  // Sepolia is not on dRPC free plan — omit private override so SDK/wagmi use
  // rpcFallbacks (sepolia.gateway.tenderly.co). getPoolStateWithBalancesV3 uses a single URL
  // with no transport fallback, so a gated private RPC breaks add liquidity.
  [GqlChainValues.Monad]: getPrivateRpcUrl(GqlChainValues.Monad),
}

const gqlChainToWagmiChainMap: Partial<Record<AppChain, Chain>> = {
  [GqlChainValues.Mainnet]: { iconUrl: '/images/chains/MAINNET.svg', ...mainnet },
  [GqlChainValues.Arbitrum]: { iconUrl: '/images/chains/ARBITRUM.svg', ...arbitrum },
  [GqlChainValues.Base]: { iconUrl: '/images/chains/BASE.svg', ...base },
  [GqlChainValues.Avalanche]: { iconUrl: '/images/chains/AVALANCHE.svg', ...avalanche },
  [GqlChainValues.Sepolia]: { iconUrl: '/images/chains/SEPOLIA.svg', ...sepolia },
  [GqlChainValues.Monad]: { iconUrl: '/images/chains/MONAD.svg', ...monad },
} as const

export const supportedNetworks = PROJECT_CONFIG.supportedNetworks
const chainToFilter = PROJECT_CONFIG.defaultNetwork
const customChain = gqlChainToWagmiChainMap[chainToFilter]
if (!customChain) throw new Error(`Unable to find default chain ${chainToFilter}`)

export const chains: readonly [Chain, ...Chain[]] = [
  customChain,
  ...(supportedNetworks
    .filter(chain => chain !== chainToFilter)
    .map(gqlChain => gqlChainToWagmiChainMap[gqlChain]) as Chain[]),
]

export const chainsByKey = keyBy(chains, 'id')

export function getChainsForNetworks(networks: readonly GqlChain[]): readonly [Chain, ...Chain[]] {
  const mapped = networks
    .map(gqlChain => gqlChainToWagmiChainMap[gqlChain])
    .filter((chain): chain is Chain => Boolean(chain))

  const primary = mapped[0] ?? customChain!
  return [primary, ...mapped.filter(chain => chain.id !== primary.id)]
}

export function getDefaultRpcUrl(chainId: number) {
  return chainsByKey[chainId]!.rpcUrls.default.http[0]!
}

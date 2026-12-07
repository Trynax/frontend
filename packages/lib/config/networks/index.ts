import { AppChain, GqlChainValues } from '@repo/lib/shared/services/api/graphql-enums'
import { NetworkConfig } from '../config.types'
import arbitrum from './arbitrum'
import avalanche from './avalanche'
import mainnet from './mainnet'
import base from './base'
import sepolia from './sepolia'
import monad from './monad'
export type { AppChain as GqlChainValues }
export type NetworkConfigs = Partial<Record<AppChain, NetworkConfig>>

const networkConfigs: NetworkConfigs = {
  [GqlChainValues.Arbitrum]: arbitrum,
  [GqlChainValues.Avalanche]: avalanche,
  [GqlChainValues.Base]: base,
  [GqlChainValues.Mainnet]: mainnet,
  [GqlChainValues.Sepolia]: sepolia,
  [GqlChainValues.Monad]: monad,
}

export function getNetworkConfig(chain: AppChain) {
  const networkConfig = networkConfigs[chain]
  if (!networkConfig) throw new Error(`Missing network config for chain ${chain}`)

  return networkConfig
}

export default networkConfigs

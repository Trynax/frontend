import { GqlChainValues } from '@repo/lib/shared/services/api/graphql-enums'
import { NetworkConfig } from '../config.types'
import { convertHexToLowerCase } from '@repo/lib/shared/utils/objects'

const networkConfig: NetworkConfig = {
  chainId: 43114,
  name: 'Avalanche Mainnet',
  shortName: 'Avalanche',
  chain: GqlChainValues.Avalanche,
  iconPath: '/images/chains/AVALANCHE.svg',
  blockExplorer: {
    baseUrl: 'https://snowscan.xyz',
    name: 'Snowscan',
  },
  tokens: {
    addresses: {
      bal: '0xe15bcb9e0ea69e6ab9fa080c4c4a5632896298c3',
      wNativeAsset: '0xB31f66AA3C1e785363F0875A1B74E27b85FD66c7',
    },
    nativeAsset: {
      name: 'Avalanche',
      address: '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
      symbol: 'AVAX',
      decimals: 18,
    },
    defaultSwapTokens: {
      tokenIn: '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
    },
    popularTokens: {
      '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee': 'AVAX',
      '0xb31f66aa3c1e785363f0875a1b74e27b85fd66c7': 'WAVAX',
      '0xa25eaf2906fa1a3a13edac9b9657108af7b703e3': 'ggAVAX',
      '0xe15bcb9e0ea69e6ab9fa080c4c4a5632896298c3': 'BAL',
      '0x9702230a8ea53601f5cd2dc00fdbc13d4df4a8c7': 'USDt',
      '0xb97ef9ef8734c71904d8002f8b6bc66dd9c48a6e': 'USDC',
      '0x152b9d0fdc40c096757f570a51e494bd4b943e50': 'BTC.b',
    },
  },
  contracts: {
    multicall2: '0xca11bde05977b3631167028862be2a173976ca11',
    balancer: {
      minter: '0x85a80afee867aDf27B50BdB7b76DA70f1E853062',
    },
    veDelegationProxy: '0x0c6052254551EAe3ECac77B01DFcf1025418828f',
    permit2: '0x000000000022D473030F116dDEE9F6B43aC78BA3',
  },
  pools: convertHexToLowerCase({}),
  layerZeroChainId: 106,
  supportsVeBalSync: true,
  lbps: {
    collateralTokens: [
      '0xb31f66aa3c1e785363f0875a1b74e27b85fd66c7', // WAVAX
      '0x49d5c2bdffac6ce2bfdb6640f4f80f226bc10bab', // WETH.e
      '0xb97ef9ef8734c71904d8002f8b6bc66dd9c48a6e', // USDC
    ],
  },
  hasAura: true,
}

export default networkConfig

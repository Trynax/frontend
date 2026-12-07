import { GqlChainValues } from '@repo/lib/shared/services/api/graphql-enums'
import { NetworkConfig } from '../config.types'
import { convertHexToLowerCase } from '@repo/lib/shared/utils/objects'

const networkConfig: NetworkConfig = {
  chainId: 10,
  name: 'Optimism Mainnet',
  shortName: 'Optimism',
  chain: GqlChainValues.Optimism,
  iconPath: '/images/chains/OPTIMISM.svg',
  blockExplorer: {
    baseUrl: 'https://optimistic.etherscan.io',
    name: 'Etherscan',
  },
  tokens: {
    addresses: {
      bal: '0xfe8b128ba8c78aabc59d4c64cee7ff28e9379921',
      wNativeAsset: '0x4200000000000000000000000000000000000006',
    },
    nativeAsset: {
      name: 'Ether',
      address: '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
      symbol: 'ETH',
      decimals: 18,
    },
    defaultSwapTokens: {
      tokenIn: '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
    },
    popularTokens: {
      '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee': 'ETH',
      '0x4200000000000000000000000000000000000006': 'WETH',
      '0x7f5c764cbc14f9669b88837ca1490cca17c31607': 'USDC.e',
      '0x68f180fcce6836688e9084f035309e29bf0a2095': 'WBTC',
      '0x4200000000000000000000000000000000000042': 'OP',
      '0x1f32b1c2345538c0c6f582fcb022739c4a194ebb': 'wstETH',
      '0x0b2c639c533813f4aa9d7837caf62653d097ff85': 'USDC',
      '0x94b008aa00579c1307b0ef2c499ad98a8ce58e58': 'USDT',
      '0xda10009cbd5d07dd0cecc66161fc93d7c9000da1': 'DAI',
      '0x97513e975a7fa9072c72c92d8000b0db90b163c5': 'multiBEETS',
      '0xb4bc46bc6cb217b59ea8f4530bae26bf69f677f0': 'BEETS',
      '0xfe8b128ba8c78aabc59d4c64cee7ff28e9379921': 'BAL',
      '0x1509706a6c66ca549ff0cb464de88231ddbe213b': 'AURA',
    },
  },
  contracts: {
    multicall2: '0x2dc0e2aa608532da689e89e237df582b783e552c',
    multicall3: '0xcA11bde05977b3631167028862bE2a173976CA11',
    balancer: {
      minter: '0x4fb47126Fa83A8734991E41B942Ac29A3266C968',
    },
    veDelegationProxy: '0x9dA18982a33FD0c7051B19F0d7C76F2d5E7e017c',
    permit2: '0x000000000022D473030F116dDEE9F6B43aC78BA3',
    merkl: {
      claims: '0x3Ef3D8bA38EBe18DB133cEc108f4D14CE00Dd9Ae',
    },
  },
  pools: convertHexToLowerCase({}),
  layerZeroChainId: 111,
  supportsVeBalSync: true,
  lbps: {
    collateralTokens: [
      '0x4200000000000000000000000000000000000006', // WETH
      '0x0b2c639c533813f4aa9d7837caf62653d097ff85', // USDC
    ],
  },
  hasAura: true,
}

export default networkConfig

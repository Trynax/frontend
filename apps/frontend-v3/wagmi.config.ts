import { defineConfig, loadEnv } from '@wagmi/cli'
import { etherscan } from '@wagmi/cli/plugins'

import { erc20Abi } from 'viem'

const CONTRACTS: Array<{ name: string; abi: any }> = [
  {
    name: 'erc20',
    abi: erc20Abi,
  },
]

export default defineConfig(() => {
  const env = loadEnv({
    mode: process.env.NODE_ENV,
    envDir: process.cwd(),
  })

  return {
    out: '../../packages/lib/modules/web3/contracts/abi/generated.ts',
    contracts: CONTRACTS,
    plugins: [
      etherscan({
        apiKey: env.ETHERSCAN_API_KEY || '<invalid>',
        chainId: 1,
        contracts: [
          // Uncomment and replace manual abi when vault is deployed in mainnet
          // {
          //   name: 'BalancerV3Vault',
          //   address: mainnetNetworkConfig.contracts.balancer.vaultV3,
          // },
          // Uncomment and replace manual abi when a Cow AMM pool is deployed in mainnet
          // {
          //   name: 'BalancerV1Pool',
          //   address: '0x232a18645c4e33dd64e6925e03da0f0dd77ad003', //CowAmm pool
          // },
          {
            name: 'BalancerV2GaugeV5',
            address: '0xbc02ef87f4e15ef78a571f3b2adcc726fee70d8b',
          },
          { name: 'BalancerMinter', address: '0x239e55F427D44C3cc793f49bFB507ebe76638a2b' },
          {
            name: 'veBal',
            address: '0xC128a9954e6c874eA3d62ce62B468bA073093F25',
          },
          {
            name: 'feeDistributor',
            address: '0xD3cf852898b21fc233251427c2DC93d3d604F3BB',
          },
          {
            name: 'veDelegationProxy',
            address: '0x6f5a2eE11E7a772AeB5114A20d0D7c0ff61EB8A0',
          },
          // Uncomment when Frontier VaultAdmin is deployed on Ethereum Mainnet
          // {
          //   name: 'VaultAdmin',
          //   address: mainnetNetworkConfig.contracts.balancer.vaultAdminV3,
          // },
          {
            name: 'GyroECLPPool',
            address: '0x2191Df821C198600499aA1f0031b1a7514D7A7D9',
          },
          {
            name: 'ReClammPool',
            address: '0xb847e40603aff979ff645f5a9a949d4ce80c3d01',
          },
          {
            name: 'BalancerV3WeightedPool',
            address: '0x3f89f8c0e0ffdfae0b97959303831fa893f1cfe0',
          },
          { name: 'BalancerV3StablePool', address: '0x57c23c58b1d8c3292c15becf07c62c5c52457a42' },
        ],
      }),
    ],
  }
})

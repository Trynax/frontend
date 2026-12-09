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
          {
            name: 'GyroECLPPool',
            address: '0x2191Df821C198600499aA1f0031b1a7514D7A7D9',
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

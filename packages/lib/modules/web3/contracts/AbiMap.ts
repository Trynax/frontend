import { permit2Abi } from '@frontier-fi/sdk'
import { parseAbi } from 'viem'

// Minimal ABI used by live Balancer V2/V3 -> Frontier V3 gauge migration unstake flow
const liquidityGaugeWithdrawAbi = parseAbi(['function withdraw(uint256 value)'])

export const AbiMap = {
  'balancer.LiquidityGauge': liquidityGaugeWithdrawAbi,
  permit2: permit2Abi,
}

export type AbiMapType = keyof typeof AbiMap | undefined

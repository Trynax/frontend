import { getChainId, getNetworkConfig } from '@repo/lib/config/app.config'
import type { GqlChain } from '../services/api/generated/graphql'
import { useReadContract } from 'wagmi'
import { vaultAdminAbi_V3 } from '@frontier-fi/sdk'

export function useGetMinimumTradeAmount(chain: GqlChain) {
  const chainId = getChainId(chain)
  const config = getNetworkConfig(chainId)

  const query = useReadContract({
    chainId,
    abi: vaultAdminAbi_V3,
    address: config.contracts.balancer.vaultAdminV3,
    functionName: 'getMinimumTradeAmount',
  })

  return {
    ...query,
    minimumTradeAmount: query.data ?? 0n,
  }
}

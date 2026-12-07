'use client'

import { getBoostedPoolStateWithBalancesV3, getPoolStateWithBalancesV3 } from '@frontier-fi/sdk'
import { withSdkRpcFallback } from '@repo/lib/modules/web3/transports'
import { onlyExplicitRefetch } from '@repo/lib/shared/utils/queries'
import { useQuery } from '@tanstack/react-query'
import { useBlockNumber } from 'wagmi'
import { LiquidityActionHelpers } from '../../LiquidityActionHelpers'
import { isBoosted, isV3Pool } from '../../../pool.helpers'
import { Pool } from '../../../pool.types'
import { getChainId } from '@repo/lib/config/app.config'

export type PoolStateWithBalancesQueryResult = ReturnType<typeof usePoolStateWithBalancesQuery>

export const poolStateWithBalancesQueryKey = (poolId: string) => [poolId] as const

export function usePoolStateWithBalancesQuery(pool: Pool) {
  const chainId = getChainId(pool.chain)
  const { data: blockNumber } = useBlockNumber({ chainId })

  const queryKey = poolStateWithBalancesQueryKey(pool.id)

  const helpers = new LiquidityActionHelpers(pool)

  const queryFn = async () => {
    if (!isV3Pool(pool)) {
      throw new Error(`Unsupported pool : ${pool.id} for pool state with balances query`)
    }

    try {
      return await withSdkRpcFallback(chainId, rpcUrl =>
        isBoosted(pool)
          ? getBoostedPoolStateWithBalancesV3(helpers.boostedPoolState, chainId, rpcUrl)
          : getPoolStateWithBalancesV3(helpers.poolState, chainId, rpcUrl)
      )
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      throw new Error(`Pool state with balances failed for ${pool.id}: ${message}`, {
        cause: error,
      })
    }
  }

  return useQuery({
    queryKey,
    queryFn,
    gcTime: 0,
    meta: {
      poolId: pool.id,
      chainId,
      blockNumber,
    },
    ...onlyExplicitRefetch,
  })
}

import { useMemo } from 'react'
import { Pool } from '../../pool/pool.types'

export enum ExpandedPoolType {
  Default = 'default',
}

export type ExpandedPoolInfo = Pool & {
  poolType: ExpandedPoolType
  poolPositionUsd: number
  uniqueKey: string
}

function generateUniqueKey(...args: string[]) {
  return args.join(' - ')
}

export function useExpandedPools(pools: Pool[]) {
  const expandedPools = useMemo(() => {
    return pools.map(pool => {
      const walletBalanceUsd = pool.userBalance?.walletBalanceUsd || 0
      const poolType = ExpandedPoolType.Default

      return {
        ...pool,
        poolType,
        poolPositionUsd: walletBalanceUsd,
        uniqueKey: generateUniqueKey(pool.id, poolType),
      }
    })
  }, [pools])

  return expandedPools
}

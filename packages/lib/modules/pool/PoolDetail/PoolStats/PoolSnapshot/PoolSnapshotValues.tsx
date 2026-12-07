import { memo } from 'react'
import { Heading, Skeleton, VStack } from '@chakra-ui/react'
import { useCurrency } from '@repo/lib/shared/hooks/useCurrency'
import { usePool } from '../../../PoolProvider'
import MainAprTooltip from '@repo/lib/shared/components/tooltips/apr-tooltip/MainAprTooltip'
import FadeInOnView from '@repo/lib/shared/components/containers/FadeInOnView'
import { LabelWithTooltip } from '@repo/lib/shared/components/tooltips/LabelWithTooltip'
import { PoolTotalLiquidityDisplay } from '../../PoolTotalLiquidityDisplay'

type PoolStatsValues = {
  totalLiquidity: string
  volume24h: string
  income24h: string
}

const MemoizedMainAprTooltip = memo(MainAprTooltip)

export function PoolSnapshotValues() {
  const { pool, tvl, isLoading: isLoadingPool } = usePool()
  const { toCurrency } = useCurrency()

  const poolStatsValues: PoolStatsValues | undefined = pool
    ? {
        totalLiquidity: toCurrency(tvl, { abbreviated: false }),
        volume24h: toCurrency(pool.dynamicData.volume24h, { abbreviated: false }),
        income24h: toCurrency(pool.dynamicData.fees24h, { abbreviated: false }),
      }
    : undefined

  return (
    <>
      <FadeInOnView scaleUp={false}>
        <VStack align="flex-start" spacing="xxs" w="full">
          <LabelWithTooltip
            label="TVL"
            tooltip="The Total Value Locked (TVL) of the pool. This is the sum of the value of all the assets in the pool."
          />
          {isLoadingPool && !Number(tvl) ? ( // Only show loading state when we have no TVL
            <Skeleton height="28px" w="100px" />
          ) : (
            <PoolTotalLiquidityDisplay
              size="h4"
              totalLiquidity={poolStatsValues?.totalLiquidity || ''}
            />
          )}
        </VStack>
      </FadeInOnView>
      <FadeInOnView scaleUp={false}>
        <VStack align="flex-start" spacing="xxs" w="full">
          <LabelWithTooltip
            label="Swap vol (24h)"
            tooltip="The swap volume routing through this pool over the last 24 hours from this UI and aggregator partners (like CowSwap). Unlike the daily chart, which tracks volume since the last UTC midnight, this number always reflects a full 24 hour period."
          />
          {poolStatsValues ? (
            <Heading size="h4">{poolStatsValues.volume24h}</Heading>
          ) : (
            <Skeleton height="28px" w="100px" />
          )}
        </VStack>
      </FadeInOnView>
      <FadeInOnView scaleUp={false}>
        <VStack align="flex-start" spacing="xxs" w="full">
          <LabelWithTooltip
            label="APR for LPs"
            tooltip="The APR for Liquidity Providers (LPs) based on the last 24h performance of the pool. It includes yield from various sources, including swap fees, yield-bearing tokens and Merkl incentives."
          />
          <MemoizedMainAprTooltip
            aprItems={pool.dynamicData.aprItems}
            chain={pool.chain}
            height="28px"
            pool={pool}
            poolId={pool.id}
            textProps={{
              fontSize: ['xl', 'xl', '2xl'],
              fontWeight: 'bold',
              lineHeight: '28px',
            }}
          />
        </VStack>
      </FadeInOnView>
      <FadeInOnView scaleUp={false}>
        <VStack align="flex-start" spacing="xxs" w="full">
          <LabelWithTooltip
            label="Swap fees (24h)"
            tooltip="The swap fees from trades routed through this pool over the last 24 hours from this UI and aggregator partners (like CowSwap). Unlike the daily fee chart, which tracks swap fees since the last UTC midnight, this number always reflects a full 24 hour period."
          />

          {poolStatsValues ? (
            <Heading size="h4">{poolStatsValues.income24h}</Heading>
          ) : (
            <Skeleton height="28px" w="100px" />
          )}
        </VStack>
      </FadeInOnView>
    </>
  )
}

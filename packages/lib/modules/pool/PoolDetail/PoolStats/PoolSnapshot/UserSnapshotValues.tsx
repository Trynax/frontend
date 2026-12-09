'use client'

import { memo, useMemo } from 'react'
import { HStack, Heading, Skeleton, Text, VStack } from '@chakra-ui/react'
import { useCurrency } from '@repo/lib/shared/hooks/useCurrency'
import { getTotalAprRaw } from '../../../pool.utils'
import { usePool } from '../../../PoolProvider'
import { bn } from '@repo/lib/shared/utils/numbers'
import MainAprTooltip from '@repo/lib/shared/components/tooltips/apr-tooltip/MainAprTooltip'
import FadeInOnView from '@repo/lib/shared/components/containers/FadeInOnView'
import { LabelWithTooltip } from '@repo/lib/shared/components/tooltips/LabelWithTooltip'
import { PROJECT_CONFIG } from '@repo/lib/config/getProjectConfig'

export type PoolMyStatsValues = {
  myLiquidity: number
  myPotentialWeeklyYield: string
}

const POSSIBLE_LIQUIDITY_BALANCE_USD = 10000

const MemoizedMainAprTooltip = memo(MainAprTooltip)

export function UserSnapshotValues() {
  const { isLoading: isLoadingPool, myLiquiditySectionRef, pool } = usePool()
  const { toCurrency } = useCurrency()

  const myAprRaw = getTotalAprRaw(pool.dynamicData.aprItems)

  const poolMyStatsValues: PoolMyStatsValues | undefined = useMemo(() => {
    if (pool && pool.userBalance && !isLoadingPool) {
      const totalBalanceUsd = pool.userBalance.totalBalanceUsd

      return {
        myLiquidity: totalBalanceUsd,
        myPotentialWeeklyYield: bn(totalBalanceUsd || POSSIBLE_LIQUIDITY_BALANCE_USD)
          .times(bn(myAprRaw).div(52))
          .toFixed(2),
      }
    }
  }, [pool, myAprRaw, isLoadingPool])

  function handleClick() {
    myLiquiditySectionRef?.current?.scrollIntoView({ behavior: 'smooth' })
  }

  return (
    <>
      <FadeInOnView scaleUp={false}>
        <VStack align="flex-start" spacing="xxs" w="full">
          <LabelWithTooltip
            label="My liquidity"
            tooltip="The value of all your tokens in this pool."
          />
          {poolMyStatsValues ? (
            poolMyStatsValues.myLiquidity ? (
              <HStack onClick={handleClick}>
                <Heading cursor="pointer" size="h4">
                  {toCurrency(poolMyStatsValues.myLiquidity)}
                </Heading>
                <Text
                  _groupHover={{ opacity: '1' }}
                  color="font.link"
                  cursor="pointer"
                  fontSize="sm"
                  opacity="0"
                  transition="opacity 0.2s var(--ease-out-cubic)"
                >
                  Manage
                </Text>
              </HStack>
            ) : (
              <Heading size="h4">&mdash;</Heading>
            )
          ) : (
            <Skeleton height="28px" w="100px" />
          )}
        </VStack>
      </FadeInOnView>
      <FadeInOnView scaleUp={false}>
        <VStack align="flex-start" spacing="xxs" w="full">
          <LabelWithTooltip
            label="My APR"
            tooltip={`The APR you are likely to earn this week from providing liquidity to this pool on ${PROJECT_CONFIG.projectName}.`}
          />
          {poolMyStatsValues && poolMyStatsValues.myLiquidity ? (
            <MemoizedMainAprTooltip
              aprItems={pool.dynamicData.aprItems}
              chain={pool.chain}
              height="28px"
              pool={pool}
              poolId={pool.id}
              textProps={{ fontWeight: 'bold', fontSize: '2xl', lineHeight: '28px' }}
            />
          ) : (
            <Heading size="h4">&mdash;</Heading>
          )}
        </VStack>
      </FadeInOnView>
      <FadeInOnView scaleUp={false}>
        <VStack align="flex-start" spacing="xxs" w="full">
          {poolMyStatsValues && !poolMyStatsValues.myLiquidity ? (
            <LabelWithTooltip
              label="My potential weekly yield on $10k"
              tooltip="The amount you could earn each week if you added $10,000 to this pool at its current APR. If there is an APR range, the amount displayed is based on the minimum APR."
            />
          ) : (
            <LabelWithTooltip
              label="My potential weekly yield"
              tooltip="The amount you could earn this week from providing liquidity to this pool."
            />
          )}

          {poolMyStatsValues ? (
            <Heading size="h4">{toCurrency(poolMyStatsValues.myPotentialWeeklyYield)}</Heading>
          ) : (
            <Skeleton height="28px" w="100px" />
          )}
        </VStack>
      </FadeInOnView>
    </>
  )
}

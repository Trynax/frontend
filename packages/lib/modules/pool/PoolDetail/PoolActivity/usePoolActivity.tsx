'use client'

import { useMandatoryContext } from '@repo/lib/shared/utils/contexts'
import { PropsWithChildren, createContext, useCallback, useMemo, useState } from 'react'
import { useParams } from 'next/navigation'
import { PoolVariant } from '../../pool.types'
import { usePool } from '../../PoolProvider'
import { GqlPoolEventTypeValues } from '@repo/lib/shared/services/api/graphql-enums'
import { usePoolEvents } from '../../usePoolEvents'
import { ChainSlug, getChainSlug, tryGetSupportedChainSlug } from '../../pool.utils'
import { getPoolActivityDateCaption, getPoolActivityTitle } from '../../pool.helpers'
import { useTokens } from '@repo/lib/modules/tokens/TokensProvider'
import { fNum } from '@repo/lib/shared/utils/numbers'
import { ButtonGroupOption } from '@repo/lib/shared/components/btns/button-group/ButtonGroup'
import {
  PoolActivity,
  PoolActivityAggregator,
  PoolActivityEl,
  PoolActivityTokens,
  SortingBy,
  getPoolActivityTabsList,
} from './poolActivity.types'
import { PaginationState } from '@repo/lib/shared/components/pagination/pagination.types'
import { usePoolActivityViewType } from '../PoolActivityViewType/usePoolActivityViewType'
import { sortAlphabetically } from '@repo/lib/shared/utils/sorting'
import { Sorting } from '@repo/lib/shared/components/tables/SortableHeader'
import { ApiToken } from '@repo/lib/modules/tokens/token.types'

export type PoolActivityResponse = ReturnType<typeof usePoolActivityLogic>
export const PoolActivityContext = createContext<PoolActivityResponse | null>(null)

const MAX_EVENTS = 500

function comparePoolEventsByTime(a: PoolActivityEl, b: PoolActivityEl): number {
  const timeDiff = a[0] - b[0]
  if (timeDiff !== 0) return timeDiff

  if (a[2].blockNumber !== undefined && b[2].blockNumber !== undefined) {
    const blockDiff = a[2].blockNumber - b[2].blockNumber
    if (blockDiff !== 0) return blockDiff
  }

  if (a[2].logIndex !== undefined && b[2].logIndex !== undefined) {
    return a[2].logIndex - b[2].logIndex
  }

  return 0
}

function usePoolActivityLogic() {
  const { id: poolId, variant, chain } = useParams()
  const { pool } = usePool()
  const { getToken } = useTokens()
  const [sorting, setSorting] = useState<Sorting>(Sorting.desc)
  const [sortingBy, setSortingBy] = useState<SortingBy>(SortingBy.time)
  const [first, setFirst] = useState(10)
  const [skip, setSkip] = useState(0)
  const [isExpanded, setIsExpanded] = useState(false)
  const { isChartView, isListView } = usePoolActivityViewType()

  const _chain = getChainSlug(chain as ChainSlug)
  const eventChain = pool?.chain ?? tryGetSupportedChainSlug(chain as string)

  const tabsList = useMemo(() => {
    const poolType = pool?.type
    if (!poolType || typeof variant !== 'string') return []

    return getPoolActivityTabsList({
      variant: variant as PoolVariant,
      poolType: poolType,
    })
  }, [pool?.type, variant])

  const [activeTab, setActiveTab] = useState<ButtonGroupOption | undefined>(tabsList[0])

  const { loading, data, previousData } = usePoolEvents({
    poolId: poolId as string,
    chainIn: eventChain ? [eventChain] : [],
    first: MAX_EVENTS,
    skip: 0,
    type: toEventType(activeTab?.value),
    includeAggregator: isListView,
  })

  const response = data ?? previousData

  const count = response?.poolEvents.length ?? 0

  const { allPoolEvents, poolActivityData } = useMemo(() => {
    if (!response) {
      return {
        allPoolEvents: [] as PoolActivityEl[],
        poolActivityData: { adds: [], removes: [], swaps: [] } as PoolActivity,
      }
    }

    const { poolEvents: events } = response
    const all: PoolActivityEl[] = []

    const data = events.reduce(
      (acc: PoolActivity, item) => {
        const { type, timestamp, blockNumber, logIndex, valueUSD, userAddress, tx, id } = item

        const usdValue = valueUSD.toString() ?? ''
        const tokens: PoolActivityTokens[] = []
        let aggregators: PoolActivityAggregator[] = []

        if (item.__typename === 'GqlPoolAddRemoveEventV3') {
          item.tokens.forEach(token => {
            const tokenInfo =
              getToken(token.address, _chain) ||
              (pool.poolTokens.find(
                poolToken => poolToken.address === token.address
              ) as unknown as ApiToken)

            tokens.push({
              token: tokenInfo,
              amount: token.amount,
            })
          })
        }

        if (item.__typename === 'GqlPoolSwapEventV3') {
          aggregators = item.aggregators ?? []

          const tokenIn =
            getToken(item.tokenIn.address, _chain) ||
            (pool.poolTokens.find(
              token => token.address === item.tokenIn.address
            ) as unknown as ApiToken)

          const tokenOut =
            getToken(item.tokenOut.address, _chain) ||
            (pool.poolTokens.find(
              token => token.address === item.tokenOut.address
            ) as unknown as ApiToken)

          tokens.push({
            token: tokenIn,
            amount: item.tokenIn.amount,
          })

          tokens.push({
            token: tokenOut,
            amount: item.tokenOut.amount,
          })
        }

        const elToPush = [
          timestamp,
          isExpanded ? usdValue : '0',
          {
            userAddress,
            tokens,
            usdValue,
            tx,
            action: 'swap',
            id,
            blockNumber,
            logIndex,
          }, // action will be overwritten again below
        ] as PoolActivityEl

        switch (type) {
          case GqlPoolEventTypeValues.Add: {
            const addEl: PoolActivityEl = [
              elToPush[0],
              elToPush[1],
              { ...elToPush[2], action: 'add' },
            ]

            acc.adds.push(addEl)
            all.push(addEl)
            break
          }

          case GqlPoolEventTypeValues.Remove: {
            const removeEl: PoolActivityEl = [
              elToPush[0],
              elToPush[1],
              { ...elToPush[2], action: 'remove' },
            ]

            acc.removes.push(removeEl)
            all.push(removeEl)
            break
          }

          case GqlPoolEventTypeValues.Swap: {
            const swapEl: PoolActivityEl = [
              elToPush[0],
              elToPush[1],
              { ...elToPush[2], action: 'swap', aggregators },
            ]

            acc.swaps.push(swapEl)
            all.push(swapEl)
            break
          }
        }

        return acc
      },
      { adds: [], removes: [], swaps: [] }
    )

    return { allPoolEvents: all, poolActivityData: data }
  }, [response, isExpanded])

  const pagination: PaginationState = useMemo(
    () => ({
      pageIndex: skip / first,
      pageSize: first,
    }),
    [skip, first]
  )

  function setPagination(newPagination: PaginationState) {
    setFirst(newPagination.pageSize)
    setSkip(newPagination.pageIndex * newPagination.pageSize)
  }

  function selectActiveTab(option: ButtonGroupOption) {
    setActiveTab(option)
    setSkip(0)
  }

  const sortPoolEvents = useCallback(
    (events: PoolActivityEl[], sortBy: SortingBy, order: Sorting) => {
      return [...events].sort((a, b) => {
        let compareValue = 0

        switch (sortBy) {
          case SortingBy.time:
            compareValue = comparePoolEventsByTime(a, b)
            break
          case SortingBy.value:
            compareValue = Number(a[2].usdValue) - Number(b[2].usdValue)
            break
          case SortingBy.action:
            compareValue = sortAlphabetically(a[2].action, b[2].action)
            break
        }

        if (compareValue !== 0) {
          return order === Sorting.asc ? compareValue : -compareValue
        }

        return comparePoolEventsByTime(b, a)
      })
    },
    []
  )

  const poolEvents = useMemo(() => {
    if (activeTab?.value === 'all') return allPoolEvents
    if (activeTab?.value === 'adds') return poolActivityData.adds
    if (activeTab?.value === 'removes') return poolActivityData.removes
    if (activeTab?.value === 'swaps') return poolActivityData.swaps

    return []
  }, [activeTab?.value, allPoolEvents, poolActivityData])

  const maxYAxisValue = useMemo(() => {
    if (poolEvents.length === 0) return 0

    return Math.max(
      ...poolEvents.map(event => {
        return parseFloat(event[2].usdValue)
      })
    )
  }, [poolEvents])

  const minDate = useMemo(() => {
    if (poolEvents.length === 0) return 0
    return Math.min(...poolEvents.map(event => event[0]))
  }, [poolEvents])

  const maxDate = useMemo(() => {
    if (poolEvents.length === 0) return 0
    return Math.max(...poolEvents.map(event => event[0]))
  }, [poolEvents])

  const sortedPoolEvents = useMemo(() => {
    const sortedEvents = sortPoolEvents(poolEvents, sortingBy, sorting)

    return isChartView
      ? sortedEvents.slice(0, sortedEvents.length)
      : sortedEvents.slice(
          pagination.pageIndex * pagination.pageSize,
          pagination.pageSize * (pagination.pageIndex + 1)
        )
  }, [poolEvents, pagination, sorting, sortingBy, sortPoolEvents, isChartView])

  function toggleSorting() {
    setSorting(sorting === Sorting.asc ? Sorting.desc : Sorting.asc)
  }

  const showPagination = useMemo(() => {
    return !!poolEvents.length && poolEvents.length > pagination.pageSize
  }, [poolEvents, pagination])

  const getDateCaption = useCallback(() => {
    return getPoolActivityDateCaption(minDate)
  }, [minDate])

  const transactionsLabel = useMemo(() => {
    const title = getPoolActivityTitle(activeTab?.value, poolEvents.length)
    return `${fNum('integer', poolEvents.length)} ${title} ${getDateCaption()}`
  }, [activeTab?.value, poolEvents, getDateCaption])

  return {
    isLoading: loading,
    isExpanded,
    dataSize: poolEvents.length,
    activeTab,
    tabsList,
    poolActivityData,
    transactionsLabel,
    pagination,
    sortedPoolEvents,
    count,
    showPagination,
    sorting,
    sortingBy,
    isSortedByTime: sortingBy === SortingBy.time,
    isSortedByValue: sortingBy === SortingBy.value,
    isSortedByAction: sortingBy === SortingBy.action,
    minDate,
    maxDate,
    maxYAxisValue,
    setSorting,
    toggleSorting,
    setSortingBy,
    setActiveTab: selectActiveTab,
    setIsExpanded,
    getDateCaption,
    setPagination,
    sortPoolEvents,
    setSkip,
  }
}

export function PoolActivityProvider({ children }: PropsWithChildren) {
  const hook = usePoolActivityLogic()
  return <PoolActivityContext.Provider value={hook}>{children}</PoolActivityContext.Provider>
}

export const usePoolActivity = (): PoolActivityResponse =>
  useMandatoryContext(PoolActivityContext, 'PoolActivity')

function toEventType(activeTab: string | undefined) {
  if (activeTab === 'swaps') return GqlPoolEventTypeValues.Swap
  if (activeTab === 'adds') return GqlPoolEventTypeValues.Add
  if (activeTab === 'removes') return GqlPoolEventTypeValues.Remove

  return undefined
}

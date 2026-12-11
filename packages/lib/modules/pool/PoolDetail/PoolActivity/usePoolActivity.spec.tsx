import {
  GqlChainValues,
  GqlPoolEventTypeValues,
  GqlPoolTypeValues,
} from '@repo/lib/shared/services/api/graphql-enums'
import { Sorting } from '@repo/lib/shared/components/tables/SortableHeader'
import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { SortingBy } from './poolActivity.types'
import { PoolActivityProvider, usePoolActivity } from './usePoolActivity'

const usePoolEventsMock = vi.fn()
const usePoolActivityViewTypeMock = vi.fn()

vi.mock('next/navigation', () => ({
  useParams: () => ({
    id: '0x9c5040e90623486043019bf5debdc8af82488daa',
    variant: 'v3',
    chain: 'base',
  }),
}))

vi.mock('../../PoolProvider', () => ({
  usePool: () => ({
    pool: {
      id: '0x9c5040e90623486043019bf5debdc8af82488daa',
      type: GqlPoolTypeValues.GyroE,
      poolTokens: [],
    },
  }),
}))

vi.mock('@repo/lib/modules/tokens/TokensProvider', () => ({
  useTokens: () => ({
    getToken: () => undefined,
  }),
}))

vi.mock('../../usePoolEvents', () => ({
  usePoolEvents: (...args: unknown[]) => usePoolEventsMock(...args),
}))

vi.mock('../PoolActivityViewType/usePoolActivityViewType', () => ({
  usePoolActivityViewType: () => usePoolActivityViewTypeMock(),
}))

describe('usePoolActivity', () => {
  beforeEach(() => {
    vi.clearAllMocks()

    usePoolEventsMock.mockReturnValue({
      loading: false,
      data: { poolEvents: [] },
      previousData: undefined,
    })
  })

  test('omits aggregator metadata in chart view and requests it in list view', () => {
    usePoolActivityViewTypeMock.mockReturnValue({
      isChartView: true,
      isListView: false,
    })

    const { rerender } = renderHook(() => usePoolActivity(), {
      wrapper: PoolActivityProvider,
    })

    expect(usePoolEventsMock).toHaveBeenCalledWith(
      expect.objectContaining({
        chainIn: [GqlChainValues.Base],
        includeAggregator: false,
      })
    )

    usePoolEventsMock.mockClear()

    usePoolActivityViewTypeMock.mockReturnValue({
      isChartView: false,
      isListView: true,
    })

    rerender()

    expect(usePoolEventsMock).toHaveBeenCalledWith(
      expect.objectContaining({
        chainIn: [GqlChainValues.Base],
        includeAggregator: true,
      })
    )
  })

  test('returns to the first page when switching activity types', () => {
    usePoolActivityViewTypeMock.mockReturnValue({
      isChartView: false,
      isListView: true,
    })

    const poolId = '0x9c5040e90623486043019bf5debdc8af82488daa'

    const swaps = Array.from({ length: 25 }, (_, index) => ({
      __typename: 'GqlPoolSwapEventV3',
      id: `0xswap${index}`,
      poolId,
      timestamp: 1700000025 - index,
      blockNumber: 125 - index,
      logIndex: 1,
      tx: `0xtx${index}`,
      type: GqlPoolEventTypeValues.Swap,
      valueUSD: 1,
      chain: GqlChainValues.Base,
      userAddress: '0xuser',
      sender: '0xuser',
      tokenIn: { address: '0xtokena', amount: '1' },
      tokenOut: { address: '0xtokenb', amount: '1' },
    }))

    const add = {
      __typename: 'GqlPoolAddRemoveEventV3',
      id: '0xadd',
      poolId,
      timestamp: 1700000000,
      blockNumber: 100,
      logIndex: 1,
      tx: '0xaddtx',
      type: GqlPoolEventTypeValues.Add,
      valueUSD: 1,
      chain: GqlChainValues.Base,
      userAddress: '0xuser',
      tokens: [],
    }

    usePoolEventsMock.mockImplementation(({ type }) => ({
      loading: false,
      data: { poolEvents: type === GqlPoolEventTypeValues.Add ? [add] : [...swaps, add] },
      previousData: undefined,
    }))

    const { result } = renderHook(() => usePoolActivity(), {
      wrapper: PoolActivityProvider,
    })

    act(() => result.current.setPagination({ pageIndex: 2, pageSize: 10 }))
    expect(result.current.pagination.pageIndex).toBe(2)

    act(() => result.current.setActiveTab({ value: 'adds', label: 'Adds' }))

    expect(usePoolEventsMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: GqlPoolEventTypeValues.Add })
    )

    expect(result.current.pagination).toEqual({ pageIndex: 0, pageSize: 10 })
    expect(result.current.sortedPoolEvents.map(event => event[2].id)).toEqual(['0xadd'])
    expect(result.current.showPagination).toBe(false)
  })

  test('preserves ordered multi-aggregator arrays on swap events', () => {
    usePoolActivityViewTypeMock.mockReturnValue({
      isChartView: false,
      isListView: true,
    })

    const aggregators = [
      {
        id: 'aggregator_lifi',
        name: 'LI.FI',
        logoUrl:
          'https://raw.githubusercontent.com/frontier-fi/metadata/main/aggregators/images/lifi.png',
        url: 'https://li.fi',
      },
      {
        id: 'aggregator_1inch',
        name: '1inch',
        logoUrl:
          'https://raw.githubusercontent.com/frontier-fi/metadata/main/aggregators/images/1inch.png',
        url: 'https://1inch.io',
      },
    ]

    usePoolEventsMock.mockReturnValue({
      loading: false,
      data: {
        poolEvents: [
          {
            __typename: 'GqlPoolSwapEventV3',
            id: '0xswap1',
            poolId: '0x9c5040e90623486043019bf5debdc8af82488daa',
            timestamp: 1700000000,
            blockNumber: 100,
            logIndex: 10,
            tx: '0xtx1',
            type: GqlPoolEventTypeValues.Swap,
            valueUSD: 100,
            chain: GqlChainValues.Base,
            userAddress: '0xuser1',
            sender: '0xuser1',
            tokenIn: { address: '0xtokena', amount: '10' },
            tokenOut: { address: '0xtokenb', amount: '9' },
            aggregators,
          },
          {
            __typename: 'GqlPoolSwapEventV3',
            id: '0xswap2',
            poolId: '0x9c5040e90623486043019bf5debdc8af82488daa',
            timestamp: 1700000001,
            blockNumber: 101,
            logIndex: 5,
            tx: '0xtx2',
            type: GqlPoolEventTypeValues.Swap,
            valueUSD: 50,
            chain: GqlChainValues.Base,
            userAddress: '0xuser2',
            sender: '0xuser2',
            tokenIn: { address: '0xtokena', amount: '5' },
            tokenOut: { address: '0xtokenb', amount: '4.5' },
          },
        ],
      },
      previousData: undefined,
    })

    const { result } = renderHook(() => usePoolActivity(), {
      wrapper: PoolActivityProvider,
    })

    expect(result.current.poolActivityData.swaps).toHaveLength(2)
    expect(result.current.poolActivityData.swaps[0]?.[2].aggregators).toEqual(aggregators)
    expect(result.current.poolActivityData.swaps[1]?.[2].aggregators).toEqual([])
  })

  test('orders same-block events by logIndex regardless of event type in desc and asc order', () => {
    usePoolActivityViewTypeMock.mockReturnValue({
      isChartView: false,
      isListView: true,
    })

    usePoolEventsMock.mockReturnValue({
      loading: false,
      data: {
        poolEvents: [
          {
            __typename: 'GqlPoolSwapEventV3',
            id: '0xswap-block2-tx2',
            poolId: '0x9c5040e90623486043019bf5debdc8af82488daa',
            timestamp: 1796637083,
            blockNumber: 26577555,
            logIndex: 63,
            tx: '0x3158',
            type: GqlPoolEventTypeValues.Swap,
            valueUSD: 142.81,
            chain: GqlChainValues.Base,
            userAddress: '0xuser1',
            sender: '0xuser1',
            tokenIn: { address: '0xtokena', amount: '1' },
            tokenOut: { address: '0xtokenb', amount: '1' },
          },
          {
            __typename: 'GqlPoolSwapEventV3',
            id: '0xswap-block2-tx1-leg2',
            poolId: '0x9c5040e90623486043019bf5debdc8af82488daa',
            timestamp: 1796637083,
            blockNumber: 26577555,
            logIndex: 39,
            tx: '0x7fb6',
            type: GqlPoolEventTypeValues.Swap,
            valueUSD: 187.9,
            chain: GqlChainValues.Base,
            userAddress: '0xuser2',
            sender: '0xuser2',
            tokenIn: { address: '0xtokena', amount: '2' },
            tokenOut: { address: '0xtokenb', amount: '2' },
          },
          {
            __typename: 'GqlPoolSwapEventV3',
            id: '0xswap-block2-tx1-leg1',
            poolId: '0x9c5040e90623486043019bf5debdc8af82488daa',
            timestamp: 1796637083,
            blockNumber: 26577555,
            logIndex: 36,
            tx: '0x7fb6',
            type: GqlPoolEventTypeValues.Swap,
            valueUSD: 65.54,
            chain: GqlChainValues.Base,
            userAddress: '0xuser2',
            sender: '0xuser2',
            tokenIn: { address: '0xtokena', amount: '0.5' },
            tokenOut: { address: '0xtokenb', amount: '0.5' },
          },
          {
            __typename: 'GqlPoolSwapEventV3',
            id: '0xswap-block1-arb',
            poolId: '0x9c5040e90623486043019bf5debdc8af82488daa',
            timestamp: 1796637059,
            blockNumber: 26577553,
            logIndex: 257,
            tx: '0x27d6',
            type: GqlPoolEventTypeValues.Swap,
            valueUSD: 258.85,
            chain: GqlChainValues.Base,
            userAddress: '0xarb',
            sender: '0xarb',
            tokenIn: { address: '0xtokena', amount: '3' },
            tokenOut: { address: '0xtokenb', amount: '3' },
          },
          {
            __typename: 'GqlPoolAddRemoveEventV3',
            id: '0xadd-block1',
            poolId: '0x9c5040e90623486043019bf5debdc8af82488daa',
            timestamp: 1796637059,
            blockNumber: 26577553,
            logIndex: 231,
            tx: '0xcb4f',
            type: GqlPoolEventTypeValues.Add,
            valueUSD: 1841.68,
            chain: GqlChainValues.Base,
            userAddress: '0xlp',
            tokens: [{ address: '0xtokena', amount: '10', valueUSD: 1841.68 }],
          },
        ],
      },
      previousData: undefined,
    })

    const { result } = renderHook(() => usePoolActivity(), {
      wrapper: PoolActivityProvider,
    })

    // Default Time desc: newer block first, higher logIndex first within same block
    expect(result.current.sortedPoolEvents.map(event => event[2].id)).toEqual([
      '0xswap-block2-tx2',
      '0xswap-block2-tx1-leg2',
      '0xswap-block2-tx1-leg1',
      '0xswap-block1-arb',
      '0xadd-block1',
    ])

    act(() => {
      result.current.toggleSorting()
    })

    // Time asc: strictly reverses into execution order
    expect(result.current.sortedPoolEvents.map(event => event[2].id)).toEqual([
      '0xadd-block1',
      '0xswap-block1-arb',
      '0xswap-block2-tx1-leg1',
      '0xswap-block2-tx1-leg2',
      '0xswap-block2-tx2',
    ])
  })

  test('breaks same-timestamp ties across consecutive blocks by blockNumber', () => {
    usePoolActivityViewTypeMock.mockReturnValue({
      isChartView: false,
      isListView: true,
    })

    usePoolEventsMock.mockReturnValue({
      loading: false,
      data: {
        poolEvents: [
          {
            __typename: 'GqlPoolAddRemoveEventV3',
            id: '0xblock-100',
            poolId: '0x9c5040e90623486043019bf5debdc8af82488daa',
            timestamp: 1700000000,
            blockNumber: 100,
            logIndex: 500,
            tx: '0xtx100',
            type: GqlPoolEventTypeValues.Add,
            valueUSD: 100,
            chain: GqlChainValues.Base,
            userAddress: '0xuser1',
            tokens: [{ address: '0xtokena', amount: '1', valueUSD: 100 }],
          },
          {
            __typename: 'GqlPoolSwapEventV3',
            id: '0xblock-101',
            poolId: '0x9c5040e90623486043019bf5debdc8af82488daa',
            timestamp: 1700000000,
            blockNumber: 101,
            logIndex: 1,
            tx: '0xtx101',
            type: GqlPoolEventTypeValues.Swap,
            valueUSD: 50,
            chain: GqlChainValues.Base,
            userAddress: '0xuser2',
            sender: '0xuser2',
            tokenIn: { address: '0xtokena', amount: '1' },
            tokenOut: { address: '0xtokenb', amount: '1' },
          },
        ],
      },
      previousData: undefined,
    })

    const { result } = renderHook(() => usePoolActivity(), {
      wrapper: PoolActivityProvider,
    })

    expect(result.current.sortedPoolEvents.map(event => event[2].id)).toEqual([
      '0xblock-101',
      '0xblock-100',
    ])

    act(() => {
      result.current.toggleSorting()
    })

    expect(result.current.sortedPoolEvents.map(event => event[2].id)).toEqual([
      '0xblock-100',
      '0xblock-101',
    ])
  })

  test('breaks value and action sort ties using descending on-chain order', () => {
    usePoolActivityViewTypeMock.mockReturnValue({
      isChartView: false,
      isListView: true,
    })

    usePoolEventsMock.mockReturnValue({
      loading: false,
      data: {
        poolEvents: [
          {
            __typename: 'GqlPoolAddRemoveEventV3',
            id: '0xadd-first',
            poolId: '0x9c5040e90623486043019bf5debdc8af82488daa',
            timestamp: 1700000000,
            blockNumber: 200,
            logIndex: 10,
            tx: '0xtx1',
            type: GqlPoolEventTypeValues.Add,
            valueUSD: 100,
            chain: GqlChainValues.Base,
            userAddress: '0xuser1',
            tokens: [{ address: '0xtokena', amount: '1', valueUSD: 100 }],
          },
          {
            __typename: 'GqlPoolSwapEventV3',
            id: '0xswap-second',
            poolId: '0x9c5040e90623486043019bf5debdc8af82488daa',
            timestamp: 1700000000,
            blockNumber: 200,
            logIndex: 20,
            tx: '0xtx2',
            type: GqlPoolEventTypeValues.Swap,
            valueUSD: 100,
            chain: GqlChainValues.Base,
            userAddress: '0xuser2',
            sender: '0xuser2',
            tokenIn: { address: '0xtokena', amount: '1' },
            tokenOut: { address: '0xtokenb', amount: '1' },
          },
          {
            __typename: 'GqlPoolSwapEventV3',
            id: '0xswap-third',
            poolId: '0x9c5040e90623486043019bf5debdc8af82488daa',
            timestamp: 1700000000,
            blockNumber: 200,
            logIndex: 30,
            tx: '0xtx3',
            type: GqlPoolEventTypeValues.Swap,
            valueUSD: 50,
            chain: GqlChainValues.Base,
            userAddress: '0xuser3',
            sender: '0xuser3',
            tokenIn: { address: '0xtokena', amount: '0.5' },
            tokenOut: { address: '0xtokenb', amount: '0.5' },
          },
        ],
      },
      previousData: undefined,
    })

    const { result } = renderHook(() => usePoolActivity(), {
      wrapper: PoolActivityProvider,
    })

    act(() => {
      result.current.setSortingBy(SortingBy.value)
      result.current.setSorting(Sorting.desc)
    })

    expect(result.current.sortedPoolEvents.map(event => event[2].id)).toEqual([
      '0xswap-second',
      '0xadd-first',
      '0xswap-third',
    ])

    act(() => {
      result.current.setSortingBy(SortingBy.action)
      result.current.setSorting(Sorting.asc)
    })

    expect(result.current.sortedPoolEvents.map(event => event[2].id)).toEqual([
      '0xadd-first',
      '0xswap-third',
      '0xswap-second',
    ])
  })
})

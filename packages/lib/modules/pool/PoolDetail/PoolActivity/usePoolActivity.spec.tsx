import {
  GqlChainValues,
  GqlPoolEventTypeValues,
  GqlPoolTypeValues,
} from '@repo/lib/shared/services/api/graphql-enums'
import { renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, test, vi } from 'vitest'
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
})

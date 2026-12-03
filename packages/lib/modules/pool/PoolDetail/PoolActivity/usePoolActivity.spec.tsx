import { GqlChainValues, GqlPoolTypeValues } from '@repo/lib/shared/services/api/graphql-enums'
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
})

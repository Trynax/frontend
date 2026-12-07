import {
  GqlChainValues,
  GqlPoolSnapshotDataRangeValues,
  GqlPoolTypeValues,
} from '@repo/lib/shared/services/api/graphql-enums'
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { PoolChartTab } from './PoolChartTabsProvider'
import {
  getDefaultPoolChartOptions,
  poolChartPeriods,
  usePoolChartsLogic,
} from './PoolChartsProvider'

const SECONDS_PER_DAY = 86_400
const DEC_5_UTC = Date.UTC(2026, 11, 5) / 1000
const DEC_6_UTC = Date.UTC(2026, 11, 6) / 1000

const useQueryMock = vi.fn()
const usePoolChartTabsMock = vi.fn()

const mockTheme = {
  colors: {
    gray: { 400: '#A0AEC0', 800: '#1A202C' },
  },
  semanticTokens: {
    colors: {
      font: { primary: '#111111' },
      chart: {
        pool: {
          bar: {
            volume: {
              from: '#111111',
              to: '#222222',
              cow: { from: '#111111', to: '#222222', hover: '#333333' },
            },
          },
        },
      },
    },
  },
}

vi.mock('@chakra-ui/react', () => ({
  theme: {
    colors: {
      blue: { 500: '#3182CE', 600: '#2B6CB0' },
      gray: { 900: '#171923' },
      pink: { 500: '#D53F8C' },
      yellow: { 400: '#ECC94B' },
    },
  },
  useColorMode: () => ({ colorMode: 'light' }),
  useTheme: () => mockTheme,
}))

vi.mock('@apollo/client/react', () => ({
  useQuery: (...args: unknown[]) => useQueryMock(...args),
}))

vi.mock('next/navigation', () => ({
  useParams: () => ({ id: '0xc2476d038d1f222f6b9364aab362679b415eec4c' }),
}))

vi.mock('../../../PoolProvider', () => ({
  usePool: () => ({
    pool: {
      id: '0xc2476d038d1f222f6b9364aab362679b415eec4c',
      chain: GqlChainValues.Base,
      type: GqlPoolTypeValues.GyroE,
      createTime: Date.UTC(2026, 11, 5, 3, 24, 36) / 1000,
      dynamicData: { totalLiquidity: '798.94' },
    },
    tvl: '798.94',
  }),
}))

vi.mock('@repo/lib/shared/hooks/useCurrency', () => ({
  useCurrency: () => ({
    toCurrency: (val: string | number) => `$${Number(val).toFixed(2)}`,
  }),
}))

vi.mock('./PoolChartTabsProvider', async importOriginal => {
  const actual = await importOriginal<typeof import('./PoolChartTabsProvider')>()

  return {
    ...actual,
    usePoolChartTabs: () => usePoolChartTabsMock(),
  }
})

describe('usePoolChartsLogic', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()

    usePoolChartTabsMock.mockReturnValue({
      activeTab: { value: PoolChartTab.FEES, label: 'Fees' },
    })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  test('keeps the in-progress UTC day bar and matches chartValueSum after UTC midnight', () => {
    // 2026-12-06T03:45:00Z (Dec 5 evening in Americas timezones)
    vi.setSystemTime(new Date('2026-12-06T03:45:00Z'))

    useQueryMock.mockReturnValue({
      loading: false,
      data: {
        snapshots: [
          {
            timestamp: DEC_5_UTC,
            fees24h: '5.820976',
            volume24h: '0',
            surplus24h: '0',
            totalLiquidity: '768.89',
          },
          {
            timestamp: DEC_6_UTC,
            fees24h: '0.4235',
            volume24h: '0',
            surplus24h: '0',
            totalLiquidity: '798.94',
          },
        ],
      },
    })

    const { result } = renderHook(() => usePoolChartsLogic())
    const seriesData = result.current.options.series[0]?.data ?? []

    expect(seriesData).toHaveLength(30)
    expect(seriesData[0]).toEqual([DEC_6_UTC, '0.4235'])
    expect(seriesData[1]).toEqual([DEC_5_UTC, '5.820976'])
    expect(seriesData[seriesData.length - 1]).toEqual([DEC_6_UTC - 29 * SECONDS_PER_DAY, '0'])
    expect(result.current.chartValueSum).toBe('$6.24')
  })

  test('does not drop the newest API snapshot under minor client/server clock skew', () => {
    vi.setSystemTime(new Date('2026-12-05T23:59:50Z'))

    useQueryMock.mockReturnValue({
      loading: false,
      data: {
        snapshots: [
          {
            timestamp: DEC_5_UTC,
            fees24h: '5.82',
            volume24h: '0',
            surplus24h: '0',
            totalLiquidity: '768.89',
          },
          {
            timestamp: DEC_6_UTC,
            fees24h: '0.42',
            volume24h: '0',
            surplus24h: '0',
            totalLiquidity: '798.94',
          },
        ],
      },
    })

    const { result } = renderHook(() => usePoolChartsLogic())
    const seriesData = result.current.options.series[0]?.data ?? []

    expect(seriesData[0]).toEqual([DEC_6_UTC, '0.42'])
    expect(result.current.chartValueSum).toBe('$6.24')
  })

  test('includes the oldest snapshot day inclusively for ALL_TIME beyond 30 days', () => {
    vi.setSystemTime(new Date('2026-12-06T12:00:00Z'))

    const firstSnapshotUtc = DEC_6_UTC - 40 * SECONDS_PER_DAY

    usePoolChartTabsMock.mockReturnValue({
      activeTab: { value: PoolChartTab.VOLUME, label: 'Volume' },
    })

    useQueryMock.mockReturnValue({
      loading: false,
      data: {
        snapshots: [
          {
            timestamp: firstSnapshotUtc,
            fees24h: '0',
            volume24h: '10',
            surplus24h: '0',
            totalLiquidity: '500',
          },
          {
            timestamp: DEC_6_UTC,
            fees24h: '0',
            volume24h: '2.5',
            surplus24h: '0',
            totalLiquidity: '798.94',
          },
        ],
      },
    })

    const { result } = renderHook(() => usePoolChartsLogic())

    const allTimePeriod = poolChartPeriods.find(
      p => p.value === GqlPoolSnapshotDataRangeValues.AllTime
    )!

    act(() => {
      result.current.setActivePeriod(allTimePeriod)
    })

    const seriesData = result.current.options.series[0]?.data ?? []

    expect(seriesData).toHaveLength(41)
    expect(seriesData[0]).toEqual([DEC_6_UTC, '2.5'])
    expect(seriesData[seriesData.length - 1]).toEqual([firstSnapshotUtc, '10'])
    expect(result.current.chartValueSum).toBe('$12.50')
  })

  test('uses UTC timestamps when padding TVL start boundary and current day fallback', () => {
    vi.setSystemTime(new Date('2026-12-06T03:45:00Z'))

    usePoolChartTabsMock.mockReturnValue({
      activeTab: { value: PoolChartTab.TVL, label: 'TVL' },
    })

    useQueryMock.mockReturnValue({
      loading: false,
      data: {
        snapshots: [
          {
            timestamp: DEC_5_UTC,
            fees24h: '0',
            volume24h: '0',
            surplus24h: '0',
            totalLiquidity: '768.89',
          },
        ],
      },
    })

    const { result } = renderHook(() => usePoolChartsLogic())
    const seriesData = result.current.options.series[0]?.data ?? []

    expect(seriesData).toEqual([
      [DEC_6_UTC, '798.94'],
      [DEC_5_UTC, '768.89'],
      [DEC_6_UTC - 29 * SECONDS_PER_DAY, '0'],
    ])

    expect(result.current.chartValueSum).toBe('$798.94')
  })
})

describe('getDefaultPoolChartOptions', () => {
  test('formats axis labels and daily tooltips in UTC', () => {
    const options = getDefaultPoolChartOptions(val => `$${Number(val).toFixed(2)}`, mockTheme)

    expect(options.useUTC).toBe(true)
    expect(options.xAxis.axisLabel.formatter(DEC_6_UTC)).toBe('Dec 6')
    expect(options.xAxis.axisPointer.label.formatter({ value: DEC_6_UTC })).toBe('Dec 6')

    const tooltipHtml = options.tooltip.formatter([{ value: [DEC_6_UTC, '0.4235'] }])

    expect(tooltipHtml).toContain('Dec 6 UTC')
    expect(tooltipHtml).toContain('$0.42')
  })
})

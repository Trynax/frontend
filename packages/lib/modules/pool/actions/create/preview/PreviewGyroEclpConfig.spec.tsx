import { ChakraProvider, extendTheme } from '@chakra-ui/react'
import { PoolType } from '@frontier-fi/sdk'
import { EclpChart } from '@repo/lib/modules/eclp/components/EclpChart'
import { EclpMeasureToggle } from '@repo/lib/modules/eclp/components/EclpMeasureToggle'
import { EclpChartProvider, useEclpChart } from '@repo/lib/modules/eclp/hooks/EclpChartProvider'
import { bn, fNumCustom } from '@repo/lib/shared/utils/numbers'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { useForm } from 'react-hook-form'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { EclpConfigForm, PoolCreationForm } from '../types'
import { INITIAL_POOL_CREATION_FORM, NUM_FORMAT } from '../constants'
import { ONE_E18 } from '@repo/lib/modules/eclp/helpers/eclpRateScaling'
import { PreviewGyroEclpConfig } from './PreviewGyroEclpConfig'
import { usePreviewEclpLiquidityProfile } from './usePreviewEclpLiquidityProfile'

const mockSpotPrice = vi.hoisted(() => ({
  numerator: '0',
  denominator: '0',
  rateTokenA: '1',
  rateTokenB: '1',
  isRateLoading: false,
}))

const mockUnwrapRates = vi.hoisted(() => ({
  unwrapRates: [10n ** 18n, 10n ** 18n] as readonly [bigint, bigint] | null,
  displaySymbols: [] as string[],
  isLoading: false,
}))

const mockChartRender = vi.hoisted(() => vi.fn())

vi.mock('echarts-for-react', () => ({
  default: (props: Record<string, unknown>) => {
    mockChartRender(props)

    return <div data-testid="eclp-echarts" />
  },
}))

vi.mock('../steps/details/usePoolSpotPriceWithoutRate', () => ({
  usePoolSpotPriceWithoutRate: () => ({
    spotPriceWithoutRate: bn(mockSpotPrice.numerator).div(mockSpotPrice.denominator),
    rateTokenA: mockSpotPrice.rateTokenA,
    rateTokenB: mockSpotPrice.rateTokenB,
    isRateLoading: mockSpotPrice.isRateLoading,
  }),
}))

vi.mock('./useCreatePoolUnwrapRates', () => ({
  useCreatePoolUnwrapRates: () => mockUnwrapRates,
}))

let currentEclpValues: EclpConfigForm = {
  alpha: '.',
  beta: '.',
  peakPrice: '.',
  lambda: '100',
}

vi.mock('../PoolCreationFormProvider', () => ({
  usePoolCreationForm: () => {
    const eclpConfigForm = useForm<EclpConfigForm>({ values: currentEclpValues })

    const poolCreationForm = useForm<PoolCreationForm>({
      defaultValues: {
        ...INITIAL_POOL_CREATION_FORM,
        poolType: PoolType.GyroE,
      },
    })

    return {
      eclpConfigForm,
      poolCreationForm,
      invertGyroEclpPriceParams: vi.fn(),
      isBeforeStep: () => false,
    }
  },
}))

const testTheme = extendTheme({
  semanticTokens: {
    colors: {
      font: {
        primary: { default: '#000', _dark: '#fff' },
        secondary: { default: '#666', _dark: '#aaa' },
        highlight: { default: '#0f0', _dark: '#0f0' },
      },
      background: {
        highlight: { default: 'rgb(0, 180, 90)', _dark: 'rgb(0, 180, 90)' },
      },
    },
  },
})

function PreviewHarness() {
  const eclpLiquidityProfile = usePreviewEclpLiquidityProfile()

  return (
    <ChakraProvider theme={testTheme}>
      <EclpChartProvider eclpLiquidityProfile={eclpLiquidityProfile} showPeakPrice>
        <PreviewGyroEclpConfig />
      </EclpChartProvider>
    </ChakraProvider>
  )
}

// The preview disables pair reversal (allowReverse=false), so Normalized is the axis flip here.
function FlipAxisButton() {
  const { isNormalized, setIsNormalized } = useEclpChart()
  return <button onClick={() => setIsNormalized(!isNormalized)}>flip axis</button>
}

// The measure toggle is not part of the create-pool preview (no liquidity to swap against yet),
// so the chart's measure overlay is exercised directly against the same preview profile.
function MeasureHarness() {
  const eclpLiquidityProfile = usePreviewEclpLiquidityProfile()

  return (
    <ChakraProvider theme={testTheme}>
      <EclpChartProvider eclpLiquidityProfile={eclpLiquidityProfile} showPeakPrice>
        <EclpChart />
        <EclpMeasureToggle />
        <FlipAxisButton />
      </EclpChartProvider>
    </ChakraProvider>
  )
}

function bindFakeChart() {
  const chartHandlers: Record<string, (event: unknown) => void> = {}
  const zrHandlers: Record<string, (event: unknown) => void> = {}

  const fakeChart = {
    isDisposed: () => false,
    getWidth: () => 600,
    getHeight: () => 300,
    convertToPixel: (_finder: unknown, [x, y]: [number, number]) => [x * 100, 300 - y],
    on: vi.fn((event: string, handler: (event: unknown) => void) => {
      chartHandlers[event] = handler
    }),
    off: vi.fn(),
    getZr: () => ({
      on: vi.fn((event: string, handler: (event: unknown) => void) => {
        zrHandlers[event] = handler
      }),
      off: vi.fn(),
    }),
  }

  const { onChartReady } = mockChartRender.mock.lastCall![0] as {
    onChartReady: (chart: unknown) => void
  }

  act(() => onChartReady(fakeChart))

  return { fakeChart, chartHandlers, zrHandlers }
}

describe('PreviewGyroEclpConfig', () => {
  beforeEach(() => {
    mockSpotPrice.numerator = '0'
    mockSpotPrice.denominator = '0'
    mockSpotPrice.rateTokenA = '1'
    mockSpotPrice.rateTokenB = '1'
    mockSpotPrice.isRateLoading = false
    mockUnwrapRates.unwrapRates = [ONE_E18, ONE_E18]
    mockUnwrapRates.displaySymbols = []
    mockUnwrapRates.isLoading = false
  })

  test('renders fallback dashes without throwing on unparseable persisted or NaN values', () => {
    mockSpotPrice.numerator = '0'
    mockSpotPrice.denominator = '0'

    currentEclpValues = {
      alpha: '.',
      beta: '.',
      peakPrice: '.',
      lambda: '100',
    }

    render(<PreviewHarness />)

    expect(screen.getByText('Lower bound')).toBeInTheDocument()
    expect(screen.getByText('Upper bound')).toBeInTheDocument()
    expect(screen.getAllByText('-')).toHaveLength(4)
    expect(screen.queryByTestId('eclp-echarts')).not.toBeInTheDocument()
  })

  test('skips chart rendering without throwing when beta is transient or below alpha', () => {
    mockSpotPrice.numerator = '1'
    mockSpotPrice.denominator = '1'

    currentEclpValues = {
      alpha: '0.99',
      beta: '0.',
      peakPrice: '0.995',
      lambda: '100',
    }

    const { rerender } = render(<PreviewHarness />)
    expect(screen.queryByTestId('eclp-echarts')).not.toBeInTheDocument()

    currentEclpValues = {
      alpha: '0.99',
      beta: '0.9',
      peakPrice: '0.95',
      lambda: '100',
    }

    rerender(<PreviewHarness />)
    expect(screen.queryByTestId('eclp-echarts')).not.toBeInTheDocument()
  })

  test('passes notMerge to ReactECharts and uses chart markerColors for summary card dots', () => {
    mockChartRender.mockClear()
    mockSpotPrice.numerator = '1'
    mockSpotPrice.denominator = '1'

    currentEclpValues = {
      alpha: '0.99',
      beta: '1.0001',
      peakPrice: '0.9995',
      lambda: '100',
    }

    render(<PreviewHarness />)

    expect(screen.getByTestId('eclp-echarts')).toBeInTheDocument()
    expect(mockChartRender).toHaveBeenLastCalledWith(expect.objectContaining({ notMerge: true }))

    expect(screen.getByText('Lower bound').previousElementSibling).toHaveStyle({
      backgroundColor: 'rgb(70, 95, 170)',
    })

    expect(screen.getByText('Peak price').previousElementSibling).toHaveStyle({
      backgroundColor: 'rgb(14, 165, 160)',
    })

    expect(screen.getByText('Current price').previousElementSibling).toHaveStyle({
      backgroundColor: 'rgb(0, 180, 90)',
    })

    expect(screen.getByText('Upper bound').previousElementSibling).toHaveStyle({
      backgroundColor: 'rgb(35, 155, 85)',
    })

    expect(screen.queryByText('Normalized')).not.toBeInTheDocument()
  })

  test('does not offer the price measure toggle in the create-pool preview', () => {
    mockSpotPrice.numerator = '1'
    mockSpotPrice.denominator = '1'

    currentEclpValues = {
      alpha: '0.99',
      beta: '1.0001',
      peakPrice: '0.9995',
      lambda: '100',
    }

    render(<PreviewHarness />)

    expect(screen.getByTestId('eclp-echarts')).toBeInTheDocument()
    expect(screen.queryByRole('checkbox', { name: 'Show price impact' })).not.toBeInTheDocument()
  })

  test('shows Show price impact toggle when in range and hides floating ECharts tooltip content while active', () => {
    mockChartRender.mockClear()
    mockSpotPrice.numerator = '1'
    mockSpotPrice.denominator = '1'

    currentEclpValues = {
      alpha: '0.99',
      beta: '1.0001',
      peakPrice: '0.9995',
      lambda: '100',
    }

    render(<MeasureHarness />)

    const checkbox = screen.getByRole('checkbox', { name: 'Show price impact' })
    expect(checkbox).not.toBeChecked()
    expect(screen.queryByTestId('eclp-price-measure')).not.toBeInTheDocument()

    expect(mockChartRender).toHaveBeenLastCalledWith(
      expect.objectContaining({
        option: expect.objectContaining({
          tooltip: expect.objectContaining({ show: true, showContent: true }),
        }),
      })
    )

    fireEvent.click(checkbox)

    expect(checkbox).toBeChecked()

    // Hover events bind to the final echarts instance handed to onChartReady, and floating
    // tooltip content is suppressed so it doesn't collide with the measure card.
    expect(mockChartRender).toHaveBeenLastCalledWith(
      expect.objectContaining({
        onChartReady: expect.any(Function),
        option: expect.objectContaining({
          tooltip: expect.objectContaining({ show: true, showContent: false }),
        }),
      })
    )
  })

  test('Show price impact measures from current price vertical and tracks cursor Y', () => {
    mockChartRender.mockClear()
    mockSpotPrice.numerator = '1'
    mockSpotPrice.denominator = '1'

    currentEclpValues = {
      alpha: '0.99',
      beta: '1.0001',
      peakPrice: '0.9995',
      lambda: '100',
    }

    render(<MeasureHarness />)
    fireEvent.click(screen.getByRole('checkbox', { name: 'Show price impact' }))

    const { fakeChart, chartHandlers, zrHandlers } = bindFakeChart()

    expect(fakeChart.on).toHaveBeenCalledWith('updateAxisPointer', expect.any(Function))
    expect(fakeChart.on).toHaveBeenCalledWith('finished', expect.any(Function))
    expect(screen.queryByTestId('eclp-price-measure')).not.toBeInTheDocument()

    act(() => {
      zrHandlers.mousemove?.({ offsetY: 220 })
      chartHandlers.updateAxisPointer?.({ axesInfo: [{ axisDim: 'x', value: 0.9995 }] })
    })

    const overlay = screen.getByTestId('eclp-price-measure')
    expect(overlay).toHaveTextContent('0.9995')
    expect(overlay).toHaveTextContent('-0.05%')
    expect(overlay.querySelector('line')).toHaveAttribute('y1', '220')

    act(() => {
      zrHandlers.mousemove?.({ offsetY: 250 })
    })

    expect(screen.getByTestId('eclp-price-measure').querySelector('line')).toHaveAttribute(
      'y1',
      '250'
    )
  })

  test('drops the remembered hover target when the price axis is rescaled (touch has no globalout)', () => {
    mockChartRender.mockClear()
    mockSpotPrice.numerator = '1.002508'
    mockSpotPrice.denominator = '1'
    mockSpotPrice.rateTokenA = '1.255081969318627477'
    mockSpotPrice.rateTokenB = '1.176331165938233836'
    mockUnwrapRates.unwrapRates = [1_004027778713733055n, ONE_E18]
    mockUnwrapRates.displaySymbols = ['wstETH', 'rETH']

    currentEclpValues = {
      alpha: '0.9945',
      peakPrice: '1.001',
      beta: '1.016',
      lambda: '1000',
    }

    render(<MeasureHarness />)
    fireEvent.click(screen.getByRole('checkbox', { name: 'Show price impact' }))

    const { chartHandlers } = bindFakeChart()

    // Market axis spans ~1.0568-1.0797 for this pool; hover just below current price.
    act(() => {
      chartHandlers.updateAxisPointer?.({ axesInfo: [{ axisDim: 'x', value: 1.06 }] })
    })

    expect(screen.getByTestId('eclp-price-measure')).toBeInTheDocument()

    fireEvent.click(screen.getByText('flip axis'))
    expect(screen.queryByTestId('eclp-price-measure')).not.toBeInTheDocument()

    // A redraw on the new axis must not resurrect the stale target.
    act(() => {
      chartHandlers.finished?.(undefined)
    })

    expect(screen.queryByTestId('eclp-price-measure')).not.toBeInTheDocument()
  })

  test('hides Show price impact toggle when there is no chart or when current price is out of range', () => {
    currentEclpValues = {
      alpha: '.',
      beta: '.',
      peakPrice: '.',
      lambda: '100',
    }

    const { rerender } = render(<MeasureHarness />)
    expect(screen.queryByRole('checkbox', { name: 'Show price impact' })).not.toBeInTheDocument()

    // Spot (1.5) outside [0.99, 1.01] -> out of range -> toggle hidden
    mockSpotPrice.numerator = '1.5'
    mockSpotPrice.denominator = '1'

    currentEclpValues = {
      alpha: '0.99',
      beta: '1.01',
      peakPrice: '1',
      lambda: '100',
    }

    rerender(<MeasureHarness />)
    expect(screen.getByTestId('eclp-echarts')).toBeInTheDocument()
    expect(screen.queryByRole('checkbox', { name: 'Show price impact' })).not.toBeInTheDocument()
  })

  test('shows market-scaled summary cards by default and switches between Market and Normalized', () => {
    const r0 = '1.255081969318627477'
    const u0 = 1_004027778713733055n
    const r1 = '1.176331165938233836'
    const marketMult = bn(r0).div('1.004027778713733055').div(r1)

    mockSpotPrice.numerator = '1.002508'
    mockSpotPrice.denominator = '1'
    mockSpotPrice.rateTokenA = r0
    mockSpotPrice.rateTokenB = r1
    mockUnwrapRates.unwrapRates = [u0, ONE_E18]
    mockUnwrapRates.displaySymbols = ['wstETH', 'rETH']

    currentEclpValues = {
      alpha: '0.9945',
      peakPrice: '1.001',
      beta: '1.016',
      lambda: '1000',
    }

    render(<PreviewHarness />)

    expect(screen.getByText('wstETH / rETH')).toBeInTheDocument()

    expect(
      screen.getByText(fNumCustom(bn('0.9945').times(marketMult), NUM_FORMAT))
    ).toBeInTheDocument()

    expect(
      screen.getByText(fNumCustom(bn('1.001').times(marketMult), NUM_FORMAT))
    ).toBeInTheDocument()

    expect(
      screen.getByText(fNumCustom(bn('1.002508').times(marketMult), NUM_FORMAT))
    ).toBeInTheDocument()

    expect(
      screen.getByText(fNumCustom(bn('1.016').times(marketMult), NUM_FORMAT))
    ).toBeInTheDocument()

    const normalizedBtn = screen.getByText('Normalized')
    const marketBtn = screen.getByText('Market')

    fireEvent.click(normalizedBtn)

    expect(screen.getByText(fNumCustom('0.9945', NUM_FORMAT))).toBeInTheDocument()
    expect(screen.getByText(fNumCustom('1.001', NUM_FORMAT))).toBeInTheDocument()
    expect(screen.getByText(fNumCustom('1.002508', NUM_FORMAT))).toBeInTheDocument()
    expect(screen.getByText(fNumCustom('1.016', NUM_FORMAT))).toBeInTheDocument()

    // Clicking Normalized again stays idempotently in normalized mode
    fireEvent.click(normalizedBtn)
    expect(screen.getByText(fNumCustom('0.9945', NUM_FORMAT))).toBeInTheDocument()

    fireEvent.click(marketBtn)

    expect(
      screen.getByText(fNumCustom(bn('0.9945').times(marketMult), NUM_FORMAT))
    ).toBeInTheDocument()
  })

  test('hides Market / Normalized toggle when ERC-4626 unwrap rates equal pool rates', () => {
    mockSpotPrice.numerator = '1.1'
    mockSpotPrice.denominator = '1'
    mockSpotPrice.rateTokenA = '1.037757538009107818'
    mockSpotPrice.rateTokenB = '1.155701029828073487'
    mockUnwrapRates.unwrapRates = [1_037757538009107818n, 1_155701029828073487n]
    mockUnwrapRates.displaySymbols = ['EURC', 'USDC']

    currentEclpValues = {
      alpha: '1.03',
      peakPrice: '1.1',
      beta: '1.18',
      lambda: '10',
    }

    render(<PreviewHarness />)

    expect(screen.getByText('EURC / USDC')).toBeInTheDocument()
    expect(screen.queryByText('Normalized')).not.toBeInTheDocument()
    expect(screen.queryByText('Market')).not.toBeInTheDocument()
  })

  test('hides chart and shows fallback dashes while unwrapRates or rate providers are loading', () => {
    mockSpotPrice.numerator = '1.0025'
    mockSpotPrice.denominator = '1'
    mockSpotPrice.rateTokenA = '1.25'
    mockSpotPrice.rateTokenB = '1'
    mockUnwrapRates.unwrapRates = null
    mockUnwrapRates.isLoading = true

    currentEclpValues = {
      alpha: '0.99',
      peakPrice: '1',
      beta: '1.01',
      lambda: '100',
    }

    const { rerender } = render(<PreviewHarness />)
    expect(screen.queryByTestId('eclp-echarts')).not.toBeInTheDocument()
    expect(screen.getAllByText('-')).toHaveLength(4)

    mockUnwrapRates.unwrapRates = [ONE_E18, ONE_E18]
    mockUnwrapRates.isLoading = false
    mockSpotPrice.isRateLoading = true

    rerender(<PreviewHarness />)
    expect(screen.queryByTestId('eclp-echarts')).not.toBeInTheDocument()
    expect(screen.getAllByText('-')).toHaveLength(4)
  })
})

import { describe, expect, test, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { bn } from '@repo/lib/shared/utils/numbers'
import { EclpSeedSpotPriceCheck } from './EclpSeedSpotPriceCheck'

describe('EclpSeedSpotPriceCheck', () => {
  const baseProps = {
    isGyroE: true,
    isRateError: false,
    hasBothAmounts: true,
    token0Symbol: 'WETH',
    token1Symbol: 'USDC',
    hasAcceptedSpotPriceRisk: false,
    onAcceptedSpotPriceRiskChange: vi.fn(),
  }

  test('shows seeded and market spot prices without warning when deviation is <= 1%', () => {
    render(
      <EclpSeedSpotPriceCheck
        {...baseProps}
        result={{
          seededSpotPrice: bn('3005'),
          marketSpotPrice: bn('3000'),
          deviationPercent: 0.17,
          severity: 'ok',
        }}
      />
    )

    expect(screen.getByText('Seeded spot price')).toBeInTheDocument()
    expect(screen.getByText('Live market price')).toBeInTheDocument()
    expect(screen.getByText('0.17%')).toBeInTheDocument()
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()

    expect(
      screen.queryByText('Seeded spot price differs from market price')
    ).not.toBeInTheDocument()
  })

  test('shows warning alert without checkbox when deviation is > 1% and <= 5%', () => {
    render(
      <EclpSeedSpotPriceCheck
        {...baseProps}
        result={{
          seededSpotPrice: bn('3090'),
          marketSpotPrice: bn('3000'),
          deviationPercent: 3.0,
          severity: 'warning',
        }}
      />
    )

    expect(screen.getByText('Seeded spot price differs from market price')).toBeInTheDocument()
    expect(screen.getByText('3.00%')).toBeInTheDocument()
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
  })

  test('shows warning alert and confirmation checkbox when deviation exceeds 5%', () => {
    const onChange = vi.fn()

    render(
      <EclpSeedSpotPriceCheck
        {...baseProps}
        onAcceptedSpotPriceRiskChange={onChange}
        result={{
          seededSpotPrice: bn('3300'),
          marketSpotPrice: bn('3000'),
          deviationPercent: 10.0,
          severity: 'ack_required',
        }}
      />
    )

    expect(screen.getByText('Seeded spot price is far from market price')).toBeInTheDocument()
    const checkbox = screen.getByRole('checkbox')
    expect(checkbox).not.toBeChecked()

    fireEvent.click(checkbox)
    expect(onChange).toHaveBeenCalledWith(true)
  })

  test('shows Unavailable for live market price without blocking when market price is missing', () => {
    render(
      <EclpSeedSpotPriceCheck
        {...baseProps}
        result={{
          seededSpotPrice: bn('3000'),
          marketSpotPrice: null,
          deviationPercent: null,
          severity: 'no_market_price',
        }}
      />
    )

    expect(screen.getByText('Unavailable')).toBeInTheDocument()
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
  })

  test('shows error alert when calculation fails and rate warning when rate provider fails', () => {
    const { rerender } = render(
      <EclpSeedSpotPriceCheck
        {...baseProps}
        result={{ error: 'Seed amounts exceed the maximum supported on-chain pool balance.' }}
      />
    )

    expect(screen.getByText('Invalid E-CLP seed amounts')).toBeInTheDocument()

    expect(
      screen.getByText('Seed amounts exceed the maximum supported on-chain pool balance.')
    ).toBeInTheDocument()

    rerender(<EclpSeedSpotPriceCheck {...baseProps} isRateError result={null} />)

    expect(screen.getByText('Unable to verify seeded spot price')).toBeInTheDocument()
  })
})

import { describe, expect, test, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useForm } from 'react-hook-form'
import { PoolType } from '@frontier-fi/sdk'
import { bn } from '@repo/lib/shared/utils/numbers'
import { INITIAL_POOL_CREATION_FORM } from '../../constants'
import { PoolCreationForm } from '../../types'
import { SeededEclpSpotPriceResult } from './useEclpSeededSpotPrice'
import { PoolFundStep } from './PoolFundStep'

const mockSpotPriceHook = vi.hoisted(() => ({
  isGyroE: true,
  result: null as SeededEclpSpotPriceResult | null,
  isRateLoading: false,
  isRateError: false,
  hasBothAmounts: true,
  token0Symbol: 'WETH',
  token1Symbol: 'USDC',
  acknowledgementKey: 'key-1',
}))

vi.mock('./useEclpSeededSpotPrice', () => ({
  useEclpSeededSpotPrice: () => mockSpotPriceHook,
}))

vi.mock('../../helpers', async importOriginal => {
  const actual = await importOriginal<typeof import('../../helpers')>()
  return {
    ...actual,
    isEclpCreationDisabled: () => false,
  }
})

vi.mock('../../PoolCreationFormProvider', () => ({
  usePoolCreationForm: () => {
    const poolCreationForm = useForm<PoolCreationForm>({
      mode: 'all',
      defaultValues: {
        ...INITIAL_POOL_CREATION_FORM,
        poolType: PoolType.GyroE,
        poolTokens: [],
      },
    })

    return { poolAddress: undefined, poolCreationForm }
  },
}))

vi.mock('@repo/lib/modules/tokens/TokenInputsValidationProvider', () => ({
  useTokenInputsValidation: () => ({ hasValidationErrors: false }),
}))

vi.mock('./SeedPoolAlert', () => ({ SeedPoolAlert: () => null }))
vi.mock('./SeedAmountInput', () => ({ SeedAmountInput: () => null }))
vi.mock('./SeedAmountProportions', () => ({ SeedAmountProportions: () => null }))
vi.mock('./PoolCreationRiskCheckboxes', () => ({ PoolCreationRiskCheckboxes: () => null }))

vi.mock('../../PoolCreationFormAction', () => ({
  PoolCreationFormAction: ({ disabled }: { disabled?: boolean }) => (
    <button disabled={disabled} type="button">
      Create Pool
    </button>
  ),
}))

describe('PoolFundStep E-CLP spot price gating', () => {
  beforeEach(() => {
    mockSpotPriceHook.isGyroE = true
    mockSpotPriceHook.isRateLoading = false
    mockSpotPriceHook.isRateError = false
    mockSpotPriceHook.hasBothAmounts = true
    mockSpotPriceHook.acknowledgementKey = 'key-1'
    mockSpotPriceHook.result = null
  })

  test('does not block submission when deviation is in warning range (1% - 5%)', async () => {
    mockSpotPriceHook.result = {
      seededSpotPrice: bn('3090'),
      marketSpotPrice: bn('3000'),
      deviationPercent: 3.0,
      severity: 'warning',
    }

    render(<PoolFundStep />)

    await waitFor(() => expect(screen.getByRole('button', { name: 'Create Pool' })).toBeEnabled())
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
  })

  test('blocks submission above 5% deviation until confirmed, and resets if inputs change', async () => {
    mockSpotPriceHook.result = {
      seededSpotPrice: bn('3300'),
      marketSpotPrice: bn('3000'),
      deviationPercent: 10.0,
      severity: 'ack_required',
    }

    const { rerender } = render(<PoolFundStep />)

    const submitButton = screen.getByRole('button', { name: 'Create Pool' })
    expect(submitButton).toBeDisabled()

    fireEvent.click(screen.getByRole('checkbox'))
    await waitFor(() => expect(submitButton).toBeEnabled())

    // Editing seed amounts or E-CLP params changes the acknowledgementKey and requires re-confirmation
    mockSpotPriceHook.acknowledgementKey = 'key-2'
    rerender(<PoolFundStep />)

    expect(screen.getByRole('button', { name: 'Create Pool' })).toBeDisabled()
    expect(screen.getByRole('checkbox')).not.toBeChecked()
  })

  test('blocks submission when seeded spot price calculation returns an on-chain limit error', async () => {
    mockSpotPriceHook.result = {
      error: 'Seed amounts exceed the maximum supported on-chain pool balance.',
    }

    render(<PoolFundStep />)

    await waitFor(() => expect(screen.getByText('Invalid E-CLP seed amounts')).toBeInTheDocument())
    expect(screen.getByRole('button', { name: 'Create Pool' })).toBeDisabled()
  })
})

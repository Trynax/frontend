import { describe, expect, test, vi, beforeEach } from 'vitest'
import { renderHook } from '@testing-library/react'
import { useForm } from 'react-hook-form'
import { zeroAddress } from 'viem'
import { PoolType } from '@frontier-fi/sdk'
import { GqlChainValues } from '@repo/lib/shared/services/api/graphql-enums'
import { INITIAL_POOL_CREATION_FORM } from '../../constants'
import { EclpConfigForm, PoolCreationForm, PoolCreationToken } from '../../types'
import {
  isNarrowEclpRelativeSpread,
  NARROW_ECLP_SPREAD_WARNING,
  useValidateEclpParams,
} from './useValidateEclpParams'

const lowerAddress = '0x0bfc9d54Fc184518A81162F8fB99c2eACa081202' as const
const higherAddress = '0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599' as const

let mockEclpValues: EclpConfigForm = {
  alpha: '0.01923077',
  beta: '0.04347826',
  peakPrice: '0.02857143',
  lambda: '260',
}

let mockPoolTokens: PoolCreationToken[] = []

vi.mock('../../PoolCreationFormProvider', () => ({
  usePoolCreationForm: () => {
    const eclpConfigForm = useForm<EclpConfigForm>({ values: mockEclpValues })

    const poolCreationForm = useForm<PoolCreationForm>({
      values: {
        ...INITIAL_POOL_CREATION_FORM,
        network: GqlChainValues.Mainnet,
        poolType: PoolType.GyroE,
        poolTokens: mockPoolTokens,
      },
    })

    return { eclpConfigForm, poolCreationForm }
  },
}))

function makeToken(address: `0x${string}`): PoolCreationToken {
  return {
    address,
    rateProvider: zeroAddress,
    paysYieldFees: false,
    weight: '',
    amount: '',
  }
}

describe('isNarrowEclpRelativeSpread', () => {
  test('flags relative spreads strictly below 0.00001 (0.001%)', () => {
    const one = 10n ** 18n
    // (1.000001 - 0.999999) / 1 = 0.000002 < 0.00001
    expect(isNarrowEclpRelativeSpread(999999000000000000n, 1000001000000000000n)).toBe(true)
    // Exact boundary: (1.000005 - 0.999995) / 1 = 0.00001
    expect(isNarrowEclpRelativeSpread(999995000000000000n, 1000005000000000000n)).toBe(false)
    // Normal spread
    expect(isNarrowEclpRelativeSpread(one, (one * 101n) / 100n)).toBe(false)
  })
})

describe('useValidateEclpParams', () => {
  beforeEach(() => {
    mockPoolTokens = [makeToken(lowerAddress), makeToken(higherAddress)]

    mockEclpValues = {
      alpha: '0.01923077',
      beta: '0.04347826',
      peakPrice: '0.02857143',
      lambda: '260',
    }
  })

  test('validates valid E-CLP params in both sorted and inverted token orders', () => {
    const sorted = renderHook(() => useValidateEclpParams()).result.current
    expect(sorted.isEclpParamsValid).toBe(true)
    expect(sorted.errorMessage).toBeNull()
    expect(sorted.warningMessage).toBeNull()

    // Inverted token order with inverted params
    mockPoolTokens = [makeToken(higherAddress), makeToken(lowerAddress)]

    mockEclpValues = {
      alpha: '23',
      beta: '52',
      peakPrice: '35',
      lambda: '260',
    }

    const inverted = renderHook(() => useValidateEclpParams()).result.current
    expect(inverted.isEclpParamsValid).toBe(true)
    expect(inverted.errorMessage).toBeNull()
    expect(inverted.warningMessage).toBeNull()
  })

  test('rejects zero lower bound without throwing division-by-zero when token order is inverted', () => {
    mockPoolTokens = [makeToken(higherAddress), makeToken(lowerAddress)]

    mockEclpValues = {
      alpha: '0',
      beta: '52',
      peakPrice: '35',
      lambda: '260',
    }

    const { result } = renderHook(() => useValidateEclpParams())
    expect(result.current.isEclpParamsValid).toBe(false)
    expect(result.current.errorMessage).toBe('E-CLP parameters must be greater than 0')
  })

  test('rejects lambda below on-chain minimum (1) and above on-chain maximum (100,000,000)', () => {
    mockEclpValues = {
      ...mockEclpValues,
      lambda: '0.5',
    }

    const tooLow = renderHook(() => useValidateEclpParams()).result.current
    expect(tooLow.isEclpParamsValid).toBe(false)
    expect(tooLow.errorMessage).toBe('Stretching factor (λ) must be between 1 and 100,000,000.')

    mockEclpValues = {
      ...mockEclpValues,
      lambda: '100000001',
    }

    const tooHigh = renderHook(() => useValidateEclpParams()).result.current
    expect(tooHigh.isEclpParamsValid).toBe(false)
    expect(tooHigh.errorMessage).toBe('Stretching factor (λ) must be between 1 and 100,000,000.')
  })

  test('rejects bounds that fail the invariant denominator check with directional lambda copy', () => {
    mockEclpValues = {
      alpha: '0.999999',
      beta: '1.000001',
      peakPrice: '1',
      lambda: '1',
    }

    const { result } = renderHook(() => useValidateEclpParams())
    expect(result.current.isEclpParamsValid).toBe(false)
    expect(result.current.errorMessage).toContain('Increase λ')
    expect(result.current.errorMessage).toContain('on-chain numerical precision')
    expect(result.current.warningMessage).toBeNull()

    // WBTC/USDC (~100,000) fails at default ±10% with λ = 100 and passes at λ = 1,000
    mockEclpValues = {
      alpha: '90000',
      beta: '110000',
      peakPrice: '100000',
      lambda: '100',
    }

    const highPriceFail = renderHook(() => useValidateEclpParams()).result.current
    expect(highPriceFail.isEclpParamsValid).toBe(false)
    expect(highPriceFail.errorMessage).toContain('Increase λ')

    mockEclpValues = {
      ...mockEclpValues,
      lambda: '1000',
    }

    const highPricePass = renderHook(() => useValidateEclpParams()).result.current
    expect(highPricePass.isEclpParamsValid).toBe(true)
    expect(highPricePass.errorMessage).toBeNull()
  })

  test('rejects bounds that collapse on inversion when token order is reversed', () => {
    mockPoolTokens = [makeToken(higherAddress), makeToken(lowerAddress)]

    mockEclpValues = {
      alpha: '1',
      beta: '1000000000000000001',
      peakPrice: '1000',
      lambda: '10',
    }

    const { result } = renderHook(() => useValidateEclpParams())
    expect(result.current.isEclpParamsValid).toBe(false)
    expect(result.current.errorMessage).toContain('collapse after token sorting')
  })

  test('emits a non-blocking soft warning when relative spread is below 0.001% but math passes', () => {
    mockEclpValues = {
      alpha: '0.999999',
      beta: '1.000001',
      peakPrice: '1',
      lambda: '1000000',
    }

    const sorted = renderHook(() => useValidateEclpParams()).result.current
    expect(sorted.isEclpParamsValid).toBe(true)
    expect(sorted.errorMessage).toBeNull()
    expect(sorted.warningMessage).toBe(NARROW_ECLP_SPREAD_WARNING)

    // Same narrow spread in reversed token order
    mockPoolTokens = [makeToken(higherAddress), makeToken(lowerAddress)]
    const reversed = renderHook(() => useValidateEclpParams()).result.current
    expect(reversed.isEclpParamsValid).toBe(true)
    expect(reversed.warningMessage).toBe(NARROW_ECLP_SPREAD_WARNING)
  })

  test('catches scientific-notation inputs cleanly instead of crashing parseAmount', () => {
    mockEclpValues = {
      alpha: '1e-7',
      beta: '0.04347826',
      peakPrice: '0.02857143',
      lambda: '260',
    }

    const { result } = renderHook(() => useValidateEclpParams())
    expect(result.current.isEclpParamsValid).toBe(false)
    expect(result.current.errorMessage).toContain('without scientific notation')
  })
})

import { describe, expect, test, vi, beforeEach } from 'vitest'
import { renderHook } from '@testing-library/react'
import { useForm } from 'react-hook-form'
import { zeroAddress } from 'viem'
import { PoolType } from '@frontier-fi/sdk'
import { INITIAL_POOL_CREATION_FORM } from '../../constants'
import { EclpConfigForm, PoolCreationForm, PoolCreationToken } from '../../types'
import { useValidateEclpParams } from './useValidateEclpParams'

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
    expect(renderHook(() => useValidateEclpParams()).result.current.isEclpParamsValid).toBe(true)

    // Inverted token order with inverted params
    mockPoolTokens = [makeToken(higherAddress), makeToken(lowerAddress)]

    mockEclpValues = {
      alpha: '23',
      beta: '52',
      peakPrice: '35',
      lambda: '260',
    }

    expect(renderHook(() => useValidateEclpParams()).result.current.isEclpParamsValid).toBe(true)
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

  test('catches scientific-notation inputs cleanly instead of crashing parseAmount', () => {
    mockEclpValues = {
      alpha: '1e-7',
      beta: '0.04347826',
      peakPrice: '0.02857143',
      lambda: '260',
    }

    const { result } = renderHook(() => useValidateEclpParams())
    expect(result.current.isEclpParamsValid).toBe(false)
    expect(result.current.errorMessage).toBeTruthy()
  })
})

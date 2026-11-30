import { describe, expect, test, vi, beforeEach } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { useForm } from 'react-hook-form'
import { zeroAddress } from 'viem'
import { PoolType } from '@frontier-fi/sdk'
import { GqlChainValues } from '@repo/lib/shared/services/api/graphql-enums'
import { bn, fNumCustom } from '@repo/lib/shared/utils/numbers'
import { INITIAL_ECLP_CONFIG, INITIAL_POOL_CREATION_FORM, NUM_FORMAT } from '../../constants'
import { EclpConfigForm, PoolCreationForm, PoolCreationToken } from '../../types'
import { validateEclpParams } from './useValidateEclpParams'
import {
  getSuggestedGyroEclpLambda,
  useSuggestedGyroEclpConfig,
} from './useSuggestedGyroEclpConfig'

const wbtcAddress = '0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599' as const
const usdcAddress = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48' as const

const mockState = vi.hoisted(() => ({
  spotPrice: '100000',
  isRateLoading: false,
  isRateError: false,
  poolTokens: [] as PoolCreationToken[],
}))

vi.mock('./usePoolSpotPriceWithoutRate', () => ({
  usePoolSpotPriceWithoutRate: () => ({
    spotPriceWithoutRate: bn(mockState.spotPrice),
    isRateLoading: mockState.isRateLoading,
    isRateError: mockState.isRateError,
  }),
}))

vi.mock('../../PoolCreationFormProvider', () => ({
  usePoolCreationForm: () => {
    const eclpConfigForm = useForm<EclpConfigForm>({
      defaultValues: INITIAL_ECLP_CONFIG,
    })

    const poolCreationForm = useForm<PoolCreationForm>({
      values: {
        ...INITIAL_POOL_CREATION_FORM,
        network: GqlChainValues.Mainnet,
        poolType: PoolType.GyroE,
        poolTokens: mockState.poolTokens,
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

describe('getSuggestedGyroEclpLambda', () => {
  test.each([
    { label: 'stable pair (~1)', spot: 1, expectedLambda: '100', reversed: false },
    { label: 'ETH/USDC (~3,000)', spot: 3000, expectedLambda: '100', reversed: false },
    { label: 'WBTC/USDC (~100,000)', spot: 100000, expectedLambda: '1000', reversed: false },
    { label: 'USDC/WBTC (~0.00001)', spot: 0.00001, expectedLambda: '1000', reversed: true },
    { label: 'tiny price (~1e-7)', spot: 1e-7, expectedLambda: '100000', reversed: true },
  ])(
    'selects λ=$expectedLambda for $label so defaults pass validation',
    ({ spot, expectedLambda, reversed }) => {
      const alpha = fNumCustom(bn(spot).times(0.9), NUM_FORMAT)
      const beta = fNumCustom(bn(spot).times(1.1), NUM_FORMAT)
      const peakPrice = fNumCustom(bn(spot), NUM_FORMAT)
      const token0Address = reversed ? usdcAddress : wbtcAddress
      const token1Address = reversed ? wbtcAddress : usdcAddress

      const lambda = getSuggestedGyroEclpLambda({
        alpha,
        beta,
        peakPrice,
        token0Address,
        token1Address,
      })

      expect(lambda).toBe(expectedLambda)

      const validation = validateEclpParams({
        alpha,
        beta,
        peakPrice,
        lambda,
        token0Address,
        token1Address,
      })

      expect(validation.errorMessage).toBeNull()
    }
  )
})

describe('useSuggestedGyroEclpConfig', () => {
  beforeEach(() => {
    mockState.spotPrice = '100000'
    mockState.isRateLoading = false
    mockState.isRateError = false
    mockState.poolTokens = [makeToken(wbtcAddress), makeToken(usdcAddress)]
  })

  test('suggests a passing power-of-10 lambda for WBTC/USDC (~100,000)', async () => {
    const { result } = renderHook(() => useSuggestedGyroEclpConfig())

    await waitFor(() => expect(result.current.lambda).toBe('1000'))
    expect(result.current.alpha).toBe('90000.00000000')
    expect(result.current.beta).toBe('110000.00000000')
    expect(result.current.peakPrice).toBe('100000.00000000')
  })
})

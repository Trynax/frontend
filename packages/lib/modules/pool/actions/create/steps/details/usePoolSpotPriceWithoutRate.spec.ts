import { describe, expect, test, vi, beforeEach } from 'vitest'
import { renderHook } from '@testing-library/react'
import { useForm } from 'react-hook-form'
import { parseUnits, zeroAddress } from 'viem'
import { PoolType } from '@frontier-fi/sdk'
import { GqlChainValues } from '@repo/lib/shared/services/api/graphql-enums'
import { INITIAL_POOL_CREATION_FORM } from '../../constants'
import { PoolCreationForm, PoolCreationToken } from '../../types'
import { usePoolSpotPriceWithoutRate } from './usePoolSpotPriceWithoutRate'

const waEthWethAddress = '0x0bfc9d54Fc184518A81162F8fB99c2eACa081202' as const
const wbtcAddress = '0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599' as const
const waEthWethRateProvider = '0xBe7bE04807762Bc433911dD927fD54a385Fa91d6' as const

const mockRates = vi.hoisted(() => ({
  byProvider: {} as Record<
    string,
    { rate: bigint | undefined; isRatePending: boolean; isRateError: boolean }
  >,
}))

const mockPrices = vi.hoisted(() => ({
  byAddress: {} as Record<string, number>,
}))

let mockPoolTokens: PoolCreationToken[] = []

vi.mock('../tokens/useRateProvider', () => ({
  useRateProvider: (address: string | undefined) => {
    if (!address || address === zeroAddress) {
      return { rate: undefined, isRatePending: false, isRateError: false }
    }

    return (
      mockRates.byProvider[address] ?? {
        rate: undefined,
        isRatePending: false,
        isRateError: false,
      }
    )
  },
}))

vi.mock('@repo/lib/modules/tokens/TokensProvider', () => ({
  useTokens: () => ({
    priceFor: (address: string) => mockPrices.byAddress[address.toLowerCase()] ?? 0,
  }),
}))

vi.mock('../../PoolCreationFormProvider', () => ({
  usePoolCreationForm: () => {
    const poolCreationForm = useForm<PoolCreationForm>({
      values: {
        ...INITIAL_POOL_CREATION_FORM,
        network: GqlChainValues.Mainnet,
        poolType: PoolType.GyroE,
        poolTokens: mockPoolTokens,
      },
    })

    return { poolCreationForm }
  },
}))

describe('usePoolSpotPriceWithoutRate', () => {
  beforeEach(() => {
    mockPrices.byAddress = {
      [waEthWethAddress.toLowerCase()]: 1783.99,
      [wbtcAddress.toLowerCase()]: 59695.94,
    }

    mockRates.byProvider = {
      [waEthWethRateProvider]: {
        rate: parseUnits('1.073864', 18),
        isRatePending: false,
        isRateError: false,
      },
    }

    mockPoolTokens = [
      {
        address: waEthWethAddress,
        rateProvider: waEthWethRateProvider,
        paysYieldFees: true,
        weight: '',
        amount: '',
      },
      {
        address: wbtcAddress,
        rateProvider: zeroAddress,
        paysYieldFees: false,
        weight: '',
        amount: '',
      },
    ]
  })

  test('computes rate-adjusted underlying spot price (priceUsd0 / rate0) / (priceUsd1 / rate1)', () => {
    const { result } = renderHook(() => usePoolSpotPriceWithoutRate())

    expect(result.current.isRateLoading).toBe(false)
    expect(result.current.isRateError).toBe(false)
    expect(result.current.rateTokenA).toBe('1.073864')
    expect(result.current.rateTokenB).toBe('1')

    expect(result.current.spotPriceWithoutRate.toNumber()).toBeCloseTo(
      1783.99 / 1.073864 / 59695.94,
      10
    )
  })

  test('flags isRateError and returns non-finite spot price instead of silently falling back to rate = 1', () => {
    mockRates.byProvider[waEthWethRateProvider] = {
      rate: undefined,
      isRatePending: false,
      isRateError: true,
    }

    const { result } = renderHook(() => usePoolSpotPriceWithoutRate())

    expect(result.current.isRateLoading).toBe(false)
    expect(result.current.isRateError).toBe(true)
    expect(result.current.spotPriceWithoutRate.isFinite()).toBe(false)
  })

  test('flags isRateError when a configured rate provider returns 0n', () => {
    mockRates.byProvider[waEthWethRateProvider] = {
      rate: 0n,
      isRatePending: false,
      isRateError: false,
    }

    const { result } = renderHook(() => usePoolSpotPriceWithoutRate())

    expect(result.current.isRateError).toBe(true)
    expect(result.current.spotPriceWithoutRate.isFinite()).toBe(false)
  })
})

import { describe, expect, test, vi, beforeEach } from 'vitest'
import { renderHook } from '@testing-library/react'
import { useForm } from 'react-hook-form'
import { formatUnits, parseUnits } from 'viem'
import { GyroECLPMath, MathSol } from '@frontier-fi/maths'
import { computeDerivedEclpParams, PoolType } from '@frontier-fi/sdk'
import { bn } from '@repo/lib/shared/utils/numbers'
import { INITIAL_POOL_CREATION_FORM } from '../../constants'
import { EclpConfigForm, PoolCreationForm } from '../../types'
import { calculateRotationComponents } from '../details/gyro.helpers'
import {
  calculateGyroEclpInitAmountsRatio,
  useGyroEclpInitAmountsRatio,
} from './useGyroEclpInitAmountsRatio'

const mockSpotPriceState = vi.hoisted(() => ({
  spotPrice: '0.027842668209670216',
  rateTokenA: '1.0738642366',
  rateTokenB: '1',
  isRateLoading: false,
  isRateError: false,
}))

let mockPoolType: PoolType.GyroE | PoolType.Weighted | PoolType.Stable = PoolType.GyroE

let mockEclpValues: EclpConfigForm = {
  alpha: String(1 / 52),
  beta: String(1 / 23),
  peakPrice: String(1 / 35),
  lambda: '260',
}

vi.mock('../details/usePoolSpotPriceWithoutRate', () => ({
  usePoolSpotPriceWithoutRate: () => ({
    spotPriceWithoutRate:
      mockSpotPriceState.spotPrice === 'NaN' ? bn(0).div(0) : bn(mockSpotPriceState.spotPrice),
    rateTokenA: mockSpotPriceState.rateTokenA,
    rateTokenB: mockSpotPriceState.rateTokenB,
    isRateLoading: mockSpotPriceState.isRateLoading,
    isRateError: mockSpotPriceState.isRateError,
  }),
}))

vi.mock('../../PoolCreationFormProvider', () => ({
  usePoolCreationForm: () => {
    const eclpConfigForm = useForm<EclpConfigForm>({ values: mockEclpValues })

    const poolCreationForm = useForm<PoolCreationForm>({
      values: {
        ...INITIAL_POOL_CREATION_FORM,
        poolType: mockPoolType,
      },
    })

    return { eclpConfigForm, poolCreationForm }
  },
}))

describe('calculateGyroEclpInitAmountsRatio', () => {
  test('matches the Anvil mainnet fork unit test vector (waEthWETH / WBTC) and yields onchain spot within 2 bps', () => {
    const rate0 = 1.0738642366
    const rate1 = 1.0
    const alpha = 1 / 52
    const beta = 1 / 23
    const peakPrice = 1 / 35
    const lambda = 260
    const targetInverseSpot = 35.916098
    const pScaled = 1 / targetInverseSpot

    const ratio = calculateGyroEclpInitAmountsRatio({
      alpha,
      beta,
      peakPrice,
      lambda,
      spotPriceWithoutRate: pScaled,
      rateTokenA: rate0,
      rateTokenB: rate1,
    })

    expect(ratio).toBeDefined()

    const raw1 = 0.0006183 // WBTC (8 dec)
    const raw0 = raw1 * ratio! // waEthWETH (18 dec)

    // Expected ~0.035369 waEthWETH (±1e-6), NOT ~0.040787 (rate² inflation bug)
    expect(raw0).toBeCloseTo(0.0353691, 6)
    expect(Math.abs(raw0 - 0.03536928)).toBeLessThan(1e-6)
    expect(raw0).toBeLessThan(0.036)

    // Reverse direction (raw0 -> raw1) recovers exact WBTC input
    expect(raw0 / ratio!).toBeCloseTo(raw1, 10)

    // Verify post-initialize implied onchain mid price via GyroECLPMath
    const { c, s } = calculateRotationComponents(String(peakPrice))

    const eclpParams = {
      alpha: parseUnits(alpha.toFixed(18), 18),
      beta: parseUnits(beta.toFixed(18), 18),
      c: parseUnits(c, 18),
      s: parseUnits(s, 18),
      lambda: parseUnits(String(lambda), 18),
    }

    const derivedParams = computeDerivedEclpParams(eclpParams)

    const normalizedBal0 = parseUnits(raw0.toFixed(18), 18)
    const normalizedBal1 = parseUnits(raw1.toFixed(8), 8) * 10n ** 10n
    const scaledBal0 = MathSol.mulDownFixed(normalizedBal0, parseUnits(rate0.toFixed(18), 18))
    const scaledBal1 = MathSol.mulDownFixed(normalizedBal1, parseUnits(rate1.toFixed(18), 18))

    const [invariant] = GyroECLPMath.calculateInvariantWithError(
      [scaledBal0, scaledBal1],
      eclpParams,
      derivedParams
    )

    const spot0in1 = GyroECLPMath.calcSpotPrice0in1(
      [scaledBal0, scaledBal1],
      eclpParams,
      derivedParams,
      invariant
    )

    const impliedSpot = Number(formatUnits(spot0in1, 18))
    const impliedInverseSpot = 1 / impliedSpot
    const bpsDiff = (Math.abs(impliedInverseSpot - targetInverseSpot) / targetInverseSpot) * 10000

    expect(bpsDiff).toBeLessThan(2)
  })

  test('produces identical raw amounts when form token order is inverted (WBTC / waEthWETH)', () => {
    const rate0 = 1.0 // WBTC
    const rate1 = 1.0738642366 // waEthWETH

    const ratio = calculateGyroEclpInitAmountsRatio({
      alpha: 23,
      beta: 52,
      peakPrice: 35,
      lambda: 260,
      spotPriceWithoutRate: 35.916098,
      rateTokenA: rate0,
      rateTokenB: rate1,
    })

    expect(ratio).toBeDefined()

    // Form index 0 is WBTC, index 1 is waEthWETH: ratio = rawWBTC / rawWaEthWETH
    const rawWbtc = 0.0006183
    const rawWaEthWeth = rawWbtc / ratio!

    expect(rawWaEthWeth).toBeCloseTo(0.0353691, 6)
    expect(rawWaEthWeth * ratio!).toBeCloseTo(rawWbtc, 10)
  })

  test('divides by both token rates for single-sided and two-sided rate-bearing LST pairs', () => {
    // Geometrically symmetric curve (alpha = 1 / beta) around peak = spot = 1.0 => xScaled === yScaled
    const baseRatio = calculateGyroEclpInitAmountsRatio({
      alpha: 1 / 1.01,
      beta: 1.01,
      peakPrice: 1.0,
      lambda: 100,
      spotPriceWithoutRate: 1.0,
      rateTokenA: 1.0,
      rateTokenB: 1.0,
    })

    expect(baseRatio).toBeCloseTo(1.0, 10)

    const singleSidedRatio = calculateGyroEclpInitAmountsRatio({
      alpha: 1 / 1.01,
      beta: 1.01,
      peakPrice: 1.0,
      lambda: 100,
      spotPriceWithoutRate: 1.0,
      rateTokenA: 1.25, // wstETH
      rateTokenB: 1.0, // WETH
    })

    // 1.0 WETH needs 0.8 wstETH (= 1.0 ETH scaled), NOT 1.25 wstETH
    expect(singleSidedRatio).toBeCloseTo(baseRatio! * (1.0 / 1.25), 10)
    expect(singleSidedRatio).toBeCloseTo(0.8, 10)

    const twoSidedRatio = calculateGyroEclpInitAmountsRatio({
      alpha: 1 / 1.01,
      beta: 1.01,
      peakPrice: 1.0,
      lambda: 100,
      spotPriceWithoutRate: 1.0,
      rateTokenA: 1.25, // wstETH
      rateTokenB: 1.17, // rETH
    })

    // 1.0 rETH (= 1.17 ETH) needs 1.17 / 1.25 = 0.936 wstETH
    expect(twoSidedRatio).toBeCloseTo(baseRatio! * (1.17 / 1.25), 10)
    expect(twoSidedRatio).toBeCloseTo(1.17 / 1.25, 10)
  })

  test('returns undefined when spot price is outside (alpha, beta) or inputs are invalid', () => {
    const base = {
      alpha: 0.99,
      beta: 1.01,
      peakPrice: 1.0,
      lambda: 100,
      spotPriceWithoutRate: 1.0,
      rateTokenA: 1.25,
      rateTokenB: 1.0,
    }

    expect(
      calculateGyroEclpInitAmountsRatio({ ...base, spotPriceWithoutRate: 0.99 })
    ).toBeUndefined()

    expect(
      calculateGyroEclpInitAmountsRatio({ ...base, spotPriceWithoutRate: 0.95 })
    ).toBeUndefined()

    expect(
      calculateGyroEclpInitAmountsRatio({ ...base, spotPriceWithoutRate: 1.01 })
    ).toBeUndefined()

    expect(
      calculateGyroEclpInitAmountsRatio({ ...base, spotPriceWithoutRate: 1.05 })
    ).toBeUndefined()

    expect(
      calculateGyroEclpInitAmountsRatio({ ...base, spotPriceWithoutRate: NaN })
    ).toBeUndefined()

    expect(
      calculateGyroEclpInitAmountsRatio({ ...base, spotPriceWithoutRate: Infinity })
    ).toBeUndefined()

    expect(calculateGyroEclpInitAmountsRatio({ ...base, rateTokenA: 0 })).toBeUndefined()
    expect(calculateGyroEclpInitAmountsRatio({ ...base, rateTokenB: -1 })).toBeUndefined()
    expect(calculateGyroEclpInitAmountsRatio({ ...base, alpha: 1.02, beta: 1.01 })).toBeUndefined()
  })
})

describe('useGyroEclpInitAmountsRatio hook', () => {
  beforeEach(() => {
    mockPoolType = PoolType.GyroE
    mockSpotPriceState.spotPrice = String(1 / 35.916098)
    mockSpotPriceState.rateTokenA = '1.0738642366'
    mockSpotPriceState.rateTokenB = '1'
    mockSpotPriceState.isRateLoading = false
    mockSpotPriceState.isRateError = false

    mockEclpValues = {
      alpha: String(1 / 52),
      beta: String(1 / 23),
      peakPrice: String(1 / 35),
      lambda: '260',
    }
  })

  test('returns undefined while rates are loading, errored, or pool is not GyroE', () => {
    mockSpotPriceState.isRateLoading = true
    expect(renderHook(() => useGyroEclpInitAmountsRatio()).result.current).toBeUndefined()

    mockSpotPriceState.isRateLoading = false
    mockSpotPriceState.isRateError = true
    expect(renderHook(() => useGyroEclpInitAmountsRatio()).result.current).toBeUndefined()

    mockSpotPriceState.isRateError = false
    mockPoolType = PoolType.Weighted
    expect(renderHook(() => useGyroEclpInitAmountsRatio()).result.current).toBeUndefined()
  })

  test('returns undefined when spot price is NaN', () => {
    mockSpotPriceState.spotPrice = 'NaN'
    expect(renderHook(() => useGyroEclpInitAmountsRatio()).result.current).toBeUndefined()
  })

  test('returns the rate-divided ratio for a valid GyroE pool', () => {
    const { result } = renderHook(() => useGyroEclpInitAmountsRatio())
    expect(result.current).toBeDefined()
    expect(0.0006183 * result.current!).toBeCloseTo(0.0353691, 6)
  })
})

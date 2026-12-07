import { describe, expect, test } from 'vitest'
import { parseUnits } from 'viem'
import { calculateGyroEclpInitAmountsRatio } from './useGyroEclpInitAmountsRatio'
import { calculateSeededEclpSpotPrice } from './useEclpSeededSpotPrice'

const waEthWethAddress = '0x0bfc9d54Fc184518A81162F8fB99c2eACa081202' as const
const wbtcAddress = '0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599' as const

const wstEthAddress = '0x7f39C581F595B53c5cb19bD0b3f8dA6c935E2Ca0' as const
const rEthAddress = '0xae78736Cd615f374D3085123A210448E74Fc6393' as const

describe('calculateSeededEclpSpotPrice', () => {
  test('matches market price within 0.1% for rate-bearing pair in both sorted and inverted form orders', () => {
    const rateWaEthWeth = 1.0738642366
    const rateWbtc = 1.0
    const usdWaEthWeth = 1783.99
    const usdWbtc = 59695.94

    // Sorted order: [waEthWETH, WBTC]
    const spotWithoutRateSorted = usdWaEthWeth / rateWaEthWeth / (usdWbtc / rateWbtc)

    const sortedRatio = calculateGyroEclpInitAmountsRatio({
      alpha: 1 / 52,
      beta: 1 / 23,
      peakPrice: 1 / 35,
      lambda: 260,
      spotPriceWithoutRate: spotWithoutRateSorted,
      rateTokenA: rateWaEthWeth,
      rateTokenB: rateWbtc,
    })!

    const wbtcAmount = '0.0006183'
    const waEthWethAmount = (Number(wbtcAmount) * sortedRatio).toFixed(18)

    const sortedResult = calculateSeededEclpSpotPrice({
      token0Address: waEthWethAddress,
      token1Address: wbtcAddress,
      amount0: waEthWethAmount,
      amount1: wbtcAmount,
      decimals0: 18,
      decimals1: 8,
      rate0: parseUnits(String(rateWaEthWeth), 18),
      rate1: parseUnits(String(rateWbtc), 18),
      usdPrice0: usdWaEthWeth,
      usdPrice1: usdWbtc,
      alpha: (1 / 52).toFixed(18),
      beta: (1 / 23).toFixed(18),
      peakPrice: (1 / 35).toFixed(18),
      lambda: '260',
    })

    expect(sortedResult).not.toBeNull()
    expect(sortedResult && !('error' in sortedResult)).toBe(true)

    if (sortedResult && !('error' in sortedResult)) {
      expect(sortedResult.severity).toBe('ok')
      expect(sortedResult.deviationPercent!).toBeLessThan(0.1)
      expect(sortedResult.seededSpotPrice.toNumber()).toBeCloseTo(usdWaEthWeth / usdWbtc, 5)
      expect(sortedResult.marketSpotPrice!.toNumber()).toBeCloseTo(usdWaEthWeth / usdWbtc, 8)
    }

    // Inverted form order: [WBTC, waEthWETH]
    const invertedResult = calculateSeededEclpSpotPrice({
      token0Address: wbtcAddress,
      token1Address: waEthWethAddress,
      amount0: wbtcAmount,
      amount1: waEthWethAmount,
      decimals0: 8,
      decimals1: 18,
      rate0: parseUnits(String(rateWbtc), 18),
      rate1: parseUnits(String(rateWaEthWeth), 18),
      usdPrice0: usdWbtc,
      usdPrice1: usdWaEthWeth,
      alpha: '23',
      beta: '52',
      peakPrice: '35',
      lambda: '260',
    })

    expect(invertedResult).not.toBeNull()
    expect(invertedResult && !('error' in invertedResult)).toBe(true)

    if (invertedResult && !('error' in invertedResult)) {
      expect(invertedResult.severity).toBe('ok')
      expect(invertedResult.deviationPercent!).toBeLessThan(0.1)
      expect(invertedResult.seededSpotPrice.toNumber()).toBeCloseTo(usdWbtc / usdWaEthWeth, 1)
    }
  })

  test('computes ~0% deviation for two-sided rate-bearing LST pair (wstETH / rETH)', () => {
    // Symmetric curve around normalized spot = 1.0 => scaled0 === scaled1
    // 0.8 wstETH (rate 1.25 => 1.0 ETH) and (1 / 1.17) rETH (rate 1.17 => 1.0 ETH)
    const result = calculateSeededEclpSpotPrice({
      token0Address: wstEthAddress,
      token1Address: rEthAddress,
      amount0: '0.8',
      amount1: (1 / 1.17).toFixed(18),
      decimals0: 18,
      decimals1: 18,
      rate0: parseUnits('1.25', 18),
      rate1: parseUnits('1.17', 18),
      usdPrice0: 3750, // 1.25 * $3000
      usdPrice1: 3510, // 1.17 * $3000
      alpha: (1 / 1.01).toFixed(18),
      beta: '1.01',
      peakPrice: '1',
      lambda: '100',
    })

    expect(result).not.toBeNull()
    expect(result && !('error' in result)).toBe(true)

    if (result && !('error' in result)) {
      expect(result.severity).toBe('ok')
      expect(result.deviationPercent!).toBeLessThan(0.01)
      expect(result.seededSpotPrice.toNumber()).toBeCloseTo(1.25 / 1.17, 6)
    }
  })

  test('returns warning severity when deviation is between 1% and 5%', () => {
    // Balanced seed on symmetric [0.9, 1.1] lands at spot = 1.0; live market is 1.03 (~2.91% off)
    const result = calculateSeededEclpSpotPrice({
      token0Address: wstEthAddress,
      token1Address: rEthAddress,
      amount0: '100',
      amount1: '100',
      decimals0: 18,
      decimals1: 18,
      rate0: parseUnits('1', 18),
      rate1: parseUnits('1', 18),
      usdPrice0: 1.03,
      usdPrice1: 1,
      alpha: (1 / 1.1).toFixed(18),
      beta: '1.1',
      peakPrice: '1',
      lambda: '10',
    })

    expect(result).not.toBeNull()
    expect(result && !('error' in result)).toBe(true)

    if (result && !('error' in result)) {
      expect(result.severity).toBe('warning')
      expect(result.deviationPercent!).toBeGreaterThan(1)
      expect(result.deviationPercent!).toBeLessThanOrEqual(5)
    }
  })

  test('returns ack_required severity when deviation exceeds 5%', () => {
    // Balanced seed lands at spot = 1.0; live market is 1.20 (~16.67% off)
    const result = calculateSeededEclpSpotPrice({
      token0Address: wstEthAddress,
      token1Address: rEthAddress,
      amount0: '100',
      amount1: '100',
      decimals0: 18,
      decimals1: 18,
      rate0: parseUnits('1', 18),
      rate1: parseUnits('1', 18),
      usdPrice0: 1.2,
      usdPrice1: 1,
      alpha: (1 / 1.1).toFixed(18),
      beta: '1.1',
      peakPrice: '1',
      lambda: '10',
    })

    expect(result).not.toBeNull()
    expect(result && !('error' in result)).toBe(true)

    if (result && !('error' in result)) {
      expect(result.severity).toBe('ack_required')
      expect(result.deviationPercent!).toBeGreaterThan(5)
    }
  })

  test('returns no_market_price severity without error when either USD price is missing', () => {
    const result = calculateSeededEclpSpotPrice({
      token0Address: wstEthAddress,
      token1Address: rEthAddress,
      amount0: '100',
      amount1: '100',
      decimals0: 18,
      decimals1: 18,
      rate0: parseUnits('1', 18),
      rate1: parseUnits('1', 18),
      usdPrice0: 0,
      usdPrice1: 1,
      alpha: (1 / 1.1).toFixed(18),
      beta: '1.1',
      peakPrice: '1',
      lambda: '10',
    })

    expect(result).not.toBeNull()
    expect(result && !('error' in result)).toBe(true)

    if (result && !('error' in result)) {
      expect(result.severity).toBe('no_market_price')
      expect(result.marketSpotPrice).toBeNull()
      expect(result.deviationPercent).toBeNull()
      expect(result.seededSpotPrice.toNumber()).toBeCloseTo(1, 5)
    }
  })

  test('returns friendly error instead of throwing when seed balances exceed on-chain maximum', () => {
    const result = calculateSeededEclpSpotPrice({
      token0Address: wstEthAddress,
      token1Address: rEthAddress,
      amount0: '100000000000000000', // 1e17 > _MAX_BALANCES (1e16)
      amount1: '100000000000000000',
      decimals0: 18,
      decimals1: 18,
      rate0: parseUnits('1', 18),
      rate1: parseUnits('1', 18),
      usdPrice0: 1,
      usdPrice1: 1,
      alpha: (1 / 1.1).toFixed(18),
      beta: '1.1',
      peakPrice: '1',
      lambda: '10',
    })

    expect(result).toEqual({
      error: 'Seed amounts exceed the maximum supported on-chain pool balance.',
    })
  })

  test('returns null when either seed amount is empty or zero', () => {
    const base = {
      token0Address: wstEthAddress,
      token1Address: rEthAddress,
      amount0: '100',
      amount1: '',
      decimals0: 18,
      decimals1: 18,
      rate0: parseUnits('1', 18),
      rate1: parseUnits('1', 18),
      usdPrice0: 1,
      usdPrice1: 1,
      alpha: '0.9',
      beta: '1.1',
      peakPrice: '1',
      lambda: '10',
    }

    expect(calculateSeededEclpSpotPrice(base)).toBeNull()
    expect(calculateSeededEclpSpotPrice({ ...base, amount1: '0' })).toBeNull()
  })
})

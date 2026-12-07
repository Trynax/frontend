import { GqlChainValues } from '@repo/lib/shared/services/api/graphql-enums'
import { Address, parseUnits } from 'viem'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as kyberApi from './kyber.api'
import { DEFAULT_KYBER_ALLOWED_ROUTERS, KYBER_NATIVE_ADDRESS, KyberApiError } from './kyber.api'
import { fetchKyberZapQuote } from './zap.quote'

const routerV2 = DEFAULT_KYBER_ALLOWED_ROUTERS[0]!
const routerV3 = DEFAULT_KYBER_ALLOWED_ROUTERS[1]!
const user = '0x1111111111111111111111111111111111111111' as Address
const nativeEth = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee' as Address
const weth = '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2' as Address
const usdc = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48' as Address

describe('fetchKyberZapQuote', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('skips POST /route/build in preview mode and builds sequentially in execute mode', async () => {
    const fetchRouteSpy = vi
      .spyOn(kyberApi, 'fetchKyberRoute')
      .mockImplementation(async ({ amountIn, tokenOut }) => ({
        routerAddress: routerV2,
        routeSummary: {
          tokenIn: usdc,
          amountIn: amountIn.toString(),
          tokenOut,
          // 2000 USDC = 1 WETH (6 -> 18 decimals)
          amountOut: ((amountIn * 10n ** 12n) / 2000n).toString(),
        },
      }))

    const buildRouteSpy = vi
      .spyOn(kyberApi, 'buildKyberRoute')
      .mockImplementation(async ({ routeSummary }) => ({
        amountIn: routeSummary.amountIn,
        amountOut: routeSummary.amountOut,
        data: '0xdeadbeef',
        routerAddress: routerV2,
        transactionValue: '0',
      }))

    const legs = [
      { tokenAddress: usdc, symbol: 'USDC', decimals: 6, proportionalAmount: 2000, usdPrice: 1 },
      { tokenAddress: weth, symbol: 'WETH', decimals: 18, proportionalAmount: 1, usdPrice: 2000 },
    ]

    const preview = await fetchKyberZapQuote({
      chain: GqlChainValues.Mainnet,
      tokenIn: { address: usdc, symbol: 'USDC', decimals: 6, usdPrice: 1 },
      amountInRaw: parseUnits('1000', 6),
      legs,
      slippagePercent: '0.5',
      supportsNativeAdd: true,
      mode: 'preview',
      executorAddress: user,
      deadline: 9999999999n,
    })

    expect(preview.mode).toBe('preview')
    expect(buildRouteSpy).not.toHaveBeenCalled()
    expect(preview.legs[0]!.isDirect).toBe(true)
    expect(preview.legs[1]!.kyberSwap).toBeUndefined()
    expect(fetchRouteSpy).toHaveBeenCalledTimes(2) // 2 passes for 1 swapped leg

    const executed = await fetchKyberZapQuote({
      chain: GqlChainValues.Mainnet,
      tokenIn: { address: usdc, symbol: 'USDC', decimals: 6, usdPrice: 1 },
      amountInRaw: parseUnits('1000', 6),
      legs,
      slippagePercent: '0.5',
      supportsNativeAdd: true,
      mode: 'execute',
      executorAddress: user,
      deadline: 9999999999n,
    })

    expect(executed.mode).toBe('execute')
    expect(buildRouteSpy).toHaveBeenCalledTimes(1)

    expect(executed.legs[1]!.kyberSwap).toEqual({
      to: routerV2,
      data: '0xdeadbeef',
      value: 0n,
    })
  })

  it('routes native ETH -> WETH via KyberSwap when supportsNativeAdd is false (boosted pool)', async () => {
    const fetchRouteSpy = vi
      .spyOn(kyberApi, 'fetchKyberRoute')
      .mockImplementation(async ({ amountIn, tokenOut }) => ({
        routerAddress: routerV2,
        routeSummary: {
          tokenIn: KYBER_NATIVE_ADDRESS,
          amountIn: amountIn.toString(),
          tokenOut,
          amountOut:
            tokenOut.toLowerCase() === weth.toLowerCase()
              ? amountIn.toString()
              : ((amountIn * 2000n) / 10n ** 12n).toString(),
        },
      }))

    const legs = [
      { tokenAddress: weth, symbol: 'WETH', decimals: 18, proportionalAmount: 1, usdPrice: 2000 },
      { tokenAddress: usdc, symbol: 'USDC', decimals: 6, proportionalAmount: 2000, usdPrice: 1 },
    ]

    const quote = await fetchKyberZapQuote({
      chain: GqlChainValues.Mainnet,
      tokenIn: { address: nativeEth, symbol: 'ETH', decimals: 18, usdPrice: 2000 },
      amountInRaw: parseUnits('1', 18),
      legs,
      slippagePercent: '0.5',
      supportsNativeAdd: false,
      mode: 'preview',
      deadline: 9999999999n,
    })

    // Neither leg is direct when supportsNativeAdd is false
    expect(quote.usesNativeDirectDeposit).toBe(false)
    expect(quote.legs.every(leg => !leg.isDirect)).toBe(true)

    expect(fetchRouteSpy).toHaveBeenCalledWith(
      expect.objectContaining({ tokenIn: KYBER_NATIVE_ADDRESS, tokenOut: weth })
    )
  })

  it('uses equal Pass 1 weights across direct and swapped legs when USD prices are missing', async () => {
    const calledAmounts: bigint[] = []

    vi.spyOn(kyberApi, 'fetchKyberRoute').mockImplementation(async ({ amountIn, tokenOut }) => {
      calledAmounts.push(amountIn)
      return {
        routerAddress: routerV2,
        routeSummary: {
          tokenIn: usdc,
          amountIn: amountIn.toString(),
          tokenOut,
          amountOut: ((amountIn * 10n ** 12n) / 2000n).toString(),
        },
      }
    })

    await fetchKyberZapQuote({
      chain: GqlChainValues.Mainnet,
      tokenIn: { address: usdc, symbol: 'USDC', decimals: 6, usdPrice: 0 },
      amountInRaw: parseUnits('1000', 6),
      legs: [
        { tokenAddress: usdc, symbol: 'USDC', decimals: 6, proportionalAmount: 2000, usdPrice: 0 },
        { tokenAddress: weth, symbol: 'WETH', decimals: 18, proportionalAmount: 1, usdPrice: 0 },
      ],
      slippagePercent: '0.5',
      supportsNativeAdd: true,
      mode: 'preview',
      deadline: 9999999999n,
    })

    // Pass 1 must allocate 500 USDC (50/50) instead of 0.5 USDC (0.05%)
    expect(calledAmounts[0]).toBe(parseUnits('500', 6))
  })

  it('surfaces RATE_LIMITED errors instead of masking them as no route found', async () => {
    vi.spyOn(kyberApi, 'fetchKyberRoute').mockRejectedValue(
      new KyberApiError('RATE_LIMITED', 'KyberSwap rate limit reached.')
    )

    await expect(
      fetchKyberZapQuote({
        chain: GqlChainValues.Mainnet,
        tokenIn: { address: usdc, symbol: 'USDC', decimals: 6, usdPrice: 1 },
        amountInRaw: parseUnits('100', 6),
        legs: [
          { tokenAddress: usdc, symbol: 'USDC', decimals: 6, proportionalAmount: 1, usdPrice: 1 },
          {
            tokenAddress: weth,
            symbol: 'WETH',
            decimals: 18,
            proportionalAmount: 1,
            usdPrice: 2000,
          },
        ],
        slippagePercent: '0.5',
        supportsNativeAdd: true,
        mode: 'preview',
        deadline: 9999999999n,
      })
    ).rejects.toMatchObject({ code: 'RATE_LIMITED' })
  })

  it('rejects quotes where legs return mismatched KyberSwap routers', async () => {
    let call = 0

    vi.spyOn(kyberApi, 'fetchKyberRoute').mockImplementation(async ({ amountIn, tokenOut }) => {
      call++
      return {
        routerAddress: call % 2 === 0 ? routerV3 : routerV2,
        routeSummary: {
          tokenIn: nativeEth,
          amountIn: amountIn.toString(),
          tokenOut,
          amountOut: '1000000',
        },
      }
    })

    await expect(
      fetchKyberZapQuote({
        chain: GqlChainValues.Mainnet,
        tokenIn: { address: nativeEth, symbol: 'ETH', decimals: 18, usdPrice: 2000 },
        amountInRaw: parseUnits('1', 18),
        legs: [
          { tokenAddress: usdc, symbol: 'USDC', decimals: 6, proportionalAmount: 1, usdPrice: 1 },
          {
            tokenAddress: weth,
            symbol: 'WETH',
            decimals: 18,
            proportionalAmount: 1,
            usdPrice: 2000,
          },
        ],
        slippagePercent: '0.5',
        supportsNativeAdd: false,
        mode: 'preview',
        deadline: 9999999999n,
      })
    ).rejects.toThrow(/inconsistent router addresses/i)
  })
})

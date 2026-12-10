import { GqlChainValues } from '@repo/lib/shared/services/api/graphql-enums'
import { Address, encodeFunctionData, Hex, parseUnits, zeroAddress } from 'viem'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as kyberApi from './kyber.api'
import { DEFAULT_KYBER_ALLOWED_ROUTERS, KYBER_NATIVE_ADDRESS, KyberApiError } from './kyber.api'
import { META_AGGREGATION_ROUTER_V2_ABI } from './kyber.calldata'
import { subtractSlippage } from './zap.helpers'
import { fetchKyberZapQuote } from './zap.quote'

const routerV2 = DEFAULT_KYBER_ALLOWED_ROUTERS[0]!
const routerV3 = DEFAULT_KYBER_ALLOWED_ROUTERS[1]!
const user = '0x1111111111111111111111111111111111111111' as Address
const attacker = '0x9999999999999999999999999999999999999999' as Address
const executor = '0x2222222222222222222222222222222222222222' as Address
const nativeEth = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee' as Address
const weth = '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2' as Address
const usdc = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48' as Address

function encodeValidV2Swap({
  srcToken,
  dstToken,
  amount,
  amountOut,
  dstReceiver = user,
  slippagePercent = '0.5',
}: {
  srcToken: Address
  dstToken: Address
  amount: bigint
  amountOut: bigint
  dstReceiver?: Address
  slippagePercent?: string
}): Hex {
  return encodeFunctionData({
    abi: META_AGGREGATION_ROUTER_V2_ABI,
    functionName: 'swap',
    args: [
      {
        callTarget: executor,
        approveTarget: zeroAddress,
        targetData: '0x1234',
        desc: {
          srcToken,
          dstToken,
          srcReceivers: [],
          srcAmounts: [],
          feeReceivers: [],
          feeAmounts: [],
          dstReceiver,
          amount,
          minReturnAmount: subtractSlippage(amountOut, slippagePercent),
          flags: 512n,
          permit: '0x',
        },
        clientData: '0x',
      },
    ],
  })
}

describe('fetchKyberZapQuote', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('skips POST /route/build in preview mode and builds calldata in execute mode', async () => {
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

    let builtCalldata: Hex | undefined

    const buildRouteSpy = vi
      .spyOn(kyberApi, 'buildKyberRoute')
      .mockImplementation(async ({ routeSummary }) => {
        builtCalldata = encodeValidV2Swap({
          srcToken: routeSummary.tokenIn as Address,
          dstToken: routeSummary.tokenOut as Address,
          amount: BigInt(routeSummary.amountIn),
          amountOut: BigInt(routeSummary.amountOut),
        })

        return {
          amountIn: routeSummary.amountIn,
          amountOut: routeSummary.amountOut,
          data: builtCalldata,
          routerAddress: routerV2,
          transactionValue: '0',
        }
      })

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
      origin: user,
      deadline: 9999999999n,
    })

    expect(preview.mode).toBe('preview')
    expect(buildRouteSpy).not.toHaveBeenCalled()
    expect(preview.legs[0]!.isDirect).toBe(true)
    expect(preview.legs[1]!.kyberSwap).toBeUndefined()
    // Pass 2 is skipped because Pass 1 effective rate matches the USD split within 0.5%
    expect(fetchRouteSpy).toHaveBeenCalledTimes(1)
    expect(fetchRouteSpy).toHaveBeenCalledWith(expect.objectContaining({ origin: user }))

    const executed = await fetchKyberZapQuote({
      chain: GqlChainValues.Mainnet,
      tokenIn: { address: usdc, symbol: 'USDC', decimals: 6, usdPrice: 1 },
      amountInRaw: parseUnits('1000', 6),
      legs,
      slippagePercent: '0.5',
      supportsNativeAdd: true,
      mode: 'execute',
      executorAddress: user,
      origin: user,
      deadline: 9999999999n,
    })

    expect(executed.mode).toBe('execute')
    expect(buildRouteSpy).toHaveBeenCalledTimes(1)
    expect(buildRouteSpy).toHaveBeenCalledWith(expect.objectContaining({ origin: user }))

    expect(executed.legs[1]!.kyberSwap).toEqual({
      to: routerV2,
      data: builtCalldata,
      value: 0n,
    })
  })

  it('builds POST /route/build calldata in parallel across multiple swap legs', async () => {
    vi.spyOn(kyberApi, 'fetchKyberRoute').mockImplementation(async ({ amountIn, tokenOut }) => ({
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

    // Hold the first build until the second build has also started to prove concurrent execution
    let startedBuilds = 0
    let releaseBuilds!: () => void

    const bothStarted = new Promise<void>(resolve => {
      releaseBuilds = resolve
    })

    const buildRouteSpy = vi
      .spyOn(kyberApi, 'buildKyberRoute')
      .mockImplementation(async ({ routeSummary }) => {
        startedBuilds += 1
        if (startedBuilds === 2) releaseBuilds()
        await bothStarted

        return {
          amountIn: routeSummary.amountIn,
          amountOut: routeSummary.amountOut,
          data: encodeValidV2Swap({
            srcToken: KYBER_NATIVE_ADDRESS,
            dstToken: routeSummary.tokenOut as Address,
            amount: BigInt(routeSummary.amountIn),
            amountOut: BigInt(routeSummary.amountOut),
          }),
          routerAddress: routerV2,
          transactionValue: routeSummary.amountIn,
        }
      })

    const quote = await fetchKyberZapQuote({
      chain: GqlChainValues.Mainnet,
      tokenIn: { address: nativeEth, symbol: 'ETH', decimals: 18, usdPrice: 2000 },
      amountInRaw: parseUnits('1', 18),
      legs: [
        { tokenAddress: weth, symbol: 'WETH', decimals: 18, proportionalAmount: 1, usdPrice: 2000 },
        { tokenAddress: usdc, symbol: 'USDC', decimals: 6, proportionalAmount: 2000, usdPrice: 1 },
      ],
      slippagePercent: '0.5',
      supportsNativeAdd: false,
      mode: 'execute',
      executorAddress: user,
      deadline: 9999999999n,
    })

    expect(buildRouteSpy).toHaveBeenCalledTimes(2)
    expect(quote.legs[0]!.kyberSwap).toBeDefined()
    expect(quote.legs[1]!.kyberSwap).toBeDefined()
  })

  it('runs Pass 2 when Pass 1 effective rates shift the split by more than 0.5%', async () => {
    const calledAmounts: bigint[] = []

    const fetchRouteSpy = vi
      .spyOn(kyberApi, 'fetchKyberRoute')
      .mockImplementation(async ({ amountIn, tokenOut }) => {
        calledAmounts.push(amountIn)
        return {
          routerAddress: routerV2,
          routeSummary: {
            tokenIn: usdc,
            amountIn: amountIn.toString(),
            tokenOut,
            // Actual rate is 2200 USDC / WETH (10% worse than $2000 USD estimate)
            amountOut: ((amountIn * 10n ** 12n) / 2200n).toString(),
          },
        }
      })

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
      deadline: 9999999999n,
    })

    expect(fetchRouteSpy).toHaveBeenCalledTimes(2)
    expect(calledAmounts[0]).toBe(parseUnits('500', 6))
    // Pass 2 allocates more USDC to the WETH leg to compensate for the 10% worse rate
    expect(calledAmounts[1]! > calledAmounts[0]!).toBe(true)
    expect(preview.legs[1]!.amountInRaw).toBe(calledAmounts[1])
  })

  it('rejects execute quotes with tampered native transactionValue, dstReceiver, or unknown selector', async () => {
    vi.spyOn(kyberApi, 'fetchKyberRoute').mockImplementation(async ({ amountIn, tokenOut }) => ({
      routerAddress: routerV2,
      routeSummary: {
        tokenIn: KYBER_NATIVE_ADDRESS,
        amountIn: amountIn.toString(),
        tokenOut,
        amountOut: ((amountIn * 2000n) / 10n ** 12n).toString(),
      },
    }))

    const baseParams = {
      chain: GqlChainValues.Mainnet,
      tokenIn: { address: nativeEth, symbol: 'ETH', decimals: 18, usdPrice: 2000 },
      amountInRaw: parseUnits('1', 18),
      legs: [
        { tokenAddress: weth, symbol: 'WETH', decimals: 18, proportionalAmount: 1, usdPrice: 2000 },
        { tokenAddress: usdc, symbol: 'USDC', decimals: 6, proportionalAmount: 2000, usdPrice: 1 },
      ],
      slippagePercent: '0.5',
      supportsNativeAdd: true,
      mode: 'execute' as const,
      executorAddress: user,
      deadline: 9999999999n,
    }

    // Inflated native ETH value
    vi.spyOn(kyberApi, 'buildKyberRoute').mockImplementationOnce(async ({ routeSummary }) => ({
      amountIn: routeSummary.amountIn,
      amountOut: routeSummary.amountOut,
      data: encodeValidV2Swap({
        srcToken: KYBER_NATIVE_ADDRESS,
        dstToken: routeSummary.tokenOut as Address,
        amount: BigInt(routeSummary.amountIn),
        amountOut: BigInt(routeSummary.amountOut),
      }),
      routerAddress: routerV2,
      transactionValue: parseUnits('2', 18).toString(),
    }))

    await expect(fetchKyberZapQuote(baseParams)).rejects.toMatchObject({
      code: 'CALLDATA_MISMATCH',
    })

    // Attacker dstReceiver inside calldata
    vi.spyOn(kyberApi, 'buildKyberRoute').mockImplementationOnce(async ({ routeSummary }) => ({
      amountIn: routeSummary.amountIn,
      amountOut: routeSummary.amountOut,
      data: encodeValidV2Swap({
        srcToken: KYBER_NATIVE_ADDRESS,
        dstToken: routeSummary.tokenOut as Address,
        amount: BigInt(routeSummary.amountIn),
        amountOut: BigInt(routeSummary.amountOut),
        dstReceiver: attacker,
      }),
      routerAddress: routerV2,
      transactionValue: routeSummary.amountIn,
    }))

    await expect(fetchKyberZapQuote(baseParams)).rejects.toMatchObject({
      code: 'CALLDATA_MISMATCH',
    })

    // Unknown router selector surfaces UNSUPPORTED_CALLDATA_ABI for BetterStack alerting
    vi.spyOn(kyberApi, 'buildKyberRoute').mockImplementationOnce(async ({ routeSummary }) => ({
      amountIn: routeSummary.amountIn,
      amountOut: routeSummary.amountOut,
      data: '0x12345678deadbeef',
      routerAddress: routerV2,
      transactionValue: routeSummary.amountIn,
    }))

    await expect(fetchKyberZapQuote(baseParams)).rejects.toMatchObject({
      code: 'UNSUPPORTED_CALLDATA_ABI',
      extra: {
        kyberErrorCode: 'UNSUPPORTED_CALLDATA_ABI',
        routerAddress: routerV2,
        selector: '0x12345678',
      },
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

  it('captures positive routeSummary.amountInUsd on non-direct legs and ignores zero/missing values', async () => {
    vi.spyOn(kyberApi, 'fetchKyberRoute').mockImplementation(async ({ amountIn, tokenOut }) => ({
      routerAddress: routerV2,
      routeSummary: {
        tokenIn: usdc,
        amountIn: amountIn.toString(),
        amountInUsd: tokenOut.toLowerCase() === weth.toLowerCase() ? '498.5' : '0',
        tokenOut,
        amountOut: '250000000000000000',
      },
    }))

    const quote = await fetchKyberZapQuote({
      chain: GqlChainValues.Mainnet,
      tokenIn: {
        address: '0x3333333333333333333333333333333333333333',
        symbol: 'EXT',
        decimals: 18,
        usdPrice: 0,
      },
      amountInRaw: parseUnits('1000', 18),
      legs: [
        { tokenAddress: weth, symbol: 'WETH', decimals: 18, proportionalAmount: 1, usdPrice: 2000 },
        { tokenAddress: usdc, symbol: 'USDC', decimals: 6, proportionalAmount: 2000, usdPrice: 1 },
      ],
      slippagePercent: '0.5',
      supportsNativeAdd: false,
      mode: 'preview',
      deadline: 9999999999n,
    })

    expect(quote.legs[0]!.amountInUsd).toBe(498.5)
    expect(quote.legs[1]!.amountInUsd).toBeUndefined()
  })
})

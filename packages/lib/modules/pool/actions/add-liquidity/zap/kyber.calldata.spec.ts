import { GqlChainValues } from '@repo/lib/shared/services/api/graphql-enums'
import { getErrorFingerprint } from '@repo/lib/shared/utils/error-logger'
import { Address, encodeFunctionData, Hex, zeroAddress } from 'viem'
import { describe, expect, it } from 'vitest'
import {
  KYBER_AGGREGATION_ROUTER_V3,
  KYBER_META_AGGREGATION_ROUTER_V2,
  KYBER_NATIVE_ADDRESS,
  KyberApiError,
  KyberBuiltRoute,
} from './kyber.api'
import {
  KS_AGGREGATION_ROUTER_V3_ABI,
  META_AGGREGATION_ROUTER_V2_ABI,
  verifyKyberBuiltRoute,
} from './kyber.calldata'

const user = '0x1111111111111111111111111111111111111111' as Address
const attacker = '0x9999999999999999999999999999999999999999' as Address
const executor = '0x2222222222222222222222222222222222222222' as Address
const usdc = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48' as Address
const weth = '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2' as Address
const otherToken = '0x6B175474E89094C44Da98b954EedeAC495271d0F' as Address

function encodeV2Swap(overrides?: {
  functionName?: 'swap' | 'swapGeneric' | 'swapSimpleMode'
  srcToken?: Address
  dstToken?: Address
  dstReceiver?: Address
  amount?: bigint
  minReturnAmount?: bigint
  feeReceivers?: Address[]
  feeAmounts?: bigint[]
}): Hex {
  const desc = {
    srcToken: overrides?.srcToken ?? usdc,
    dstToken: overrides?.dstToken ?? weth,
    srcReceivers: [] as Address[],
    srcAmounts: [] as bigint[],
    feeReceivers: overrides?.feeReceivers ?? ([] as Address[]),
    feeAmounts: overrides?.feeAmounts ?? ([] as bigint[]),
    dstReceiver: overrides?.dstReceiver ?? user,
    amount: overrides?.amount ?? 1_000_000n,
    minReturnAmount: overrides?.minReturnAmount ?? 497_500n,
    flags: 512n,
    permit: '0x' as Hex,
  }

  const fn = overrides?.functionName ?? 'swap'

  if (fn === 'swapSimpleMode') {
    return encodeFunctionData({
      abi: META_AGGREGATION_ROUTER_V2_ABI,
      functionName: 'swapSimpleMode',
      args: [executor, desc, '0x1234', '0x'],
    })
  }

  return encodeFunctionData({
    abi: META_AGGREGATION_ROUTER_V2_ABI,
    functionName: fn,
    args: [
      {
        callTarget: executor,
        approveTarget: zeroAddress,
        targetData: '0x1234',
        desc,
        clientData: '0x',
      },
    ],
  })
}

function encodeV3Swap(overrides?: {
  inputToken?: Address
  inputAmount?: bigint
  outputToken?: Address
  minAmount?: bigint
  recipient?: Address
  inputFeeRecipients?: Address[]
  inputFees?: bigint[]
  outputFeeRecipients?: Address[]
  outputFees?: bigint[]
}): Hex {
  return encodeFunctionData({
    abi: KS_AGGREGATION_ROUTER_V3_ABI,
    functionName: 'swap',
    args: [
      {
        inputTokens: [overrides?.inputToken ?? usdc],
        inputAmounts: [overrides?.inputAmount ?? 1_000_000n],
        inputData: [
          {
            permitData: '0x',
            feeRecipients: overrides?.inputFeeRecipients ?? [],
            fees: overrides?.inputFees ?? [],
            targets: [executor],
            amounts: [overrides?.inputAmount ?? 1_000_000n],
          },
        ],
        outputTokens: [overrides?.outputToken ?? weth],
        outputData: [
          {
            minAmount: overrides?.minAmount ?? 497_500n,
            feeRecipients: overrides?.outputFeeRecipients ?? [],
            fees: overrides?.outputFees ?? [],
          },
        ],
        permit2Data: '0x',
        executor,
        executorData: '0x1234',
        recipient: overrides?.recipient ?? user,
        deadline: 9999999999n,
        clientData: '0x',
      },
    ],
  })
}

function makeBuilt(overrides?: Partial<KyberBuiltRoute>): KyberBuiltRoute {
  return {
    amountIn: '1000000',
    amountOut: '500000',
    data: encodeV2Swap(),
    routerAddress: KYBER_META_AGGREGATION_ROUTER_V2,
    transactionValue: '0',
    ...overrides,
  }
}

describe('verifyKyberBuiltRoute', () => {
  it('accepts valid MetaAggregationRouterV2 swap, swapGeneric, swapSimpleMode, and zeroAddress receiver', () => {
    for (const functionName of ['swap', 'swapGeneric', 'swapSimpleMode'] as const) {
      const verified = verifyKyberBuiltRoute({
        chain: GqlChainValues.Mainnet,
        built: makeBuilt({ data: encodeV2Swap({ functionName }) }),
        expectedRouter: KYBER_META_AGGREGATION_ROUTER_V2,
        expectedTokenIn: usdc,
        expectedTokenOut: weth,
        expectedAmountIn: 1_000_000n,
        expectedTransactionValue: 0n,
        expectedRecipient: user,
        slippagePercent: '0.5',
      })

      expect(verified).toEqual({
        amountIn: 1_000_000n,
        amountOut: 500_000n,
        transactionValue: 0n,
      })
    }

    // V2 resolves dstReceiver == zeroAddress to msg.sender
    const zeroReceiver = verifyKyberBuiltRoute({
      chain: GqlChainValues.Mainnet,
      built: makeBuilt({ data: encodeV2Swap({ dstReceiver: zeroAddress }) }),
      expectedRouter: KYBER_META_AGGREGATION_ROUTER_V2,
      expectedTokenIn: usdc,
      expectedTokenOut: weth,
      expectedAmountIn: 1_000_000n,
      expectedTransactionValue: 0n,
      expectedRecipient: user,
      slippagePercent: '0.5',
    })

    expect(zeroReceiver.amountOut).toBe(500_000n)
  })

  it('accepts valid native ETH swap on V2 and V3 (including 1-wei minReturn rounding)', () => {
    const amountIn = 100_000_000_000_000_000n
    const amountOut = 145_067_990n

    const verifiedV2 = verifyKyberBuiltRoute({
      chain: GqlChainValues.Mainnet,
      built: {
        amountIn: amountIn.toString(),
        amountOut: amountOut.toString(),
        data: encodeV2Swap({
          srcToken: KYBER_NATIVE_ADDRESS,
          dstToken: usdc,
          amount: amountIn,
          minReturnAmount: 144_342_649n, // 1 wei below 144_342_650n floor
        }),
        routerAddress: KYBER_META_AGGREGATION_ROUTER_V2,
        transactionValue: amountIn.toString(),
      },
      expectedRouter: KYBER_META_AGGREGATION_ROUTER_V2,
      expectedTokenIn: KYBER_NATIVE_ADDRESS,
      expectedTokenOut: usdc,
      expectedAmountIn: amountIn,
      expectedTransactionValue: amountIn,
      expectedRecipient: user,
      slippagePercent: '0.5',
    })

    expect(verifiedV2.transactionValue).toBe(amountIn)

    // V3 accepts both KYBER_NATIVE_ADDRESS and zeroAddress for native input
    for (const nativeInput of [KYBER_NATIVE_ADDRESS, zeroAddress] as const) {
      const verifiedV3 = verifyKyberBuiltRoute({
        chain: GqlChainValues.Base,
        built: {
          amountIn: amountIn.toString(),
          amountOut: amountOut.toString(),
          data: encodeV3Swap({
            inputToken: nativeInput,
            inputAmount: amountIn,
            outputToken: usdc,
            minAmount: 144_342_650n,
            recipient: user,
          }),
          routerAddress: KYBER_AGGREGATION_ROUTER_V3,
          transactionValue: amountIn.toString(),
        },
        expectedRouter: KYBER_AGGREGATION_ROUTER_V3,
        expectedTokenIn: KYBER_NATIVE_ADDRESS,
        expectedTokenOut: usdc,
        expectedAmountIn: amountIn,
        expectedTransactionValue: amountIn,
        expectedRecipient: user,
        slippagePercent: '0.5',
      })

      expect(verifiedV3.transactionValue).toBe(amountIn)
    }
  })

  it('rejects built.amountIn mismatch and tampered transactionValue', () => {
    expect(() =>
      verifyKyberBuiltRoute({
        chain: GqlChainValues.Base,
        built: makeBuilt({ amountIn: '2000000' }),
        expectedTokenIn: usdc,
        expectedTokenOut: weth,
        expectedAmountIn: 1_000_000n,
        expectedTransactionValue: 0n,
        expectedRecipient: user,
        slippagePercent: '0.5',
      })
    ).toThrow(expect.objectContaining({ code: 'CALLDATA_MISMATCH' }))

    // Non-zero transactionValue on ERC-20 input must fail
    expect(() =>
      verifyKyberBuiltRoute({
        chain: GqlChainValues.Base,
        built: makeBuilt({ transactionValue: '1000000000000000000' }),
        expectedTokenIn: usdc,
        expectedTokenOut: weth,
        expectedAmountIn: 1_000_000n,
        expectedTransactionValue: 0n,
        expectedRecipient: user,
        slippagePercent: '0.5',
      })
    ).toThrow(expect.objectContaining({ code: 'CALLDATA_MISMATCH' }))

    // Inflated native ETH transactionValue must fail
    expect(() =>
      verifyKyberBuiltRoute({
        chain: GqlChainValues.Mainnet,
        built: makeBuilt({
          amountIn: '1000000',
          data: encodeV2Swap({ srcToken: KYBER_NATIVE_ADDRESS, amount: 1_000_000n }),
          transactionValue: '5000000',
        }),
        expectedTokenIn: KYBER_NATIVE_ADDRESS,
        expectedTokenOut: weth,
        expectedAmountIn: 1_000_000n,
        expectedTransactionValue: 1_000_000n,
        expectedRecipient: user,
        slippagePercent: '0.5',
      })
    ).toThrow(expect.objectContaining({ code: 'CALLDATA_MISMATCH' }))
  })

  it('rejects tampered dstReceiver, srcToken, dstToken, fee diversion, and weakened minReturnAmount', () => {
    const cases: { name: string; data: Hex }[] = [
      { name: 'attacker dstReceiver', data: encodeV2Swap({ dstReceiver: attacker }) },
      { name: 'wrong srcToken', data: encodeV2Swap({ srcToken: otherToken }) },
      { name: 'wrong dstToken', data: encodeV2Swap({ dstToken: otherToken }) },
      { name: 'wrong decoded amount', data: encodeV2Swap({ amount: 999_999n }) },
      {
        name: 'hidden router fee',
        data: encodeV2Swap({ feeReceivers: [attacker], feeAmounts: [100n] }),
      },
      { name: 'weakened minReturnAmount', data: encodeV2Swap({ minReturnAmount: 1n }) },
    ]

    for (const testCase of cases) {
      let thrown: unknown

      try {
        verifyKyberBuiltRoute({
          chain: GqlChainValues.Mainnet,
          built: makeBuilt({ data: testCase.data }),
          expectedTokenIn: usdc,
          expectedTokenOut: weth,
          expectedAmountIn: 1_000_000n,
          expectedTransactionValue: 0n,
          expectedRecipient: user,
          slippagePercent: '0.5',
        })
      } catch (err) {
        thrown = err
      }

      expect(thrown, testCase.name).toBeInstanceOf(KyberApiError)
      const kyberErr = thrown as KyberApiError
      expect(kyberErr.code, testCase.name).toBe('CALLDATA_MISMATCH')
      expect(getErrorFingerprint(kyberErr.message), testCase.name).toBe('KyberCalldataMismatch')
    }

    // V3 must also reject zeroAddress recipient (no msg.sender fallback on V3)
    expect(() =>
      verifyKyberBuiltRoute({
        chain: GqlChainValues.Mainnet,
        built: {
          amountIn: '1000000',
          amountOut: '500000',
          data: encodeV3Swap({ recipient: zeroAddress }),
          routerAddress: KYBER_AGGREGATION_ROUTER_V3,
          transactionValue: '0',
        },
        expectedTokenIn: usdc,
        expectedTokenOut: weth,
        expectedAmountIn: 1_000_000n,
        expectedTransactionValue: 0n,
        expectedRecipient: user,
        slippagePercent: '0.5',
      })
    ).toThrow(expect.objectContaining({ code: 'CALLDATA_MISMATCH' }))
  })

  it('fails closed with UNSUPPORTED_CALLDATA_ABI and BetterStack fingerprint when a new selector arrives', () => {
    let thrown: unknown

    try {
      verifyKyberBuiltRoute({
        chain: GqlChainValues.Monad,
        built: makeBuilt({ data: '0xdeadbeef00000000000000000000000000000000' }),
        expectedTokenIn: usdc,
        expectedTokenOut: weth,
        expectedAmountIn: 1_000_000n,
        expectedTransactionValue: 0n,
        expectedRecipient: user,
        slippagePercent: '0.5',
      })
    } catch (err) {
      thrown = err
    }

    expect(thrown).toBeInstanceOf(KyberApiError)
    const kyberErr = thrown as KyberApiError
    expect(kyberErr.code).toBe('UNSUPPORTED_CALLDATA_ABI')
    expect(getErrorFingerprint(kyberErr.message)).toBe('KyberUnsupportedCalldataAbi')

    expect(kyberErr.extra).toEqual({
      kyberErrorCode: 'UNSUPPORTED_CALLDATA_ABI',
      chain: GqlChainValues.Monad,
      routerAddress: KYBER_META_AGGREGATION_ROUTER_V2,
      selector: '0xdeadbeef',
    })
  })

  it('fails closed with UNTRUSTED_ROUTER and BetterStack fingerprint on unrecognized routers', () => {
    let thrown: unknown

    try {
      verifyKyberBuiltRoute({
        chain: GqlChainValues.Base,
        built: makeBuilt({ routerAddress: attacker }),
        expectedTokenIn: usdc,
        expectedTokenOut: weth,
        expectedAmountIn: 1_000_000n,
        expectedTransactionValue: 0n,
        expectedRecipient: user,
        slippagePercent: '0.5',
      })
    } catch (err) {
      thrown = err
    }

    expect(thrown).toBeInstanceOf(KyberApiError)
    const kyberErr = thrown as KyberApiError
    expect(kyberErr.code).toBe('UNTRUSTED_ROUTER')
    expect(getErrorFingerprint(kyberErr.message)).toBe('KyberUntrustedRouter')

    expect(kyberErr.extra).toEqual({
      kyberErrorCode: 'UNTRUSTED_ROUTER',
      chain: GqlChainValues.Base,
      routerAddress: attacker,
    })
  })
})

import type { AppChain } from '@repo/lib/shared/services/api/graphql-enums'
import { isSameAddress } from '@repo/lib/shared/utils/addresses'
import { Address, decodeFunctionData, zeroAddress } from 'viem'
import {
  assertAllowedKyberRouter,
  KYBER_AGGREGATION_ROUTER_V3,
  KYBER_META_AGGREGATION_ROUTER_V2,
  KYBER_NATIVE_ADDRESS,
  KyberApiError,
  KyberBuiltRoute,
} from './kyber.api'
import { subtractSlippage } from './zap.helpers'

const SWAP_DESCRIPTION_V2_COMPONENTS = [
  { name: 'srcToken', type: 'address' },
  { name: 'dstToken', type: 'address' },
  { name: 'srcReceivers', type: 'address[]' },
  { name: 'srcAmounts', type: 'uint256[]' },
  { name: 'feeReceivers', type: 'address[]' },
  { name: 'feeAmounts', type: 'uint256[]' },
  { name: 'dstReceiver', type: 'address' },
  { name: 'amount', type: 'uint256' },
  { name: 'minReturnAmount', type: 'uint256' },
  { name: 'flags', type: 'uint256' },
  { name: 'permit', type: 'bytes' },
] as const

const SWAP_EXECUTION_PARAMS_COMPONENTS = [
  { name: 'callTarget', type: 'address' },
  { name: 'approveTarget', type: 'address' },
  { name: 'targetData', type: 'bytes' },
  { name: 'desc', type: 'tuple', components: SWAP_DESCRIPTION_V2_COMPONENTS },
  { name: 'clientData', type: 'bytes' },
] as const

/**
 * Verified swap entrypoints from deployed MetaAggregationRouterV2 (0x6131...37b5).
 */
export const META_AGGREGATION_ROUTER_V2_ABI = [
  {
    name: 'swap',
    type: 'function',
    stateMutability: 'payable',
    inputs: [{ name: 'execution', type: 'tuple', components: SWAP_EXECUTION_PARAMS_COMPONENTS }],
    outputs: [
      { name: 'returnAmount', type: 'uint256' },
      { name: 'gasUsed', type: 'uint256' },
    ],
  },
  {
    name: 'swapGeneric',
    type: 'function',
    stateMutability: 'payable',
    inputs: [{ name: 'execution', type: 'tuple', components: SWAP_EXECUTION_PARAMS_COMPONENTS }],
    outputs: [
      { name: 'returnAmount', type: 'uint256' },
      { name: 'gasUsed', type: 'uint256' },
    ],
  },
  {
    name: 'swapSimpleMode',
    type: 'function',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'caller', type: 'address' },
      { name: 'desc', type: 'tuple', components: SWAP_DESCRIPTION_V2_COMPONENTS },
      { name: 'executorData', type: 'bytes' },
      { name: 'clientData', type: 'bytes' },
    ],
    outputs: [
      { name: 'returnAmount', type: 'uint256' },
      { name: 'gasUsed', type: 'uint256' },
    ],
  },
] as const

/**
 * Verified swap entrypoint from deployed KSAggregationRouterV3 (0x6868...32d7).
 */
export const KS_AGGREGATION_ROUTER_V3_ABI = [
  {
    name: 'swap',
    type: 'function',
    stateMutability: 'payable',
    inputs: [
      {
        name: 'params',
        type: 'tuple',
        components: [
          { name: 'inputTokens', type: 'address[]' },
          { name: 'inputAmounts', type: 'uint256[]' },
          {
            name: 'inputData',
            type: 'tuple[]',
            components: [
              { name: 'permitData', type: 'bytes' },
              { name: 'feeRecipients', type: 'address[]' },
              { name: 'fees', type: 'uint256[]' },
              { name: 'targets', type: 'address[]' },
              { name: 'amounts', type: 'uint256[]' },
            ],
          },
          { name: 'outputTokens', type: 'address[]' },
          {
            name: 'outputData',
            type: 'tuple[]',
            components: [
              { name: 'minAmount', type: 'uint256' },
              { name: 'feeRecipients', type: 'address[]' },
              { name: 'fees', type: 'uint256[]' },
            ],
          },
          { name: 'permit2Data', type: 'bytes' },
          { name: 'executor', type: 'address' },
          { name: 'executorData', type: 'bytes' },
          { name: 'recipient', type: 'address' },
          { name: 'deadline', type: 'uint256' },
          { name: 'clientData', type: 'bytes' },
        ],
      },
    ],
    outputs: [
      { name: 'outputAmounts', type: 'uint256[]' },
      { name: 'gasUsed', type: 'uint256' },
    ],
  },
] as const

export type VerifyKyberBuiltRouteParams = {
  chain: AppChain
  built: KyberBuiltRoute
  expectedRouter?: Address
  expectedTokenIn: Address
  expectedTokenOut: Address
  expectedAmountIn: bigint
  expectedTransactionValue: bigint
  expectedRecipient: Address
  slippagePercent: string
}

export type VerifiedKyberBuiltRoute = {
  amountIn: bigint
  amountOut: bigint
  transactionValue: bigint
}

function parseNonNegativeBigInt(
  value: string | undefined,
  allowEmptyAsZero: boolean
): bigint | undefined {
  if (!value) return allowEmptyAsZero ? 0n : undefined
  if (!/^\d+$/.test(value)) return undefined
  return BigInt(value)
}

function hasZeroFees(feeReceivers: readonly Address[], feeAmounts: readonly bigint[]): boolean {
  return (
    feeReceivers.length === feeAmounts.length && feeAmounts.every(feeAmount => feeAmount === 0n)
  )
}

function extractSelector(data: string | undefined): string {
  if (typeof data === 'string' && /^0x[0-9a-fA-F]{8}/.test(data)) {
    return data.slice(0, 10).toLowerCase()
  }

  return 'invalid'
}

function createMismatchError(
  chain: AppChain,
  routerAddress: Address,
  reason: string,
  extra?: Record<string, unknown>
): KyberApiError {
  return new KyberApiError(
    'CALLDATA_MISMATCH',
    `KyberSwap calldata verification failed (${reason}) for router ${routerAddress} on ${chain}`,
    {
      extra: {
        kyberErrorCode: 'CALLDATA_MISMATCH',
        chain,
        routerAddress,
        reason,
        ...extra,
      },
    }
  )
}

function createUnsupportedAbiError(
  chain: AppChain,
  routerAddress: Address,
  selector: string,
  cause?: unknown
): KyberApiError {
  return new KyberApiError(
    'UNSUPPORTED_CALLDATA_ABI',
    `Unsupported KyberSwap router ABI for ${routerAddress} (selector ${selector}) on ${chain}`,
    {
      cause,
      extra: {
        kyberErrorCode: 'UNSUPPORTED_CALLDATA_ABI',
        chain,
        routerAddress,
        selector,
      },
    }
  )
}

function verifyRouterV2Calldata(
  params: VerifyKyberBuiltRouteParams,
  minReturnFloor: bigint,
  selector: string
): void {
  const {
    chain,
    built,
    expectedTokenIn,
    expectedTokenOut,
    expectedAmountIn,
    expectedTransactionValue,
    expectedRecipient,
  } = params

  let decoded: ReturnType<typeof decodeFunctionData<typeof META_AGGREGATION_ROUTER_V2_ABI>>

  try {
    decoded = decodeFunctionData({
      abi: META_AGGREGATION_ROUTER_V2_ABI,
      data: built.data,
    })
  } catch (error) {
    throw createUnsupportedAbiError(chain, built.routerAddress, selector, error)
  }

  const desc = decoded.functionName === 'swapSimpleMode' ? decoded.args[1] : decoded.args[0].desc

  if (decoded.functionName === 'swapSimpleMode' && expectedTransactionValue > 0n) {
    throw createMismatchError(
      chain,
      built.routerAddress,
      'swapSimpleMode cannot carry native value'
    )
  }

  if (!isSameAddress(desc.srcToken, expectedTokenIn)) {
    throw createMismatchError(chain, built.routerAddress, 'srcToken mismatch', {
      expectedTokenIn,
      decodedSrcToken: desc.srcToken,
    })
  }

  if (!isSameAddress(desc.dstToken, expectedTokenOut)) {
    throw createMismatchError(chain, built.routerAddress, 'dstToken mismatch', {
      expectedTokenOut,
      decodedDstToken: desc.dstToken,
    })
  }

  // MetaAggregationRouterV2 resolves dstReceiver == address(0) to msg.sender
  if (
    !isSameAddress(desc.dstReceiver, expectedRecipient) &&
    !isSameAddress(desc.dstReceiver, zeroAddress)
  ) {
    throw createMismatchError(chain, built.routerAddress, 'dstReceiver mismatch', {
      expectedRecipient,
      decodedDstReceiver: desc.dstReceiver,
    })
  }

  if (desc.amount !== expectedAmountIn) {
    throw createMismatchError(chain, built.routerAddress, 'decoded amount mismatch', {
      expectedAmountIn: expectedAmountIn.toString(),
      decodedAmount: desc.amount.toString(),
    })
  }

  if (!hasZeroFees(desc.feeReceivers, desc.feeAmounts)) {
    throw createMismatchError(chain, built.routerAddress, 'unexpected fee in calldata')
  }

  if (desc.minReturnAmount <= 0n || desc.minReturnAmount < minReturnFloor) {
    throw createMismatchError(chain, built.routerAddress, 'minReturnAmount below slippage floor', {
      minReturnFloor: minReturnFloor.toString(),
      decodedMinReturnAmount: desc.minReturnAmount.toString(),
    })
  }
}

function verifyRouterV3Calldata(
  params: VerifyKyberBuiltRouteParams,
  minReturnFloor: bigint,
  selector: string
): void {
  const { chain, built, expectedTokenIn, expectedTokenOut, expectedAmountIn, expectedRecipient } =
    params

  let decoded: ReturnType<typeof decodeFunctionData<typeof KS_AGGREGATION_ROUTER_V3_ABI>>

  try {
    decoded = decodeFunctionData({
      abi: KS_AGGREGATION_ROUTER_V3_ABI,
      data: built.data,
    })
  } catch (error) {
    throw createUnsupportedAbiError(chain, built.routerAddress, selector, error)
  }

  const swapParams = decoded.args[0]

  if (
    swapParams.inputTokens.length !== 1 ||
    swapParams.inputAmounts.length !== 1 ||
    swapParams.inputData.length !== 1 ||
    swapParams.outputTokens.length !== 1 ||
    swapParams.outputData.length !== 1
  ) {
    throw createMismatchError(chain, built.routerAddress, 'unexpected multi-asset V3 swap payload')
  }

  const inputToken = swapParams.inputTokens[0]!
  const inputAmount = swapParams.inputAmounts[0]!
  const inputData = swapParams.inputData[0]!
  const outputToken = swapParams.outputTokens[0]!
  const outputData = swapParams.outputData[0]!

  const isExpectedNativeIn = isSameAddress(expectedTokenIn, KYBER_NATIVE_ADDRESS)

  // V3 TokenHelper.isNative treats both 0xEeee...EEeE and address(0) as native ETH
  const isValidInputToken = isExpectedNativeIn
    ? isSameAddress(inputToken, KYBER_NATIVE_ADDRESS) || isSameAddress(inputToken, zeroAddress)
    : isSameAddress(inputToken, expectedTokenIn)

  if (!isValidInputToken) {
    throw createMismatchError(chain, built.routerAddress, 'inputToken mismatch', {
      expectedTokenIn,
      decodedInputToken: inputToken,
    })
  }

  if (inputAmount !== expectedAmountIn) {
    throw createMismatchError(chain, built.routerAddress, 'decoded inputAmount mismatch', {
      expectedAmountIn: expectedAmountIn.toString(),
      decodedInputAmount: inputAmount.toString(),
    })
  }

  if (!hasZeroFees(inputData.feeRecipients, inputData.fees)) {
    throw createMismatchError(chain, built.routerAddress, 'unexpected input fee in calldata')
  }

  if (!isSameAddress(outputToken, expectedTokenOut)) {
    throw createMismatchError(chain, built.routerAddress, 'outputToken mismatch', {
      expectedTokenOut,
      decodedOutputToken: outputToken,
    })
  }

  if (!hasZeroFees(outputData.feeRecipients, outputData.fees)) {
    throw createMismatchError(chain, built.routerAddress, 'unexpected output fee in calldata')
  }

  if (outputData.minAmount <= 0n || outputData.minAmount < minReturnFloor) {
    throw createMismatchError(chain, built.routerAddress, 'minAmount below slippage floor', {
      minReturnFloor: minReturnFloor.toString(),
      decodedMinAmount: outputData.minAmount.toString(),
    })
  }

  // KSAggregationRouterV3 transfers directly to params.recipient without zeroAddress fallback
  if (!isSameAddress(swapParams.recipient, expectedRecipient)) {
    throw createMismatchError(chain, built.routerAddress, 'recipient mismatch', {
      expectedRecipient,
      decodedRecipient: swapParams.recipient,
    })
  }
}

/**
 * Verifies a KyberSwap POST /route/build response against the quoted leg parameters:
 * - Router is allowlisted and matches the quoted router.
 * - Top-level `amountIn` and `transactionValue` match the exact leg split & native ETH expectation.
 * - Encoded router calldata decodes cleanly against a verified router ABI and matches
 *   srcToken, dstToken, amount, recipient, zero fees, and minReturnAmount slippage floor.
 *
 * Fails closed with `UNSUPPORTED_CALLDATA_ABI` on unrecognized routers or selectors so BetterStack
 * alerts immediately when KyberSwap rolls out a new router ABI.
 */
export function verifyKyberBuiltRoute(
  params: VerifyKyberBuiltRouteParams
): VerifiedKyberBuiltRoute {
  const {
    chain,
    built,
    expectedRouter,
    expectedAmountIn,
    expectedTransactionValue,
    slippagePercent,
  } = params

  const routerAddress = assertAllowedKyberRouter(built.routerAddress, chain)

  if (expectedRouter && !isSameAddress(routerAddress, expectedRouter)) {
    throw createMismatchError(chain, routerAddress, 'router address mismatch', {
      expectedRouter,
      builtRouter: routerAddress,
    })
  }

  const amountIn = parseNonNegativeBigInt(built.amountIn, false)

  if (amountIn === undefined || amountIn !== expectedAmountIn) {
    throw createMismatchError(chain, routerAddress, 'amountIn mismatch', {
      expectedAmountIn: expectedAmountIn.toString(),
      builtAmountIn: built.amountIn,
    })
  }

  const amountOut = parseNonNegativeBigInt(built.amountOut, false)

  if (amountOut === undefined || amountOut <= 0n) {
    throw createMismatchError(chain, routerAddress, 'invalid amountOut', {
      builtAmountOut: built.amountOut,
    })
  }

  const transactionValue = parseNonNegativeBigInt(built.transactionValue, true)

  if (transactionValue === undefined || transactionValue !== expectedTransactionValue) {
    throw createMismatchError(chain, routerAddress, 'transactionValue mismatch', {
      expectedTransactionValue: expectedTransactionValue.toString(),
      builtTransactionValue: built.transactionValue,
    })
  }

  const selector = extractSelector(built.data)

  if (selector === 'invalid' || !/^0x[0-9a-fA-F]{8,}$/.test(built.data) || built.data.length % 2) {
    throw createUnsupportedAbiError(chain, routerAddress, selector)
  }

  const expectedMinAmountOut = subtractSlippage(amountOut, slippagePercent)

  const minReturnFloor =
    expectedMinAmountOut > 1n ? expectedMinAmountOut - 1n : expectedMinAmountOut

  if (isSameAddress(routerAddress, KYBER_META_AGGREGATION_ROUTER_V2)) {
    verifyRouterV2Calldata(params, minReturnFloor, selector)
  } else if (isSameAddress(routerAddress, KYBER_AGGREGATION_ROUTER_V3)) {
    verifyRouterV3Calldata(params, minReturnFloor, selector)
  } else {
    throw createUnsupportedAbiError(chain, routerAddress, selector)
  }

  return {
    amountIn,
    amountOut,
    transactionValue,
  }
}

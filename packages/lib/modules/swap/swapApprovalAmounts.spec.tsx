import { renderHook } from '@testing-library/react'
import {
  ExactInQueryOutput,
  ExactOutQueryOutput,
  Slippage,
  Swap,
  SwapKind,
  Token,
  TokenAmount,
  frontierRouterAbiExtended,
} from '@frontier-fi/sdk'
import { GqlChainValues, GqlSorSwapTypeValues } from '@repo/lib/shared/services/api/graphql-enums'
import { decodeFunctionData } from 'viem'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiToken } from '../tokens/token.types'
import { SwapHandler } from './handlers/Swap.handler'
import { SwapSimulationQueryResult } from './queries/useSimulateSwapQuery'
import { OSwapAction, SdkSimulateSwapResponse, SwapState } from './swap.types'
import { useSwapSteps } from './useSwapSteps'

const mockState = vi.hoisted(() => ({
  allowance: 100n,
  shouldUseSignatures: true,
  tokenInAddress: '0x1111111111111111111111111111111111111111' as const,
}))

vi.mock('../user/settings/UserSettingsProvider', () => ({
  useUserSettings: () => ({ slippage: '10', shouldUseSignatures: mockState.shouldUseSignatures }),
}))

vi.mock('../web3/UserAccountProvider', () => ({
  useUserAccount: () => ({
    userAddress: '0x4444444444444444444444444444444444444444',
    isConnected: true,
  }),
}))

vi.mock('../web3/wallets/useContractWallet', () => ({
  useContractWallet: () => ({ isContractWallet: false, isLoading: false, isError: false }),
}))

vi.mock('../transactions/transaction-steps/tx-batch.hooks', () => ({
  useShouldBatchTransactions: () => false,
}))

vi.mock('../web3/useTokenAllowances', () => ({
  useTokenAllowances: () => ({
    allowanceFor: () => mockState.allowance,
    isAllowancesLoading: false,
    refetchAllowances: vi.fn(),
  }),
}))

vi.mock('../tokens/approvals/permit2/usePermit2Allowance', () => ({
  usePermit2Allowance: () => ({
    allowanceFor: () => mockState.allowance,
    allowedAmounts: { [mockState.tokenInAddress]: mockState.allowance },
    expirations: { [mockState.tokenInAddress]: Math.floor(Date.now() / 1000) + 3600 },
    nonces: { [mockState.tokenInAddress]: 1 },
    isLoadingPermit2Allowances: false,
    refetchPermit2Allowances: vi.fn(),
  }),
}))

vi.mock('../transactions/transaction-steps/useStepsTransactionState', () => ({
  useStepsTransactionState: () => ({
    getTransaction: () => undefined,
    setTransactionFn: () => vi.fn(),
  }),
}))

vi.mock('../tokens/TokensProvider', () => ({
  useTokens: () => ({ getToken: () => ({ symbol: 'IN' }) }),
}))

vi.mock('../tokens/approvals/permit2/useSignPermit2', () => ({
  useSignPermit2: () => ({
    signPermit2: vi.fn(),
    signPermit2State: 'init',
    isLoading: false,
    isDisabled: false,
    buttonLabel: 'Sign permit',
    error: undefined,
  }),
}))

vi.mock('../web3/useChainSwitch', () => ({
  useChainSwitch: () => ({ shouldChangeNetwork: false, networkSwitchButtonProps: {} }),
}))

vi.mock('./useSwapStep', () => ({
  useSwapStep: () => ({ id: 'swap', stepType: 'swap', isComplete: () => false }),
}))

const chainId = 8453
const tokenIn = new Token(chainId, mockState.tokenInAddress, 0)
const tokenOut = new Token(chainId, '0x2222222222222222222222222222222222222222', 0)
const poolAddress = '0x3333333333333333333333333333333333333333'
const routerAddress = '0x5555555555555555555555555555555555555555'

function makeSwap(swapKind: SwapKind) {
  const swap = new Swap({
    chainId,
    swapKind,
    paths: [
      {
        protocolVersion: 3,
        tokens: [
          { address: tokenIn.address, decimals: 0 },
          { address: tokenOut.address, decimals: 0 },
        ],
        pools: [poolAddress],
        inputAmountRaw: 95n,
        outputAmountRaw: 50n,
      },
    ],
  })

  const queryOutput: ExactInQueryOutput | ExactOutQueryOutput =
    swapKind === SwapKind.GivenOut
      ? {
          to: routerAddress,
          swapKind: SwapKind.GivenOut,
          expectedAmountIn: TokenAmount.fromRawAmount(tokenIn, 95n),
          amountOut: TokenAmount.fromRawAmount(tokenOut, 50n),
        }
      : {
          to: routerAddress,
          swapKind: SwapKind.GivenIn,
          amountIn: TokenAmount.fromRawAmount(tokenIn, 95n),
          expectedAmountOut: TokenAmount.fromRawAmount(tokenOut, 50n),
        }

  return { swap, queryOutput }
}

function renderSwapSteps(swapKind: SwapKind) {
  const { swap, queryOutput } = makeSwap(swapKind)

  const swapType =
    swapKind === SwapKind.GivenOut ? GqlSorSwapTypeValues.ExactOut : GqlSorSwapTypeValues.ExactIn

  const swapState: SwapState = {
    selectedChain: GqlChainValues.Base,
    swapType,
    tokenIn: { address: tokenIn.address, amount: '95', scaledAmount: 95n },
    tokenOut: { address: tokenOut.address, amount: '50', scaledAmount: 50n },
  }

  const data: SdkSimulateSwapResponse = {
    swap,
    queryOutput,
    swapType,
    router: routerAddress,
    protocolVersion: 3,
    hopCount: 1,
    effectivePrice: '1',
    effectivePriceReversed: '1',
    returnAmount: '95',
  }

  const simulationQuery = { data } as unknown as SwapSimulationQueryResult
  const handler = { name: 'DefaultSwapHandler' } as SwapHandler

  return renderHook(() =>
    useSwapSteps({
      swapState,
      simulationQuery,
      handler,
      wethIsEth: false,
      swapAction: OSwapAction.SWAP,
      tokenInInfo: {
        address: tokenIn.address,
        decimals: 0,
        symbol: 'IN',
      } as ApiToken,
      tokenOutInfo: undefined,
    })
  ).result.current.steps
}

beforeEach(() => {
  mockState.allowance = 100n
  mockState.shouldUseSignatures = true
})

describe('swap approval amounts', () => {
  it('keeps the ERC-20 approval pending below the Exact Out maximum encoded by the SDK', () => {
    const { swap, queryOutput } = makeSwap(SwapKind.GivenOut)
    const tx = swap.buildCall({ queryOutput, slippage: Slippage.fromPercentage('10') })
    const decoded = decodeFunctionData({ abi: frontierRouterAbiExtended, data: tx.callData })

    expect(decoded.functionName).toBe('swapSingleTokenExactOut')
    expect(decoded.args[4]).toBe(104n)

    const steps = renderSwapSteps(SwapKind.GivenOut)
    expect(steps.find(step => step.id === tokenIn.address)?.isComplete()).toBe(false)
  })

  it('keeps the transaction-based Permit2 approval pending below the Exact Out maximum', () => {
    mockState.shouldUseSignatures = false

    const steps = renderSwapSteps(SwapKind.GivenOut)

    expect(steps.find(step => step.id === `${tokenIn.address}-permit2Approval`)?.isComplete()).toBe(
      false
    )
  })

  it('keeps the Permit2 signature step pending below the Exact Out maximum', () => {
    const steps = renderSwapSteps(SwapKind.GivenOut)
    expect(steps.find(step => step.id === 'sign-permit2')?.isComplete()).toBe(false)
  })

  it('accepts the exact SDK maximum for each Exact Out approval path', () => {
    mockState.allowance = 104n

    const signedSteps = renderSwapSteps(SwapKind.GivenOut)
    expect(signedSteps.find(step => step.id === tokenIn.address)?.isComplete()).toBe(true)
    expect(signedSteps.find(step => step.id === 'sign-permit2')?.isComplete()).toBe(true)

    mockState.shouldUseSignatures = false
    const transactionSteps = renderSwapSteps(SwapKind.GivenOut)

    expect(
      transactionSteps.find(step => step.id === `${tokenIn.address}-permit2Approval`)?.isComplete()
    ).toBe(true)
  })

  it('keeps Exact In approvals at the specified input amount', () => {
    const { swap, queryOutput } = makeSwap(SwapKind.GivenIn)
    const tx = swap.buildCall({ queryOutput, slippage: Slippage.fromPercentage('10') })
    const decoded = decodeFunctionData({ abi: frontierRouterAbiExtended, data: tx.callData })

    expect(decoded.functionName).toBe('swapSingleTokenExactIn')
    expect(decoded.args[3]).toBe(95n)

    const steps = renderSwapSteps(SwapKind.GivenIn)
    expect(steps.find(step => step.id === tokenIn.address)?.isComplete()).toBe(true)
    expect(steps.find(step => step.id === 'sign-permit2')?.isComplete()).toBe(true)

    mockState.shouldUseSignatures = false
    const transactionSteps = renderSwapSteps(SwapKind.GivenIn)

    expect(
      transactionSteps.find(step => step.id === `${tokenIn.address}-permit2Approval`)?.isComplete()
    ).toBe(true)
  })
})

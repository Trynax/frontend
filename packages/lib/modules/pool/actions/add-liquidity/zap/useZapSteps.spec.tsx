import { renderHook } from '@testing-library/react'
import { GqlChainValues } from '@repo/lib/shared/services/api/graphql-enums'
import { Address, parseUnits } from 'viem'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TransactionStep } from '@repo/lib/modules/transactions/transaction-steps/lib'
import { AddLiquidityHandler } from '../handlers/AddLiquidity.handler'
import { DEFAULT_KYBER_ALLOWED_ROUTERS } from './kyber.api'
import { useZapSteps } from './useZapSteps'
import { ZapQuote } from './zap.types'

const user = '0x1111111111111111111111111111111111111111' as Address
const usdc = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48' as Address
const weth = '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2' as Address
const kyberRouter = DEFAULT_KYBER_ALLOWED_ROUTERS[0]!

const mockState = {
  isBatchSubmitting: false,
  maxBatchCalls: undefined as number | undefined,
  swapApprovalCalls: [] as any[],
  depositApprovalCalls: [] as any[],
}

vi.mock('@chakra-ui/react', async () => {
  const actual = await vi.importActual<typeof import('@chakra-ui/react')>('@chakra-ui/react')
  return { ...actual, useToast: () => vi.fn() }
})

vi.mock('@repo/lib/modules/pool/PoolProvider', () => ({
  usePool: () => ({
    pool: {
      id: '0xpool',
      address: '0xpool',
      chain: GqlChainValues.Mainnet,
      protocolVersion: 3,
      tags: [],
      poolTokens: [],
    },
    chain: GqlChainValues.Mainnet,
  }),
}))

vi.mock('@repo/lib/modules/web3/UserAccountProvider', () => ({
  useUserAccount: () => ({ userAddress: user, isConnected: true }),
}))

vi.mock('@repo/lib/modules/tokens/TokenBalancesProvider', () => ({
  useTokenBalances: () => ({ refetchBalances: vi.fn() }),
}))

vi.mock('@repo/lib/modules/transactions/transaction-steps/TransactionStateProvider', () => ({
  useTransactionState: () => ({
    isBatchSubmitting: mockState.isBatchSubmitting,
    isOnSuccessCalled: () => false,
    updateOnSuccessCalled: vi.fn(),
    setOnSuccessCalled: vi.fn(),
  }),
}))

vi.mock('../queries/useAddLiquiditySimulationQuery', () => ({
  useAddLiquiditySimulationQuery: () => ({
    data: { to: '0xrouter', bptOut: { amount: 100n, token: { decimals: 18 } } },
    isLoading: false,
    isError: false,
  }),
}))

vi.mock('../useAddLiquidityStep', () => ({
  useAddLiquidityStep: () =>
    ({
      id: 'add-liquidity',
      stepType: 'addLiquidity',
      labels: { init: 'Add liquidity', title: 'Add liquidity', tooltip: 'Add' },
      isComplete: () => false,
      renderAction: () => null,
      batchableTxCall: { to: '0xrouter' as Address, data: '0xadd1' },
    }) satisfies TransactionStep,
}))

vi.mock('@repo/lib/modules/tokens/approvals/useTokenApprovalSteps', () => ({
  useTokenApprovalSteps: (params: any) => {
    if (params.actionType === 'Swapping') mockState.swapApprovalCalls.push(params)
    if (params.actionType === 'AddLiquidity') mockState.depositApprovalCalls.push(params)
    if (!params.enabled) return { isLoading: false, steps: [] }

    return {
      isLoading: false,
      steps: params.approvalAmounts.map(
        (a: any) =>
          ({
            id: a.address,
            stepType: 'tokenApproval',
            labels: {
              init: `Approve ${a.symbol}`,
              title: `Approve ${a.symbol}`,
              tooltip: 'Approve',
            },
            isComplete: () => false,
            renderAction: () => null,
            batchableTxCall: { to: a.address, data: '0x095ea7b3' },
          }) satisfies TransactionStep
      ),
    }
  },
}))

vi.mock('@repo/lib/modules/tokens/approvals/permit2/usePermit2ApprovalSteps', () => ({
  usePermit2ApprovalSteps: (params: any) => {
    if (!params.enabled) return { isLoading: false, steps: [] }

    return {
      isLoading: false,
      steps: params.approvalAmounts.map(
        (a: any) =>
          ({
            id: `${a.address}-permit2Approval`,
            stepType: 'tokenApproval',
            labels: {
              init: `Permit2 ${a.symbol}`,
              title: `Permit2 ${a.symbol}`,
              tooltip: 'Permit2',
            },
            isComplete: () => false,
            renderAction: () => null,
            batchableTxCall: { to: '0xpermit2' as Address, data: '0x87517c45' },
          }) satisfies TransactionStep
      ),
    }
  },
}))

vi.mock('./useZapMaxBatchCalls', () => ({
  useZapMaxBatchCalls: () => [mockState.maxBatchCalls, vi.fn(), vi.fn()] as const,
}))

function buildExecuteQuote(mode: 'preview' | 'execute' = 'execute'): ZapQuote {
  return {
    mode,
    tokenInAddress: usdc,
    amountInRaw: parseUnits('1000', 6),
    swapAmountInRaw: parseUnits('500', 6),
    swapRouter: kyberRouter,
    isNativeIn: false,
    usesNativeDirectDeposit: false,
    legs: [
      {
        tokenAddress: usdc,
        symbol: 'USDC',
        decimals: 6,
        proportionalAmount: 2000,
        isDirect: true,
        amountInRaw: parseUnits('500', 6),
        expectedAmountOutRaw: parseUnits('500', 6),
        minAmountOutRaw: parseUnits('500', 6),
      },
      {
        tokenAddress: weth,
        symbol: 'WETH',
        decimals: 18,
        proportionalAmount: 1,
        isDirect: false,
        amountInRaw: parseUnits('500', 6),
        expectedAmountOutRaw: parseUnits('0.25', 18),
        minAmountOutRaw: parseUnits('0.24875', 18),
        kyberSwap: mode === 'execute' ? { to: kyberRouter, data: '0x1234', value: 0n } : undefined,
      },
    ],
  }
}

const dummyHandler = {} as AddLiquidityHandler

describe('useZapSteps', () => {
  beforeEach(() => {
    mockState.isBatchSubmitting = false
    mockState.maxBatchCalls = undefined
    mockState.swapApprovalCalls = []
    mockState.depositApprovalCalls = []
  })

  it('returns empty steps when canExecute is false (strict teaser-only guard for non-batching EOAs)', () => {
    const { result } = renderHook(() =>
      useZapSteps({
        quote: buildExecuteQuote('execute'),
        tokenInAddress: usdc,
        tokenInSymbol: 'USDC',
        canExecute: false,
        handler: dummyHandler,
        slippage: '0.5',
      })
    )

    expect(result.current.transactionSteps.steps).toEqual([])
    expect(result.current.batchCount).toBe(0)
  })

  it('returns empty steps while quote is still in preview mode', () => {
    const { result } = renderHook(() =>
      useZapSteps({
        quote: buildExecuteQuote('preview'),
        tokenInAddress: usdc,
        tokenInSymbol: 'USDC',
        canExecute: true,
        handler: dummyHandler,
        slippage: '0.5',
      })
    )

    expect(result.current.transactionSteps.steps).toEqual([])
  })

  it('produces unique non-colliding step IDs for direct ERC-20 legs and uses exact approval for KyberRouter', () => {
    const { result } = renderHook(() =>
      useZapSteps({
        quote: buildExecuteQuote('execute'),
        tokenInAddress: usdc,
        tokenInSymbol: 'USDC',
        canExecute: true,
        handler: dummyHandler,
        slippage: '0.5',
      })
    )

    // Exact approval for external KyberSwap router
    const lastSwapApproval = mockState.swapApprovalCalls.at(-1)
    expect(lastSwapApproval.approveMaxBigInt).toBe(false)
    expect(lastSwapApproval.spenderAddress).toBe(kyberRouter)

    // Single atomic batch containing all steps with unique nested IDs
    expect(result.current.transactionSteps.steps).toHaveLength(1)
    const batchStep = result.current.transactionSteps.steps[0]!
    const nestedIds = (batchStep.nestedSteps ?? []).map(step => step.id)

    expect(nestedIds).toContain(`kyber-approve-${usdc}`)
    expect(nestedIds).toContain(`zap-deposit-approve-${usdc}`)
    expect(nestedIds).toContain(`zap-deposit-approve-${weth}`)
    expect(nestedIds).toContain(`kyber-swap-${weth.toLowerCase()}`)
    expect(new Set(nestedIds).size).toBe(nestedIds.length)
  })

  it('locks the quote immediately when TransactionStateContext reports isBatchSubmitting (EIP-5792 / Safe in-flight)', () => {
    mockState.isBatchSubmitting = true

    const { result } = renderHook(() =>
      useZapSteps({
        quote: buildExecuteQuote('execute'),
        tokenInAddress: usdc,
        tokenInSymbol: 'USDC',
        canExecute: true,
        handler: dummyHandler,
        slippage: '0.5',
      })
    )

    expect(result.current.isQuoteLocked).toBe(true)
  })

  it('splits into consecutive chunks under maxBatchCalls without losing direct-leg Permit2 approvals', () => {
    // 7 total calls: kyber-approve-usdc, kyber-swap-weth, zap-deposit-approve-usdc,
    // zap-deposit-approve-weth, zap-permit2-usdc, zap-permit2-weth, add-liquidity
    mockState.maxBatchCalls = 4

    const { result } = renderHook(() =>
      useZapSteps({
        quote: buildExecuteQuote('execute'),
        tokenInAddress: usdc,
        tokenInSymbol: 'USDC',
        canExecute: true,
        handler: dummyHandler,
        slippage: '0.5',
      })
    )

    expect(result.current.batchCount).toBe(2)
    expect(result.current.isBatchSizeLimited).toBe(true)
    const [batch1, batch2] = result.current.transactionSteps.steps
    expect(batch1!.nestedSteps).toHaveLength(3)
    expect(batch2!.nestedSteps).toHaveLength(2)

    const allNestedIds = [
      ...(batch1!.nestedSteps ?? []).map(s => s.id),
      ...(batch2!.nestedSteps ?? []).map(s => s.id),
    ]

    expect(allNestedIds).toContain(`kyber-approve-${usdc}`)
    expect(allNestedIds).toContain(`zap-deposit-approve-${usdc}`)
    expect(allNestedIds).toContain(`zap-permit2-${usdc}-permit2Approval`)
  })
})

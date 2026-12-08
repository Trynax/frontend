import { ChakraProvider } from '@chakra-ui/react'
import { GqlChainValues } from '@repo/lib/shared/services/api/graphql-enums'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MotionGlobalConfig } from 'motion/react'
import { ReactNode } from 'react'
import { Address, parseUnits } from 'viem'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { KYBER_META_AGGREGATION_ROUTER_V2 } from './kyber.api'
import { ZapFormTab } from './ZapFormTab'

const usdc = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48' as Address
const weth = '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2' as Address

const mockTokens = [
  {
    address: usdc,
    symbol: 'USDC',
    name: 'USD Coin',
    decimals: 6,
    chain: GqlChainValues.Mainnet,
    chainId: 1,
  },
  {
    address: weth,
    symbol: 'WETH',
    name: 'Wrapped Ether',
    decimals: 18,
    chain: GqlChainValues.Mainnet,
    chainId: 1,
  },
]

const mockZapState = {
  canExecuteAtomicZap: true,
  isUnsupportedWallet: false,
  swapPriceImpact: 0.005 as number | undefined,
  amountInUsd: 1000,
  bptOutUsd: 989.9 as number | undefined,
  bptOutValueDelta: -0.0101 as number | undefined,
  isLoadingTokenPrices: false,
}

vi.mock('@repo/lib/modules/pool/PoolProvider', () => ({
  usePool: () => ({
    chain: GqlChainValues.Mainnet,
    pool: {
      id: '0xpool',
      address: '0xpool',
      chain: GqlChainValues.Mainnet,
      protocolVersion: 3,
      poolTokens: mockTokens,
    },
  }),
}))

vi.mock('@repo/lib/modules/tokens/TokensProvider', () => ({
  useTokens: () => ({
    getTokensByChain: () => mockTokens,
    isLoadingTokenPrices: mockZapState.isLoadingTokenPrices,
  }),
}))

vi.mock('@repo/lib/modules/tokens/TokenBalancesProvider', () => ({
  TokenBalancesProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
  useTokenBalances: () => ({
    balanceFor: () => ({ formatted: '10000' }),
    isBalancesLoading: false,
  }),
}))

vi.mock('@repo/lib/modules/tokens/TokenInputsValidationProvider', () => ({
  useTokenInputsValidation: () => ({
    hasValidationError: () => false,
    resetValidationErrors: vi.fn(),
  }),
}))

vi.mock('@repo/lib/modules/user/settings/UserSettingsProvider', () => ({
  useUserSettings: () => ({ slippage: '0.5' }),
}))

vi.mock('@repo/lib/modules/pool/useGetPoolRewards', () => ({
  useGetPoolRewards: () => ({ calculatePotentialYield: () => '0' }),
}))

vi.mock('@repo/lib/shared/hooks/useCurrency', () => ({
  useCurrency: () => ({ toCurrency: (v: unknown) => `$${String(v)}` }),
}))

vi.mock('@repo/lib/modules/tokens/TokenIcon', () => ({
  TokenIcon: () => null,
}))

vi.mock('@repo/lib/modules/tokens/TokenInput/TokenInput', () => ({
  TokenInput: ({
    onChange,
    onToggleTokenClicked,
    value,
  }: {
    onChange: (e: { currentTarget: { value: string } }) => void
    onToggleTokenClicked: () => void
    value: string
  }) => (
    <div>
      <button onClick={onToggleTokenClicked} type="button">
        Select token
      </button>
      <input
        aria-label="Zap token in"
        onChange={e => onChange({ currentTarget: { value: e.target.value } })}
        value={value}
      />
    </div>
  ),
}))

vi.mock('@repo/lib/modules/tokens/TokenSelectModal/TokenSelectModal', () => ({
  TokenSelectModal: ({
    isOpen,
    onTokenSelect,
    onClose,
  }: {
    isOpen: boolean
    onTokenSelect: (token: (typeof mockTokens)[number]) => void
    onClose: () => void
  }) =>
    isOpen ? (
      <button
        onClick={() => {
          onTokenSelect(mockTokens[0]!)
          onClose()
        }}
        type="button"
      >
        Pick USDC
      </button>
    ) : null,
}))

vi.mock('../form/AddLiquidityPotentialWeeklyYield', () => ({
  AddLiquidityPotentialWeeklyYield: () => <div />,
}))

vi.mock('../form/PoolRiskAcknowledgements', () => ({
  PoolRiskAcknowledgements: ({ onChange }: { onChange: (checked: boolean) => void }) => (
    <label>
      <input
        aria-label="Accept pool risks"
        onChange={e => onChange(e.target.checked)}
        type="checkbox"
      />
      Accept pool risks
    </label>
  ),
}))

vi.mock('@repo/lib/shared/components/containers/FadeInOnView', () => ({
  default: ({ children }: { children: ReactNode }) => <>{children}</>,
}))

vi.mock('./ZapModal', () => ({
  ZapModal: () => <div data-testid="zap-modal" />,
}))

vi.mock('./useZap', () => ({
  useZap: ({
    tokenIn,
    humanAmountIn,
  }: {
    tokenIn?: { address: Address }
    humanAmountIn: string
  }) => {
    const hasQuote = !!tokenIn && Number(humanAmountIn) > 0

    return {
      capability: {
        isConnected: true,
        isLoadingCapabilities: false,
        isBundlingDisabledByUser: false,
        isUnsupportedWallet: mockZapState.isUnsupportedWallet,
        canExecuteAtomicZap: mockZapState.canExecuteAtomicZap,
        enableTxBundling: vi.fn(),
      },
      quoteQuery: {
        isLoading: false,
        isFetching: false,
        isError: false,
        error: null,
      },
      quote: hasQuote
        ? {
            mode: 'preview',
            tokenInAddress: tokenIn.address,
            amountInRaw: parseUnits(humanAmountIn, 6),
            swapAmountInRaw: parseUnits('500', 6),
            swapRouter: KYBER_META_AGGREGATION_ROUTER_V2,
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
              },
            ],
          }
        : undefined,
      addSimulationQuery: {
        isLoading: false,
        isError: false,
        data: hasQuote ? { bptOut: { amount: parseUnits('10', 18) } } : undefined,
      },
      addAmountsRaw: [parseUnits('500', 6), parseUnits('0.24875', 18)],
      amountInUsd: hasQuote ? mockZapState.amountInUsd : 0,
      bptOutHuman: hasQuote ? '10' : undefined,
      bptOutUsd: hasQuote ? mockZapState.bptOutUsd : undefined,
      bptOutValueDelta: hasQuote ? mockZapState.bptOutValueDelta : undefined,
      swapPriceImpact: hasQuote ? mockZapState.swapPriceImpact : undefined,
      isSwapConfirmedBeforeAdd: false,
      isZapComplete: false,
    }
  },
}))

function renderZapTab() {
  render(
    <ChakraProvider>
      <ZapFormTab />
    </ChakraProvider>
  )
}

function selectUsdcAndEnterAmount(amount = '1000') {
  fireEvent.click(screen.getByRole('button', { name: 'Select token' }))
  fireEvent.click(screen.getByRole('button', { name: 'Pick USDC' }))
  fireEvent.change(screen.getByLabelText('Zap token in'), { target: { value: amount } })
}

describe('ZapFormTab price impact gating', () => {
  beforeAll(() => {
    MotionGlobalConfig.skipAnimations = true
  })

  afterAll(() => {
    MotionGlobalConfig.skipAnimations = false
  })

  beforeEach(() => {
    mockZapState.canExecuteAtomicZap = true
    mockZapState.isUnsupportedWallet = false
    mockZapState.swapPriceImpact = 0.005
    mockZapState.amountInUsd = 1000
    mockZapState.bptOutUsd = 989.9
    mockZapState.bptOutValueDelta = -0.0101
    mockZapState.isLoadingTokenPrices = false
  })

  it('allows proceeding without high-impact acceptance when swap loss is low and displays LP value % delta', async () => {
    renderZapTab()
    selectUsdcAndEnterAmount('1000')

    await waitFor(() => {
      expect(screen.getByLabelText('Accept pool risks')).toBeInTheDocument()
    })

    expect(screen.getByText('-1.01%')).toBeInTheDocument()
    expect(screen.queryByText(/Acknowledge potential loss to continue/i)).not.toBeInTheDocument()

    fireEvent.click(screen.getByLabelText('Accept pool risks'))
    expect(screen.getByRole('button', { name: 'Next' })).not.toBeDisabled()
  })

  it('gates Next on high price impact (5% - 10%) until explicitly accepted', async () => {
    mockZapState.swapPriceImpact = 0.07
    renderZapTab()
    selectUsdcAndEnterAmount('1000')

    await waitFor(() => {
      expect(screen.getByText(/Potential ‘Zap’ loss is high/i)).toBeInTheDocument()
    })

    // Next and pool risk acknowledgements stay blocked until high loss is accepted
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled()
    expect(screen.queryByLabelText('Accept pool risks')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /I accept high potential losses/i }))

    await waitFor(() => {
      expect(screen.getByLabelText('Accept pool risks')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByLabelText('Accept pool risks'))
    expect(screen.getByRole('button', { name: 'Next' })).not.toBeDisabled()
  })

  it('displays Unknown and requires modal confirmation when any token lacks a USD price', async () => {
    mockZapState.swapPriceImpact = undefined
    mockZapState.amountInUsd = 0
    renderZapTab()
    selectUsdcAndEnterAmount('1000')

    await waitFor(() => {
      expect(screen.getByText('Unknown potential losses')).toBeInTheDocument()
    })

    expect(screen.getAllByText('Unknown').length).toBeGreaterThan(0)
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: /I accept unknown potential losses/i }))

    const input = await screen.findByPlaceholderText('rekt risk')
    fireEvent.change(input, { target: { value: 'rekt risk' } })

    const acceptRiskBtn = screen.getByRole('button', { name: 'I accept the risk' })

    await waitFor(() => {
      expect(acceptRiskBtn).not.toBeDisabled()
    })

    fireEvent.click(acceptRiskBtn)

    await waitFor(() => {
      expect(screen.getByLabelText('Accept pool risks')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByLabelText('Accept pool risks'))
    expect(screen.getByRole('button', { name: 'Next' })).not.toBeDisabled()
  })

  it('keeps Zap strictly disabled and hides pool risks for non-batching EOAs even after high/unknown warning', async () => {
    mockZapState.canExecuteAtomicZap = false
    mockZapState.isUnsupportedWallet = true
    mockZapState.swapPriceImpact = 0.08
    renderZapTab()
    selectUsdcAndEnterAmount('1000')

    await waitFor(() => {
      expect(screen.getByText(/Potential ‘Zap’ loss is high/i)).toBeInTheDocument()
    })

    fireEvent.click(screen.getByRole('button', { name: /I accept high potential losses/i }))

    expect(screen.queryByLabelText('Accept pool risks')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled()
  })
})

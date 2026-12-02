import { render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PROJECT_CONFIG } from '@repo/lib/config/getProjectConfig'
import { GqlChainValues } from '@repo/lib/shared/services/api/graphql-enums'

const getTokensByChainMock = vi.fn(() => [])

vi.mock('@repo/lib/modules/tokens/TokensProvider', () => ({
  useTokens: () => ({
    getTokensByChain: getTokensByChainMock,
    isLoadingTokens: false,
  }),
}))

vi.mock('@repo/lib/modules/transactions/transaction-steps/TransactionStateProvider', () => ({
  TransactionStateProvider: ({ children }: { children: React.ReactNode }) => children,
}))

vi.mock('../tokens/approvals/permit2/Permit2SignatureProvider', () => ({
  Permit2SignatureProvider: ({ children }: { children: React.ReactNode }) => children,
}))

vi.mock('@repo/lib/modules/relayer/RelayerSignatureProvider', () => ({
  RelayerSignatureProvider: ({ children }: { children: React.ReactNode }) => children,
}))

vi.mock('@repo/lib/modules/tokens/TokenInputsValidationProvider', () => ({
  TokenInputsValidationProvider: ({ children }: { children: React.ReactNode }) => children,
}))

vi.mock('@repo/lib/modules/tokens/TokenBalancesProvider', () => ({
  TokenBalancesProvider: ({ children }: { children: React.ReactNode }) => children,
}))

vi.mock('@repo/lib/modules/price-impact/PriceImpactProvider', () => ({
  PriceImpactProvider: ({ children }: { children: React.ReactNode }) => children,
}))

vi.mock('@repo/lib/modules/swap/SwapProvider', () => ({
  SwapProvider: ({ children }: { children: React.ReactNode }) => children,
}))

import SwapLayout from './SwapLayout'

describe('SwapLayout chain fallback', () => {
  afterEach(() => {
    vi.clearAllMocks()
  })

  it('falls back to defaultNetwork instead of throwing for invalid or unsupported chain slugs', () => {
    for (const badChain of ['<script>', 'invalid', 'arbitrum', 'toString']) {
      expect(() =>
        render(
          <SwapLayout props={{ pathParams: { chain: badChain } }}>
            <div>swap-child</div>
          </SwapLayout>
        )
      ).not.toThrow()

      expect(getTokensByChainMock).toHaveBeenLastCalledWith(PROJECT_CONFIG.defaultNetwork)
    }
  })

  it('resolves supported chain slugs directly', () => {
    render(
      <SwapLayout props={{ pathParams: { chain: 'base' } }}>
        <div>swap-child</div>
      </SwapLayout>
    )

    expect(getTokensByChainMock).toHaveBeenCalledWith(GqlChainValues.Base)
  })
})

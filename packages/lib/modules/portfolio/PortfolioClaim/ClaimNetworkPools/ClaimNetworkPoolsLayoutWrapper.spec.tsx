import { render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const notFoundMock = vi.fn(() => {
  throw new Error('NEXT_NOT_FOUND')
})

const useParamsMock = vi.fn<() => { chain?: string }>(() => ({ chain: 'ethereum' }))

vi.mock('next/navigation', () => ({
  notFound: () => notFoundMock(),
  useParams: () => useParamsMock(),
}))

vi.mock('@repo/lib/shared/hooks/useCurrency', () => ({
  useCurrency: () => ({ toCurrency: (v: unknown) => String(v) }),
}))

vi.mock('@repo/lib/modules/portfolio/PortfolioProvider', () => ({
  usePortfolio: () => ({
    poolsByChainMap: {},
    poolRewardsMap: {},
    totalFiatClaimableBalanceByChain: {},
    isLoadingRewards: false,
    refetchClaimPoolData: vi.fn(),
  }),
}))

vi.mock('@repo/lib/modules/relayer/RelayerSignatureProvider', () => ({
  RelayerSignatureProvider: ({ children }: { children: React.ReactNode }) => children,
}))

vi.mock(
  '@repo/lib/modules/portfolio/PortfolioClaim/ClaimNetworkPools/ClaimNetworkPoolsLayout',
  () => ({
    ClaimNetworkPoolsLayout: ({ children }: { children: React.ReactNode }) => children,
  })
)

import ClaimNetworkPoolsLayoutWrapper from './ClaimNetworkPoolsLayoutWrapper'

describe('ClaimNetworkPoolsLayoutWrapper invalid chain handling', () => {
  afterEach(() => {
    vi.clearAllMocks()
  })

  it('calls notFound() instead of throwing getChainSlug on invalid or unsupported chains', () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    for (const badChain of ['<script>', 'invalid', 'arbitrum', 'toString']) {
      notFoundMock.mockClear()
      useParamsMock.mockReturnValue({ chain: badChain })

      expect(() => render(<ClaimNetworkPoolsLayoutWrapper />)).toThrow('NEXT_NOT_FOUND')
      expect(notFoundMock).toHaveBeenCalled()
    }

    consoleErrorSpy.mockRestore()
  })
})

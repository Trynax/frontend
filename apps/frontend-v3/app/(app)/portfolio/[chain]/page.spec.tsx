import { afterEach, describe, expect, it, vi } from 'vitest'

const notFoundMock = vi.fn(() => {
  throw new Error('NEXT_NOT_FOUND')
})

vi.mock('next/navigation', () => ({
  notFound: () => notFoundMock(),
}))

vi.mock('@repo/lib/modules/transactions/transaction-steps/TransactionStateProvider', () => ({
  TransactionStateProvider: ({ children }: { children: React.ReactNode }) => children,
}))

vi.mock(
  '@repo/lib/modules/portfolio/PortfolioClaim/ClaimNetworkPools/ClaimNetworkPoolsLayoutWrapper',
  () => ({
    default: () => null,
  })
)

import NetworkClaim from './page'

describe('/portfolio/[chain] page chain validation', () => {
  afterEach(() => {
    vi.clearAllMocks()
  })

  it('calls notFound() for invalid scanner or unsupported legacy chain slugs', async () => {
    const invalidChains = ['<script>', '%3C', 'invalid', 'toString', 'arbitrum', 'polygon']

    for (const chain of invalidChains) {
      await expect(
        NetworkClaim({
          params: Promise.resolve({ chain }),
        })
      ).rejects.toThrow('NEXT_NOT_FOUND')
    }

    expect(notFoundMock).toHaveBeenCalledTimes(invalidChains.length)
  })

  it('renders without calling notFound() for supported chain slugs', async () => {
    for (const chain of ['ethereum', 'base', 'monad', 'sepolia']) {
      const result = await NetworkClaim({
        params: Promise.resolve({ chain }),
      })

      expect(result).toBeDefined()
    }

    expect(notFoundMock).not.toHaveBeenCalled()
  })
})

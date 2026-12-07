import { afterEach, describe, expect, it, vi } from 'vitest'

const notFoundMock = vi.fn(() => {
  throw new Error('NEXT_NOT_FOUND')
})

vi.mock('next/navigation', () => ({
  notFound: () => notFoundMock(),
}))

vi.mock('@repo/lib/modules/swap/SwapLayout', () => ({
  default: ({ children }: { children: React.ReactNode }) => children,
}))

vi.mock('@repo/lib/shared/components/containers/DefaultPageContainer', () => ({
  DefaultPageContainer: ({ children }: { children: React.ReactNode }) => children,
}))

import Layout from './layout'

describe('/swap/[[...slug]] layout chain validation', () => {
  afterEach(() => {
    vi.clearAllMocks()
  })

  it('calls notFound() for invalid scanner or unsupported legacy chain slugs', async () => {
    const invalidSlugs = [
      ['<script>'],
      ['%3C'],
      ['invalid'],
      ['toString'],
      ['arbitrum'],
      ['polygon', 'USDC', 'WETH'],
    ]

    for (const slug of invalidSlugs) {
      await expect(
        Layout({
          params: Promise.resolve({ slug }),
          children: null,
        })
      ).rejects.toThrow('NEXT_NOT_FOUND')
    }

    expect(notFoundMock).toHaveBeenCalledTimes(invalidSlugs.length)
  })

  it('renders without calling notFound() for bare /swap and supported chain slugs', async () => {
    const validSlugs: (string[] | undefined)[] = [
      undefined,
      [],
      ['ethereum'],
      ['base', 'USDC', 'WETH'],
      ['monad'],
      ['sepolia'],
    ]

    for (const slug of validSlugs) {
      const result = await Layout({
        params: Promise.resolve({ slug }),
        children: null,
      })

      expect(result).toBeDefined()
    }

    expect(notFoundMock).not.toHaveBeenCalled()
  })
})

import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ChainSlug } from '@repo/lib/modules/pool/pool.utils'
import { BaseVariant } from '@repo/lib/modules/pool/pool.types'

const notFoundMock = vi.fn(() => {
  throw new Error('NEXT_NOT_FOUND')
})

const getPoolQueryMock = vi.fn()
const getApolloServerClientMock = vi.fn(() => ({}))

vi.mock('next/navigation', () => ({
  notFound: () => notFoundMock(),
}))

vi.mock('@repo/lib/shared/services/api/apollo-server.client', () => ({
  getApolloServerClient: () => getApolloServerClientMock(),
}))

vi.mock('@repo/lib/modules/pool/queries/fetchPool', () => ({
  getPoolQuery: (...args: unknown[]) => getPoolQueryMock(...args),
}))

vi.mock('@repo/lib/modules/pool/PoolProvider', () => ({
  PoolProvider: ({ children }: { children: React.ReactNode }) => children,
}))

vi.mock('@repo/lib/modules/pool/PoolDetail/PoolDetailSkeleton', () => ({
  PoolDetailSkeleton: () => null,
}))

import { generatePoolMetadata, PoolLayout } from './PoolLayout'

const INVALID_CHAIN_SLUGS = [
  '<script>',
  '<',
  '%3C',
  'invalid',
  'toString',
  'arbitrum',
  'polygon',
  'optimism',
  'gnosis',
  'avalanche',
  'hyperevm',
  'plasma',
] as unknown as ChainSlug[]

describe('PoolLayout invalid or unsupported [chain] handling', () => {
  afterEach(() => {
    vi.clearAllMocks()
  })

  it('returns empty metadata without querying the API for invalid or unsupported chain slugs', async () => {
    for (const invalidChain of INVALID_CHAIN_SLUGS) {
      const result = await generatePoolMetadata({
        chain: invalidChain,
        id: '0x123',
        variant: BaseVariant.v3,
      })

      expect(result).toEqual({ metadata: {} })
    }

    expect(getPoolQueryMock).not.toHaveBeenCalled()
    expect(getApolloServerClientMock).not.toHaveBeenCalled()
  })

  it('calls notFound() without querying the API when PoolLayout receives an invalid or unsupported chain slug', async () => {
    for (const invalidChain of INVALID_CHAIN_SLUGS) {
      await expect(
        PoolLayout({
          chain: invalidChain,
          id: '0x123',
          variant: BaseVariant.v3,
          children: null,
        })
      ).rejects.toThrow('NEXT_NOT_FOUND')
    }

    expect(notFoundMock).toHaveBeenCalledTimes(INVALID_CHAIN_SLUGS.length)
    expect(getPoolQueryMock).not.toHaveBeenCalled()
    expect(getApolloServerClientMock).not.toHaveBeenCalled()
  })

  it('queries the API when given a supported chain slug (including sepolia)', async () => {
    getPoolQueryMock.mockResolvedValue({ data: { pool: null }, error: null })

    for (const supportedChain of ['ethereum', 'base', 'monad', 'sepolia'] as ChainSlug[]) {
      const metadata = await generatePoolMetadata({
        chain: supportedChain,
        id: '0x123',
        variant: BaseVariant.v3,
      })

      expect(metadata).toEqual({ metadata: {} })
    }

    expect(getPoolQueryMock).toHaveBeenCalledTimes(4)
  })
})

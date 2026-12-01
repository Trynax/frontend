import { PropsWithChildren } from 'react'
import { QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import { Address } from 'viem'
import { GqlChainValues } from '@repo/lib/shared/services/api/graphql-enums'
import { getChainId } from '@repo/lib/config/app.config'
import { useCoingeckoTokenPrice } from './useCoingeckoTokenPrice'

const mockPriceFor = vi.fn()

vi.mock('@repo/lib/modules/tokens/TokensProvider', () => ({
  useTokens: () => ({
    priceFor: (address: string, chain: unknown) => mockPriceFor(address, chain),
  }),
}))

const monadChainId = getChainId(GqlChainValues.Monad)
const tokenAddress: Address = '0x7e4400000000000000000000000000000000A594'

function createWrapper(onQueryError: (error: Error, queryKey: readonly unknown[]) => void) {
  const queryClient = new QueryClient({
    queryCache: new QueryCache({
      onError: (error, query) => {
        onQueryError(error, query.queryKey)
      },
    }),
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  })

  return {
    queryClient,
    wrapper: function Wrapper({ children }: PropsWithChildren) {
      return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    },
  }
}

describe('useCoingeckoTokenPrice', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockPriceFor.mockReturnValue(0)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('does not trigger a TanStack Query error when CoinGecko returns {} for an unindexed token', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
      if (input === '/api/coingecko/chains') {
        return new Response(JSON.stringify([{ id: 'monad', chain_identifier: monadChainId }]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }

      return new Response(JSON.stringify({}), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    })

    const onQueryError = vi.fn()
    const { queryClient, wrapper } = createWrapper(onQueryError)

    const { result } = renderHook(
      () => useCoingeckoTokenPrice({ token: tokenAddress, network: GqlChainValues.Monad }),
      { wrapper }
    )

    await waitFor(() => {
      const state = queryClient.getQueryState([
        'unlisted-token-price',
        tokenAddress,
        GqlChainValues.Monad,
      ])

      expect(state?.fetchStatus).toBe('idle')
      expect(state?.status).not.toBe('pending')
    })

    const state = queryClient.getQueryState([
      'unlisted-token-price',
      tokenAddress,
      GqlChainValues.Monad,
    ])

    expect(state?.status).toBe('success')
    expect(state?.data).toBeNull()
    expect(onQueryError).not.toHaveBeenCalled()
    expect(result.current.cgPriceForToken).toBeUndefined()
  })

  it('returns the USD price when CoinGecko indexes the token', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
      if (input === '/api/coingecko/chains') {
        return new Response(JSON.stringify([{ id: 'monad', chain_identifier: monadChainId }]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }

      return new Response(JSON.stringify({ [tokenAddress.toLowerCase()]: { usd: 1.25 } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    })

    const onQueryError = vi.fn()
    const { wrapper } = createWrapper(onQueryError)

    const { result } = renderHook(
      () => useCoingeckoTokenPrice({ token: tokenAddress, network: GqlChainValues.Monad }),
      { wrapper }
    )

    await waitFor(() => {
      expect(result.current.cgPriceForToken).toBe(1.25)
    })

    expect(onQueryError).not.toHaveBeenCalled()
  })

  it('does not fetch CoinGecko price when token already has an API price', async () => {
    mockPriceFor.mockReturnValue(2.5)

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
      if (input === '/api/coingecko/chains') {
        return new Response(JSON.stringify([{ id: 'monad', chain_identifier: monadChainId }]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }

      throw new Error(`Unexpected fetch: ${String(input)}`)
    })

    const onQueryError = vi.fn()
    const { queryClient, wrapper } = createWrapper(onQueryError)

    const { result } = renderHook(
      () => useCoingeckoTokenPrice({ token: tokenAddress, network: GqlChainValues.Monad }),
      { wrapper }
    )

    await waitFor(() => {
      expect(queryClient.getQueryState(['coingecko-asset-platforms'])?.status).toBe('success')
    })

    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(onQueryError).not.toHaveBeenCalled()
    expect(result.current.cgPriceForToken).toBeUndefined()
  })
})

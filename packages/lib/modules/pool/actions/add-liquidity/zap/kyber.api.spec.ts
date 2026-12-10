import { GqlChainValues } from '@repo/lib/shared/services/api/graphql-enums'
import { Address } from 'viem'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  assertAllowedKyberRouter,
  buildKyberRoute,
  DEFAULT_KYBER_ALLOWED_ROUTERS,
  fetchKyberRoute,
  fetchKyberTokens,
  KYBER_CLIENT_RETRY_DEFAULT_MS,
  KYBER_PROXY_BUILD_URL,
  KYBER_PROXY_ROUTES_URL,
  KYBER_PROXY_TOKENS_URL,
  KyberApiError,
} from './kyber.api'

const tokenIn = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48' as Address
const tokenOut = '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2' as Address
const account = '0x1111111111111111111111111111111111111111' as Address
const allowedRouterV2 = DEFAULT_KYBER_ALLOWED_ROUTERS[0]!
const allowedRouterV3 = DEFAULT_KYBER_ALLOWED_ROUTERS[1]!
const attackerRouter = '0xdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef' as Address

const okRouteResponse = () =>
  new Response(
    JSON.stringify({
      code: 0,
      message: 'successfully',
      data: {
        routerAddress: allowedRouterV2,
        routeSummary: { tokenIn, amountIn: '100', tokenOut, amountOut: '50' },
      },
    }),
    { status: 200 }
  )

const okBuildResponse = () =>
  new Response(
    JSON.stringify({
      code: 0,
      message: 'successfully',
      data: {
        amountIn: '100',
        amountOut: '50',
        data: '0x1234',
        routerAddress: allowedRouterV2,
        transactionValue: '0',
      },
    }),
    { status: 200 }
  )

describe('kyber.api', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('accepts official KyberSwap routers and rejects unknown routers', () => {
    expect(assertAllowedKyberRouter(allowedRouterV2, GqlChainValues.Mainnet)).toBe(allowedRouterV2)
    expect(assertAllowedKyberRouter(allowedRouterV3, GqlChainValues.Monad)).toBe(allowedRouterV3)

    expect(() => assertAllowedKyberRouter(attackerRouter, GqlChainValues.Mainnet)).toThrow(
      KyberApiError
    )

    try {
      assertAllowedKyberRouter(attackerRouter, GqlChainValues.Base)
    } catch (err) {
      expect((err as KyberApiError).code).toBe('UNTRUSTED_ROUTER')
    }
  })

  it('calls same-origin /api/kyber/routes and /api/kyber/build forwarding chain and origin without client-id headers', async () => {
    const fetchSpy = vi
      .fn()
      .mockResolvedValueOnce(okRouteResponse())
      .mockResolvedValueOnce(okBuildResponse())

    vi.stubGlobal('fetch', fetchSpy)

    await fetchKyberRoute({
      chain: GqlChainValues.Monad,
      tokenIn,
      tokenOut,
      amountIn: 100n,
      origin: account,
    })

    const [routeUrl, routeInit] = fetchSpy.mock.calls[0]!
    expect(String(routeUrl).startsWith(`${KYBER_PROXY_ROUTES_URL}?`)).toBe(true)

    const params = new URLSearchParams(String(routeUrl).split('?')[1])
    expect(params.get('chain')).toBe('monad')
    expect(params.get('tokenIn')).toBe(tokenIn)
    expect(params.get('tokenOut')).toBe(tokenOut)
    expect(params.get('amountIn')).toBe('100')
    expect(params.get('origin')).toBe(account)
    expect((routeInit as RequestInit).headers).toEqual({})

    await buildKyberRoute({
      chain: GqlChainValues.Base,
      routeSummary: { tokenIn, amountIn: '100', tokenOut, amountOut: '50' },
      account,
      slippageBps: 50,
      deadline: 9999999999n,
      origin: account,
    })

    const [buildUrl, buildInit] = fetchSpy.mock.calls[1]!
    expect(buildUrl).toBe(KYBER_PROXY_BUILD_URL)
    expect((buildInit as RequestInit).headers).toEqual({ 'content-type': 'application/json' })

    expect(JSON.parse(String((buildInit as RequestInit).body))).toEqual({
      chain: 'base',
      routeSummary: { tokenIn, amountIn: '100', tokenOut, amountOut: '50' },
      sender: account,
      recipient: account,
      slippageTolerance: 50,
      deadline: 9999999999,
      origin: account,
    })
  })

  it('rejects untrusted routerAddress returned by GET /api/kyber/routes', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            code: 0,
            message: 'successfully',
            data: {
              routerAddress: attackerRouter,
              routeSummary: { tokenIn, amountIn: '100', tokenOut, amountOut: '50' },
            },
          }),
          { status: 200 }
        )
      )
    )

    await expect(
      fetchKyberRoute({ chain: GqlChainValues.Base, tokenIn, tokenOut, amountIn: 100n })
    ).rejects.toMatchObject({ code: 'UNTRUSTED_ROUTER' })
  })

  it('rejects untrusted routerAddress returned by POST /api/kyber/build', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            code: 0,
            message: 'successfully',
            data: {
              amountIn: '100',
              amountOut: '50',
              data: '0x1234',
              routerAddress: attackerRouter,
              transactionValue: '0',
            },
          }),
          { status: 200 }
        )
      )
    )

    await expect(
      buildKyberRoute({
        chain: GqlChainValues.Mainnet,
        routeSummary: { tokenIn, amountIn: '100', tokenOut, amountOut: '50' },
        account,
        slippageBps: 50,
        deadline: 9999999999n,
      })
    ).rejects.toMatchObject({ code: 'UNTRUSTED_ROUTER' })
  })

  it('retries 429 once using Retry-After and classifies repeated 429 as RATE_LIMITED', async () => {
    vi.useFakeTimers()

    const fetchSpy = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: 'Too many requests' }), {
          status: 429,
          headers: { 'Retry-After': '1' },
        })
      )
      .mockResolvedValueOnce(okRouteResponse())

    vi.stubGlobal('fetch', fetchSpy)

    const recovered = fetchKyberRoute({
      chain: GqlChainValues.Mainnet,
      tokenIn,
      tokenOut,
      amountIn: 100n,
    })

    await vi.advanceTimersByTimeAsync(1_000)
    await expect(recovered).resolves.toMatchObject({ routerAddress: allowedRouterV2 })
    expect(fetchSpy).toHaveBeenCalledTimes(2)

    // Repeated 429 throws RATE_LIMITED after 1 retry
    const alwaysLimited = vi.fn().mockImplementation(
      async () =>
        new Response(JSON.stringify({ code: 429, message: 'Too Many Requests' }), {
          status: 429,
        })
    )

    vi.stubGlobal('fetch', alwaysLimited)

    const pending = fetchKyberRoute({
      chain: GqlChainValues.Mainnet,
      tokenIn,
      tokenOut,
      amountIn: 100n,
    })

    const assertion = expect(pending).rejects.toMatchObject({ code: 'RATE_LIMITED' })
    await vi.advanceTimersByTimeAsync(KYBER_CLIENT_RETRY_DEFAULT_MS)
    await assertion
    expect(alwaysLimited).toHaveBeenCalledTimes(2)
  })

  it('classifies 4008/404 as NO_ROUTE and network errors as API_ERROR without misclassifying as RATE_LIMITED', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ code: 4008, message: 'route not found' }), { status: 400 })
        )
        .mockRejectedValueOnce(new TypeError('Failed to fetch'))
    )

    await expect(
      fetchKyberRoute({ chain: GqlChainValues.Mainnet, tokenIn, tokenOut, amountIn: 100n })
    ).rejects.toMatchObject({ code: 'NO_ROUTE' })

    await expect(
      fetchKyberRoute({ chain: GqlChainValues.Mainnet, tokenIn, tokenOut, amountIn: 100n })
    ).rejects.toMatchObject({ code: 'API_ERROR' })
  })

  it('aborts requests immediately without calling fetch when signal is already aborted', async () => {
    const fetchSpy = vi.fn().mockResolvedValue(okRouteResponse())
    vi.stubGlobal('fetch', fetchSpy)

    const controller = new AbortController()
    controller.abort()

    await expect(
      fetchKyberRoute({
        chain: GqlChainValues.Mainnet,
        tokenIn,
        tokenOut,
        amountIn: 100n,
        signal: controller.signal,
      })
    ).rejects.toMatchObject({ name: 'AbortError' })

    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('fetches curated KyberSwap tokens via /api/kyber/tokens and skips unsupported chains', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          tokens: [
            {
              address: tokenIn,
              symbol: 'USDC',
              name: 'USD Coin',
              decimals: 6,
              chainId: 143,
              logoURI: 'https://assets.coingecko.com/coins/images/6319/large/usdc.png',
            },
          ],
        }),
        { status: 200 }
      )
    )

    vi.stubGlobal('fetch', fetchSpy)

    const tokens = await fetchKyberTokens({ chain: GqlChainValues.Monad })

    expect(fetchSpy).toHaveBeenCalledWith(`${KYBER_PROXY_TOKENS_URL}?chain=monad`, {
      signal: undefined,
    })

    expect(tokens).toEqual([
      {
        address: tokenIn,
        symbol: 'USDC',
        name: 'USD Coin',
        decimals: 6,
        chain: GqlChainValues.Monad,
        chainId: 143,
        logoURI: 'https://assets.coingecko.com/coins/images/6319/large/usdc.png',
      },
    ])

    // Unsupported chain returns [] without calling fetch
    const unsupported = await fetchKyberTokens({ chain: GqlChainValues.Sepolia })
    expect(unsupported).toEqual([])
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })
})

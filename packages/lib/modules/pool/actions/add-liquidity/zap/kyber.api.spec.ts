import { GqlChainValues } from '@repo/lib/shared/services/api/graphql-enums'
import { Address } from 'viem'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  assertAllowedKyberRouter,
  buildKyberRoute,
  DEFAULT_KYBER_ALLOWED_ROUTERS,
  fetchKyberRoute,
  KyberApiError,
  resetKyberThrottleForTests,
} from './kyber.api'

const tokenIn = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48' as Address
const tokenOut = '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2' as Address
const account = '0x1111111111111111111111111111111111111111' as Address
const allowedRouterV2 = DEFAULT_KYBER_ALLOWED_ROUTERS[0]!
const allowedRouterV3 = DEFAULT_KYBER_ALLOWED_ROUTERS[1]!
const attackerRouter = '0xdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef' as Address

describe('kyber.api', () => {
  beforeEach(() => {
    resetKyberThrottleForTests()
  })

  afterEach(() => {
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

  it('rejects untrusted routerAddress returned by GET /routes', async () => {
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

  it('rejects untrusted routerAddress returned by POST /route/build', async () => {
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

  it('classifies 429 as RATE_LIMITED and 4008/404 as NO_ROUTE', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ code: 429, message: 'Too Many Requests' }), { status: 429 })
        )
    )

    await expect(
      fetchKyberRoute({ chain: GqlChainValues.Mainnet, tokenIn, tokenOut, amountIn: 100n })
    ).rejects.toMatchObject({ code: 'RATE_LIMITED' })

    resetKyberThrottleForTests()

    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ code: 4008, message: 'route not found' }), { status: 400 })
        )
    )

    await expect(
      fetchKyberRoute({ chain: GqlChainValues.Mainnet, tokenIn, tokenOut, amountIn: 100n })
    ).rejects.toMatchObject({ code: 'NO_ROUTE' })
  })

  it('aborts queued requests without calling fetch', async () => {
    const fetchSpy = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          code: 0,
          message: 'ok',
          data: {
            routerAddress: allowedRouterV2,
            routeSummary: { tokenIn, amountIn: '100', tokenOut, amountOut: '50' },
          },
        }),
        { status: 200 }
      )
    )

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
})

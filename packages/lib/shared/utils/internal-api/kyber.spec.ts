// @vitest-environment node
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  getKyberRouteProxy,
  getKyberTokensProxy,
  KYBER_GATEWAY_API_URL,
  KYBER_KEYED_MAX_REQUESTS,
  KYBER_KEYED_WINDOW_MS,
  KYBER_PUBLIC_API_URL,
  KYBER_RATE_LIMIT_PER_IP,
  KYBER_ROUTE_CACHE_TTL_MS,
  KYBER_TOKENS_API_URL,
  KYBER_TOKENS_CACHE_TTL_MS,
  KYBER_TOKENS_PAGE_SIZE,
  postKyberBuildProxy,
  resetKyberProxyForTests,
} from './kyber'

const ALLOWED_ORIGIN = 'https://app.frontier.fi'
const TOKEN_IN = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
const TOKEN_OUT = '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2'
const USER = '0x1111111111111111111111111111111111111111'
const ROUTER = '0x6131B5fae19EA4f9D964eAc0408E4408b66337b5'

function okRouteJson(amountIn = '1000000') {
  return JSON.stringify({
    code: 0,
    message: 'successfully',
    data: {
      routerAddress: ROUTER,
      routeSummary: {
        tokenIn: TOKEN_IN,
        amountIn,
        tokenOut: TOKEN_OUT,
        amountOut: '500000000000000',
      },
    },
  })
}

function okBuildJson() {
  return JSON.stringify({
    code: 0,
    message: 'successfully',
    data: {
      amountIn: '1000000',
      amountOut: '500000000000000',
      data: '0x1234',
      routerAddress: ROUTER,
      transactionValue: '0',
    },
  })
}

function buildRouteGetRequest(
  params: Record<string, string> = {},
  headers: Record<string, string> = {},
  signal?: AbortSignal
): NextRequest {
  const search = new URLSearchParams({
    chain: 'ethereum',
    tokenIn: TOKEN_IN,
    tokenOut: TOKEN_OUT,
    amountIn: '1000000',
    ...params,
  })

  return new NextRequest(`https://app.frontier.fi/api/kyber/routes?${search.toString()}`, {
    method: 'GET',
    headers: {
      referer: `${ALLOWED_ORIGIN}/pools/ethereum/v3/0xpool`,
      ...headers,
    },
    signal,
  })
}

function buildPostRequest(
  body: unknown,
  headers: Record<string, string> = {},
  signal?: AbortSignal
): NextRequest {
  return new NextRequest('https://app.frontier.fi/api/kyber/build', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: ALLOWED_ORIGIN,
      ...headers,
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
    signal,
  })
}

function validBuildBody(overrides: Record<string, unknown> = {}) {
  return {
    chain: 'ethereum',
    routeSummary: {
      tokenIn: TOKEN_IN,
      amountIn: '1000000',
      tokenOut: TOKEN_OUT,
      amountOut: '500000000000000',
    },
    sender: USER,
    recipient: USER,
    slippageTolerance: 50,
    deadline: 1_900_000_000,
    ...overrides,
  }
}

describe('kyber server proxy', () => {
  beforeEach(() => {
    process.env.ALLOWED_ORIGINS = ALLOWED_ORIGIN
    vi.stubEnv('KYBER_API_KEY', 'secret-kyber-api-key')
  })

  afterEach(() => {
    resetKyberProxyForTests()
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    delete process.env.ALLOWED_ORIGINS
  })

  it('rejects missing or mismatched origin/referer (and unset ALLOWED_ORIGINS) with 403', async () => {
    const missingOriginGet = new NextRequest(
      `https://app.frontier.fi/api/kyber/routes?chain=ethereum&tokenIn=${TOKEN_IN}&tokenOut=${TOKEN_OUT}&amountIn=100`
    )

    expect((await getKyberRouteProxy(missingOriginGet)).status).toBe(403)

    const wrongOriginGet = buildRouteGetRequest({}, { referer: 'https://evil.example.com/page' })
    expect((await getKyberRouteProxy(wrongOriginGet)).status).toBe(403)

    const wrongOriginPost = buildPostRequest(validBuildBody(), {
      origin: 'https://evil.example.com',
    })

    expect((await postKyberBuildProxy(wrongOriginPost)).status).toBe(403)

    delete process.env.ALLOWED_ORIGINS
    expect((await getKyberRouteProxy(buildRouteGetRequest())).status).toBe(403)
    expect((await postKyberBuildProxy(buildPostRequest(validBuildBody()))).status).toBe(403)
  })

  it('rejects invalid chains, params, Content-Type, and oversized POST bodies without calling upstream', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    for (const chain of ['polygon', 'sepolia', '../etc', '']) {
      expect((await getKyberRouteProxy(buildRouteGetRequest({ chain }))).status).toBe(400)

      expect((await postKyberBuildProxy(buildPostRequest(validBuildBody({ chain })))).status).toBe(
        400
      )
    }

    expect(
      (await getKyberRouteProxy(buildRouteGetRequest({ tokenIn: 'not-an-address' }))).status
    ).toBe(400)

    expect((await getKyberRouteProxy(buildRouteGetRequest({ tokenOut: '0x123' }))).status).toBe(400)
    expect((await getKyberRouteProxy(buildRouteGetRequest({ amountIn: '0' }))).status).toBe(400)
    expect((await getKyberRouteProxy(buildRouteGetRequest({ amountIn: '-10' }))).status).toBe(400)
    expect((await getKyberRouteProxy(buildRouteGetRequest({ origin: '0xbad' }))).status).toBe(400)

    // Non-JSON Content-Type -> 415
    expect(
      (await postKyberBuildProxy(buildPostRequest('text', { 'content-type': 'text/plain' }))).status
    ).toBe(415)

    // Oversized streamed body (> 64 KiB) -> 413
    const chunk = new TextEncoder().encode('a'.repeat(36 * 1024))

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(chunk)
        controller.enqueue(chunk)
        controller.close()
      },
    })

    const oversizedReq = new NextRequest('https://app.frontier.fi/api/kyber/build', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: ALLOWED_ORIGIN,
      },
      body: stream,
      duplex: 'half',
    })

    expect((await postKyberBuildProxy(oversizedReq)).status).toBe(413)

    // Invalid POST fields -> 400
    for (const badBody of [
      '{bad-json',
      validBuildBody({ sender: '0xbad' }),
      validBuildBody({ recipient: '0xbad' }),
      validBuildBody({ origin: '0xbad' }),
      validBuildBody({ slippageTolerance: 2500 }),
      validBuildBody({ deadline: -1 }),
      validBuildBody({ routeSummary: null }),
      validBuildBody({ routeSummary: { tokenIn: TOKEN_IN } }),
    ]) {
      expect((await postKyberBuildProxy(buildPostRequest(badBody))).status).toBe(400)
    }

    expect(fetchSpy).not.toHaveBeenCalled()
    expect(errorSpy).not.toHaveBeenCalled()
  })

  it('uses api.kyberswap.com/swap with X-Api-Key only (dropping x-client-id) and strips disallowed fields', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(okRouteJson(), { status: 200 }))
      .mockResolvedValueOnce(new Response(okBuildJson(), { status: 200 }))

    const routeRes = await getKyberRouteProxy(
      buildRouteGetRequest({
        chain: 'monad',
        origin: USER,
        feeAmount: '100',
        feeReceiver: USER,
        chargeFeeBy: 'currency_in',
        includedSources: 'malicious',
      })
    )

    expect(routeRes.status).toBe(200)
    expect(routeRes.headers.get('cache-control')).toBe('no-store')

    const [routeUrl, routeInit] = fetchSpy.mock.calls[0]!
    const parsedRouteUrl = new URL(String(routeUrl))

    expect(String(routeUrl).startsWith(`${KYBER_GATEWAY_API_URL}/monad/api/v1/routes?`)).toBe(true)
    expect(parsedRouteUrl.searchParams.get('tokenIn')).toBe(TOKEN_IN)
    expect(parsedRouteUrl.searchParams.get('tokenOut')).toBe(TOKEN_OUT)
    expect(parsedRouteUrl.searchParams.get('amountIn')).toBe('1000000')
    expect(parsedRouteUrl.searchParams.get('origin')).toBe(USER)
    expect(parsedRouteUrl.searchParams.get('feeAmount')).toBeNull()
    expect(parsedRouteUrl.searchParams.get('feeReceiver')).toBeNull()
    expect(parsedRouteUrl.searchParams.get('chargeFeeBy')).toBeNull()
    expect(parsedRouteUrl.searchParams.get('includedSources')).toBeNull()

    const routeHeaders = routeInit?.headers as Record<string, string>
    expect(routeHeaders['X-Api-Key']).toBe('secret-kyber-api-key')
    expect(routeHeaders['x-client-id']).toBeUndefined()

    const buildRes = await postKyberBuildProxy(
      buildPostRequest(
        validBuildBody({
          chain: 'base',
          origin: USER,
          source: 'attacker-source',
          ignoreCappedSlippage: true,
        })
      )
    )

    expect(buildRes.status).toBe(200)
    const [buildUrl, buildInit] = fetchSpy.mock.calls[1]!
    expect(buildUrl).toBe(`${KYBER_GATEWAY_API_URL}/base/api/v1/route/build`)

    const buildHeaders = buildInit?.headers as Record<string, string>
    expect(buildHeaders['X-Api-Key']).toBe('secret-kyber-api-key')
    expect(buildHeaders['x-client-id']).toBeUndefined()

    const forwardedBody = JSON.parse(String(buildInit?.body))

    expect(forwardedBody).toMatchObject({
      sender: USER,
      recipient: USER,
      origin: USER,
      slippageTolerance: 50,
      deadline: 1_900_000_000,
    })

    expect(forwardedBody.source).not.toBe('attacker-source')
    expect(forwardedBody.ignoreCappedSlippage).toBeUndefined()
    expect(forwardedBody.chain).toBeUndefined()
  })

  it('falls back to public aggregator-api when KYBER_API_KEY is unset and logs error once in prod', async () => {
    vi.stubEnv('KYBER_API_KEY', '')
    vi.stubEnv('NEXT_PUBLIC_APP_ENV', 'prod')

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => new Response(okRouteJson(), { status: 200 }))

    const resA = await getKyberRouteProxy(buildRouteGetRequest({ amountIn: '100' }))
    const resB = await getKyberRouteProxy(buildRouteGetRequest({ amountIn: '200' }))

    expect(resA.status).toBe(200)
    expect(resB.status).toBe(200)

    expect(String(fetchSpy.mock.calls[0]?.[0])).toContain(
      `${KYBER_PUBLIC_API_URL}/ethereum/api/v1/routes?`
    )

    const headers = fetchSpy.mock.calls[0]?.[1]?.headers as Record<string, string>
    expect(headers['X-Api-Key']).toBeUndefined()
    expect(headers['x-client-id']).toBeTruthy()
    expect(errorSpy).toHaveBeenCalledTimes(1)
  })

  it('deduplicates concurrent GET /routes and caches successful responses for KYBER_ROUTE_CACHE_TTL_MS', async () => {
    vi.useFakeTimers()

    let resolveUpstream!: (response: Response) => void

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementationOnce(
      () =>
        new Promise<Response>(resolve => {
          resolveUpstream = resolve
        })
    )

    const pendingA = getKyberRouteProxy(buildRouteGetRequest({ amountIn: '500' }))
    const pendingB = getKyberRouteProxy(buildRouteGetRequest({ amountIn: '500' }))

    await vi.advanceTimersByTimeAsync(0)
    expect(fetchSpy).toHaveBeenCalledTimes(1)

    resolveUpstream(new Response(okRouteJson('500'), { status: 200 }))

    const [resA, resB] = await Promise.all([pendingA, pendingB])
    expect(resA.status).toBe(200)
    expect(resB.status).toBe(200)

    // Subsequent call within TTL hits cache
    const resCached = await getKyberRouteProxy(buildRouteGetRequest({ amountIn: '500' }))
    expect(resCached.status).toBe(200)
    expect(fetchSpy).toHaveBeenCalledTimes(1)

    // After TTL expires, upstream is called again
    fetchSpy.mockResolvedValueOnce(new Response(okRouteJson('500'), { status: 200 }))
    await vi.advanceTimersByTimeAsync(KYBER_ROUTE_CACHE_TTL_MS + 1)

    const resFresh = await getKyberRouteProxy(buildRouteGetRequest({ amountIn: '500' }))
    expect(resFresh.status).toBe(200)
    expect(fetchSpy).toHaveBeenCalledTimes(2)
  })

  it('paces upstream keyed requests to KYBER_KEYED_MAX_REQUESTS per KYBER_KEYED_WINDOW_MS', async () => {
    vi.useFakeTimers()

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => new Response(okRouteJson(), { status: 200 }))

    const requests = Array.from({ length: KYBER_KEYED_MAX_REQUESTS + 2 }, (_, i) =>
      getKyberRouteProxy(buildRouteGetRequest({ amountIn: String(1000 + i) }))
    )

    await vi.advanceTimersByTimeAsync(0)
    expect(fetchSpy).toHaveBeenCalledTimes(KYBER_KEYED_MAX_REQUESTS)

    await vi.advanceTimersByTimeAsync(KYBER_KEYED_WINDOW_MS)
    const responses = await Promise.all(requests)

    expect(responses.every(r => r.status === 200)).toBe(true)
    expect(fetchSpy).toHaveBeenCalledTimes(KYBER_KEYED_MAX_REQUESTS + 2)
  })

  it('cancels queued requests on client abort without consuming an upstream slot while keeping shared peers alive', async () => {
    vi.useFakeTimers()

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => new Response(okRouteJson(), { status: 200 }))

    // Fill the current 1s window
    const initial = Array.from({ length: KYBER_KEYED_MAX_REQUESTS }, (_, i) =>
      getKyberRouteProxy(buildRouteGetRequest({ amountIn: String(100 + i) }))
    )

    await vi.advanceTimersByTimeAsync(0)
    await Promise.all(initial)
    expect(fetchSpy).toHaveBeenCalledTimes(KYBER_KEYED_MAX_REQUESTS)

    // Queue a lone caller and abort it before the window reopens
    const loneAbort = new AbortController()

    const abortedResPromise = getKyberRouteProxy(
      buildRouteGetRequest({ amountIn: '999' }, {}, loneAbort.signal)
    )

    // Queue two shared callers; abort only the first
    const sharedAbortA = new AbortController()

    const sharedA = getKyberRouteProxy(
      buildRouteGetRequest({ amountIn: '888' }, {}, sharedAbortA.signal)
    )

    const sharedB = getKyberRouteProxy(buildRouteGetRequest({ amountIn: '888' }))

    await vi.advanceTimersByTimeAsync(0)
    loneAbort.abort()
    sharedAbortA.abort()

    expect((await abortedResPromise).status).toBe(499)
    expect((await sharedA).status).toBe(499)

    await vi.advanceTimersByTimeAsync(KYBER_KEYED_WINDOW_MS)
    expect((await sharedB).status).toBe(200)

    // Only the surviving shared request ('888') fired upstream; aborted '999' never called fetch
    expect(fetchSpy).toHaveBeenCalledTimes(KYBER_KEYED_MAX_REQUESTS + 1)
    expect(String(fetchSpy.mock.calls.at(-1)?.[0])).toContain('amountIn=888')
  })

  it('retries upstream 429 once after backoff and passes through 429 with Retry-After if still limited', async () => {
    vi.useFakeTimers()
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ code: 429, message: 'Too Many Requests' }), {
          status: 429,
          headers: { 'retry-after': '1' },
        })
      )
      .mockResolvedValueOnce(new Response(okRouteJson('777'), { status: 200 }))

    const recoveredPromise = getKyberRouteProxy(buildRouteGetRequest({ amountIn: '777' }))
    await vi.advanceTimersByTimeAsync(1_000)
    expect((await recoveredPromise).status).toBe(200)
    expect(fetchSpy).toHaveBeenCalledTimes(2)
    expect(errorSpy).not.toHaveBeenCalled()

    // Now return 429 on both initial attempt and retry
    fetchSpy.mockImplementation(
      async () =>
        new Response(JSON.stringify({ code: 429, message: 'Too Many Requests' }), {
          status: 429,
          headers: { 'retry-after': '2' },
        })
    )

    const failedPromise = postKyberBuildProxy(buildPostRequest(validBuildBody()))
    await vi.advanceTimersByTimeAsync(2_000)
    const failedRes = await failedPromise

    expect(failedRes.status).toBe(429)
    expect(failedRes.headers.get('Retry-After')).toBe('2')
    expect(errorSpy).toHaveBeenCalledOnce()
  })

  it('enforces per-IP inbound rate limiting via do-connecting-ip', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(
      async () => new Response(okRouteJson(), { status: 200 })
    )

    for (let i = 0; i < KYBER_RATE_LIMIT_PER_IP; i += 1) {
      const res = await getKyberRouteProxy(
        buildRouteGetRequest({ amountIn: '42' }, { 'do-connecting-ip': '203.0.113.99' })
      )

      expect(res.status).toBe(200)
    }

    const limitedRes = await getKyberRouteProxy(
      buildRouteGetRequest({ amountIn: '42' }, { 'do-connecting-ip': '203.0.113.99' })
    )

    expect(limitedRes.status).toBe(429)
    expect(limitedRes.headers.get('Retry-After')).toBeTruthy()
  })

  it('redacts KYBER_API_KEY on upstream fetch errors and logs 400/404/422 at warn vs 500 at error', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ code: 4008, message: 'route not found' }), { status: 400 })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ message: 'server boom' }), { status: 500 })
      )
      .mockRejectedValueOnce(new Error('Upstream failed with key secret-kyber-api-key'))

    const noRouteRes = await getKyberRouteProxy(buildRouteGetRequest({ amountIn: '101' }))
    expect(noRouteRes.status).toBe(400)
    expect(warnSpy).toHaveBeenCalledTimes(1)
    expect(errorSpy).not.toHaveBeenCalled()

    const errRes = await getKyberRouteProxy(buildRouteGetRequest({ amountIn: '102' }))
    expect(errRes.status).toBe(500)
    expect(errorSpy).toHaveBeenCalledTimes(1)

    const netRes = await postKyberBuildProxy(buildPostRequest(validBuildBody()))
    expect(netRes.status).toBe(502)
    expect(errorSpy).toHaveBeenCalledTimes(2)

    const logged = errorSpy.mock.calls[1]?.[0] as string
    expect(logged).not.toContain('secret-kyber-api-key')

    expect(JSON.parse(logged)).toMatchObject({
      level: 'error',
      source: 'kyber-proxy',
      status: 502,
      chain: 'ethereum',
      message: 'Upstream failed with key [REDACTED]',
    })
  })
})

function buildTokensGetRequest(
  chain = 'ethereum',
  headers: Record<string, string> = {},
  signal?: AbortSignal
): NextRequest {
  return new NextRequest(
    `https://app.frontier.fi/api/kyber/tokens?chain=${encodeURIComponent(chain)}`,
    {
      method: 'GET',
      headers: {
        referer: `${ALLOWED_ORIGIN}/pools/ethereum/v3/0xpool`,
        ...headers,
      },
      signal,
    }
  )
}

function okTokensUpstreamJson(chainId = 1, tokens: unknown[] = []) {
  return JSON.stringify({
    code: 0,
    message: 'Succeeded',
    data: {
      tokens:
        tokens.length > 0
          ? tokens
          : [
              {
                chainId,
                address: TOKEN_IN,
                symbol: 'USDC',
                name: 'USD Coin',
                decimals: 6,
                logoURI: 'https://assets.coingecko.com/coins/images/6319/large/usdc.png',
                isWhitelisted: true,
                isHoneypot: false,
                isFOT: false,
              },
            ],
    },
  })
}

describe('getKyberTokensProxy', () => {
  beforeEach(() => {
    process.env.ALLOWED_ORIGINS = ALLOWED_ORIGIN
  })

  afterEach(() => {
    resetKyberProxyForTests()
    vi.useRealTimers()
    vi.restoreAllMocks()
    delete process.env.ALLOWED_ORIGINS
  })

  it('rejects disallowed origins with 403 and unsupported chains with 400', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')

    const noOrigin = new NextRequest('https://app.frontier.fi/api/kyber/tokens?chain=ethereum')
    expect((await getKyberTokensProxy(noOrigin)).status).toBe(403)

    expect(
      (
        await getKyberTokensProxy(
          buildTokensGetRequest('ethereum', { referer: 'https://evil.com' })
        )
      ).status
    ).toBe(403)

    for (const chain of ['sepolia', 'polygon', '']) {
      expect((await getKyberTokensProxy(buildTokensGetRequest(chain))).status).toBe(400)
    }

    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('filters honeypots, FOT, non-whitelisted, malformed, and duplicate entries and sanitizes logoURI', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        okTokensUpstreamJson(8453, [
          {
            chainId: 8453,
            address: TOKEN_IN,
            symbol: 'USDC',
            name: 'USD Coin',
            decimals: 6,
            logoURI: 'https://storage.googleapis.com/ks-setting-1d682dca/usdc.png',
            isWhitelisted: true,
            isHoneypot: false,
            isFOT: false,
          },
          {
            // Duplicate lowercase address should be dropped
            chainId: 8453,
            address: TOKEN_IN.toLowerCase(),
            symbol: 'USDC-DUP',
            name: 'Duplicate',
            decimals: 6,
            isWhitelisted: true,
          },
          {
            chainId: 8453,
            address: TOKEN_OUT,
            symbol: 'WETH',
            name: 'Wrapped Ether',
            decimals: 18,
            logoURI: 'javascript:alert(1)',
            isWhitelisted: true,
          },
          {
            chainId: 8453,
            address: '0x3333333333333333333333333333333333333333',
            symbol: 'HONEY',
            name: 'Honeypot',
            decimals: 18,
            isWhitelisted: true,
            isHoneypot: true,
          },
          {
            chainId: 8453,
            address: '0x4444444444444444444444444444444444444444',
            symbol: 'TAX',
            name: 'Fee On Transfer',
            decimals: 18,
            isWhitelisted: true,
            isFOT: true,
          },
          {
            chainId: 8453,
            address: '0x5555555555555555555555555555555555555555',
            symbol: 'UNLISTED',
            name: 'Not Whitelisted',
            decimals: 18,
            isWhitelisted: false,
          },
          {
            chainId: 1, // Wrong chainId
            address: '0x6666666666666666666666666666666666666666',
            symbol: 'WRONG',
            name: 'Wrong Chain',
            decimals: 18,
            isWhitelisted: true,
          },
        ]),
        { status: 200 }
      )
    )

    const res = await getKyberTokensProxy(buildTokensGetRequest('base'))
    expect(res.status).toBe(200)

    expect(res.headers.get('cache-control')).toBe(
      'public, max-age=300, stale-while-revalidate=3600'
    )

    const [url] = fetchSpy.mock.calls[0]!

    expect(url).toBe(
      `${KYBER_TOKENS_API_URL}?chainIds=8453&isWhitelisted=true&pageSize=${KYBER_TOKENS_PAGE_SIZE}&page=1`
    )

    expect(await res.json()).toEqual({
      tokens: [
        {
          address: TOKEN_IN,
          symbol: 'USDC',
          name: 'USD Coin',
          decimals: 6,
          chainId: 8453,
          logoURI: 'https://storage.googleapis.com/ks-setting-1d682dca/usdc.png',
        },
        {
          address: TOKEN_OUT,
          symbol: 'WETH',
          name: 'Wrapped Ether',
          decimals: 18,
          chainId: 8453,
        },
      ],
    })
  })

  it('deduplicates concurrent requests, caches for 1h, and serves stale cache if refresh fails', async () => {
    vi.useFakeTimers()
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

    let resolveUpstream!: (response: Response) => void

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementationOnce(
      () =>
        new Promise<Response>(resolve => {
          resolveUpstream = resolve
        })
    )

    const pendingA = getKyberTokensProxy(buildTokensGetRequest('monad'))
    const pendingB = getKyberTokensProxy(buildTokensGetRequest('monad'))

    await vi.advanceTimersByTimeAsync(0)
    expect(fetchSpy).toHaveBeenCalledTimes(1)

    resolveUpstream(new Response(okTokensUpstreamJson(143), { status: 200 }))
    const [resA, resB] = await Promise.all([pendingA, pendingB])
    expect(resA.status).toBe(200)
    expect(resB.status).toBe(200)

    // Warm cache hit within TTL
    const cachedRes = await getKyberTokensProxy(buildTokensGetRequest('monad'))
    expect(cachedRes.status).toBe(200)
    expect(fetchSpy).toHaveBeenCalledTimes(1)

    // After TTL expires, upstream error falls back to stale cache with a warn log
    fetchSpy.mockRejectedValueOnce(new Error('network down'))
    await vi.advanceTimersByTimeAsync(KYBER_TOKENS_CACHE_TTL_MS + 1)

    const staleRes = await getKyberTokensProxy(buildTokensGetRequest('monad'))
    expect(staleRes.status).toBe(200)
    expect((await staleRes.json()).tokens).toHaveLength(1)
    expect(fetchSpy).toHaveBeenCalledTimes(2)
    expect(warnSpy).toHaveBeenCalledTimes(1)
  })

  it('returns 502 with no-store when upstream fails on a cold cache', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('bad gateway', { status: 502 })
    )

    const res = await getKyberTokensProxy(buildTokensGetRequest('ethereum'))
    expect(res.status).toBe(502)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(errorSpy).toHaveBeenCalledTimes(1)
  })
})

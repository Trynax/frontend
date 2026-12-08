// @vitest-environment node
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  GRAPHQL_RATE_LIMIT_PER_IP,
  proxyGraphqlRequest,
  resetGraphqlProxyStateForTests,
} from './graphql-proxy'

const ALLOWED_ORIGIN = 'https://app.frontier.fi'

function buildGraphqlRequest(body: unknown, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest('https://app.frontier.fi/api/graphql', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: ALLOWED_ORIGIN,
      ...headers,
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

describe('proxyGraphqlRequest', () => {
  beforeEach(() => {
    process.env.ALLOWED_ORIGINS = ALLOWED_ORIGIN
  })

  afterEach(() => {
    resetGraphqlProxyStateForTests()
    vi.useRealTimers()
    vi.restoreAllMocks()
    delete process.env.ALLOWED_ORIGINS
  })

  it('rejects missing Origin, mismatched Origin, or unset ALLOWED_ORIGINS with 403 before fetching', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')

    const missingOriginReq = new NextRequest('https://app.frontier.fi/api/graphql', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ operationName: 'GetPools', query: 'query GetPools { pools { id } }' }),
    })

    expect((await proxyGraphqlRequest(missingOriginReq)).status).toBe(403)

    const wrongOriginReq = buildGraphqlRequest(
      { operationName: 'GetPools', query: 'query GetPools { pools { id } }' },
      { origin: 'https://other.example.com' }
    )

    expect((await proxyGraphqlRequest(wrongOriginReq)).status).toBe(403)

    delete process.env.ALLOWED_ORIGINS

    const unsetEnvReq = buildGraphqlRequest({
      operationName: 'GetPools',
      query: 'query GetPools { pools { id } }',
    })

    expect((await proxyGraphqlRequest(unsetEnvReq)).status).toBe(403)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('rejects requests without application/json content-type with 415', async () => {
    const req = buildGraphqlRequest('hello', { 'content-type': 'text/plain' })

    const res = await proxyGraphqlRequest(req)
    expect(res.status).toBe(415)
  })

  it('stream-caps bodies > 256 KB without Content-Length (413) and returns 400 on stream read errors', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const chunk = new TextEncoder().encode('a'.repeat(140 * 1024))

    const oversizedStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(chunk)
        controller.enqueue(chunk)
        controller.close()
      },
    })

    const oversizedReq = new NextRequest('https://app.frontier.fi/api/graphql', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: ALLOWED_ORIGIN,
      },
      body: oversizedStream,
      duplex: 'half',
    })

    const oversizedRes = await proxyGraphqlRequest(oversizedReq)
    expect(oversizedRes.status).toBe(413)

    expect(await oversizedRes.json()).toEqual({
      errors: [{ message: 'GraphQL request body too large' }],
    })

    const failingStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.error(new Error('reset by peer'))
      },
    })

    const failingReq = new NextRequest('https://app.frontier.fi/api/graphql', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: ALLOWED_ORIGIN,
      },
      body: failingStream,
      duplex: 'half',
    })

    const failingRes = await proxyGraphqlRequest(failingReq)
    expect(failingRes.status).toBe(400)

    expect(await failingRes.json()).toEqual({
      errors: [{ message: 'Invalid GraphQL request body' }],
    })

    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('enforces per-IP rate limiting returning 429 with Retry-After and GraphQL error shape', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(
      async () =>
        new Response(JSON.stringify({ data: { pools: [] } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
    )

    for (let i = 0; i < GRAPHQL_RATE_LIMIT_PER_IP; i += 1) {
      const res = await proxyGraphqlRequest(
        buildGraphqlRequest(
          { operationName: 'GetPools', query: 'query GetPools { pools { id } }' },
          { 'do-connecting-ip': '203.0.113.20' }
        )
      )

      expect(res.status).toBe(200)
    }

    const limitedRes = await proxyGraphqlRequest(
      buildGraphqlRequest(
        { operationName: 'GetPools', query: 'query GetPools { pools { id } }' },
        { 'do-connecting-ip': '203.0.113.20' }
      )
    )

    expect(limitedRes.status).toBe(429)
    expect(limitedRes.headers.get('Retry-After')).toBeTruthy()

    expect(await limitedRes.json()).toEqual({
      errors: [
        {
          message: 'Too many requests',
          extensions: { code: 'TOO_MANY_REQUESTS' },
        },
      ],
    })

    // Other IPs remain unaffected (no shared global cap)
    const otherIpRes = await proxyGraphqlRequest(
      buildGraphqlRequest(
        { operationName: 'GetPools', query: 'query GetPools { pools { id } }' },
        { 'do-connecting-ip': '203.0.113.21' }
      )
    )

    expect(otherIpRes.status).toBe(200)
  })

  it('logs anonymous 4xx queries, client/parse/input codes, and GraphQL Armor limit 4xx errors at warn', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    const cases: Array<{
      body: Record<string, unknown>
      upstreamBody: Record<string, unknown>
      status?: number
    }> = [
      // Anonymous query (missing operationName)
      {
        body: { query: '{ __schema { types { name } } }' },
        upstreamBody: {
          errors: [
            { message: 'Validation error', extensions: { code: 'GRAPHQL_VALIDATION_FAILED' } },
          ],
        },
      },
      // Blank operationName treated as anonymous
      {
        body: { operationName: '   ', query: '{ pools { id } }' },
        upstreamBody: {
          errors: [
            { message: 'Validation error', extensions: { code: 'GRAPHQL_VALIDATION_FAILED' } },
          ],
        },
      },
      // Client / input / parse / resolution / rate-limit / not-found codes
      ...[
        'BAD_REQUEST',
        'BAD_USER_INPUT',
        'GRAPHQL_PARSE_FAILED',
        'OPERATION_RESOLUTION_FAILURE',
        'TOO_MANY_REQUESTS',
        'NOT_FOUND',
      ].map(code => ({
        body: { operationName: 'GetPools', query: 'query GetPools { pools { id } }' },
        upstreamBody: {
          errors: [{ message: `Error ${code}`, extensions: { code } }],
        },
        status: code === 'TOO_MANY_REQUESTS' ? 429 : 400,
      })),
      // GraphQL Armor limit messages
      ...[
        'Syntax Error: Query Cost limit of 5000 exceeded, found 9001.',
        'Syntax Error: Query depth limit of 6 exceeded, found 12.',
        'Syntax Error: Aliases limit of 15 exceeded, found 40.',
        'Syntax Error: Directives limit of 10 exceeded, found 20.',
      ].map(message => ({
        body: { operationName: 'GetPools', query: 'query GetPools { pools { id } }' },
        upstreamBody: {
          errors: [{ message, extensions: { code: 'GRAPHQL_VALIDATION_FAILED' } }],
        },
      })),
    ]

    const fetchSpy = vi.spyOn(globalThis, 'fetch')

    for (const c of cases) {
      fetchSpy.mockResolvedValueOnce(
        new Response(JSON.stringify(c.upstreamBody), {
          status: c.status ?? 400,
          headers: { 'content-type': 'application/json' },
        })
      )

      const res = await proxyGraphqlRequest(
        buildGraphqlRequest(c.body, { 'do-connecting-ip': '198.51.100.10' })
      )

      expect(res.status).toBe(c.status ?? 400)
    }

    expect(warnSpy).toHaveBeenCalledTimes(cases.length)
    expect(errorSpy).not.toHaveBeenCalled()

    // Ensure warn-downgraded 4xx errors did NOT consume the IP's 5m error slot for a genuine regression
    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          errors: [
            {
              message: 'Cannot query field "removedField" on type "GqlPool"',
              extensions: { code: 'GRAPHQL_VALIDATION_FAILED' },
            },
          ],
        }),
        { status: 400, headers: { 'content-type': 'application/json' } }
      )
    )

    const realRegressionRes = await proxyGraphqlRequest(
      buildGraphqlRequest(
        { operationName: 'GetPools', query: 'query GetPools { pools { removedField } }' },
        { 'do-connecting-ip': '198.51.100.10' }
      )
    )

    expect(realRegressionRes.status).toBe(400)
    expect(errorSpy).toHaveBeenCalledOnce()

    const logged = JSON.parse(errorSpy.mock.calls[0]?.[0] as string)

    expect(logged).toMatchObject({
      level: 'error',
      source: 'graphql-proxy',
      status: 400,
      operationName: 'GetPools',
      graphqlCode: 'GRAPHQL_VALIDATION_FAILED',
      graphqlError: 'Cannot query field "removedField" on type "GqlPool"',
    })
  })

  it('caps named-operation 4xx errors to 1 level:error per IP per 5m while logging 5xx always at error', async () => {
    vi.useFakeTimers()
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    const make400Response = () =>
      new Response(
        JSON.stringify({
          errors: [
            {
              message: 'Cannot query field "oldField" on type "GqlPool"',
              extensions: { code: 'GRAPHQL_VALIDATION_FAILED' },
            },
          ],
        }),
        { status: 400, headers: { 'content-type': 'application/json' } }
      )

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(make400Response())
      .mockResolvedValueOnce(make400Response())
      .mockResolvedValueOnce(make400Response())
      .mockResolvedValueOnce(make400Response())
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ errors: [{ message: 'Internal failure' }] }), { status: 500 })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ errors: [{ message: 'Bad gateway' }] }), { status: 503 })
      )

    const reqBody = {
      operationName: 'GetPools',
      query: 'query GetPools { pools { oldField } }',
    }

    // 1st hit from IP A -> error
    await proxyGraphqlRequest(buildGraphqlRequest(reqBody, { 'do-connecting-ip': '203.0.113.1' }))
    expect(errorSpy).toHaveBeenCalledTimes(1)
    expect(warnSpy).toHaveBeenCalledTimes(0)

    // 2nd hit from IP A within 5m -> warn
    await proxyGraphqlRequest(buildGraphqlRequest(reqBody, { 'do-connecting-ip': '203.0.113.1' }))
    expect(errorSpy).toHaveBeenCalledTimes(1)
    expect(warnSpy).toHaveBeenCalledTimes(1)

    // 1st hit from IP B -> error
    await proxyGraphqlRequest(buildGraphqlRequest(reqBody, { 'do-connecting-ip': '203.0.113.2' }))
    expect(errorSpy).toHaveBeenCalledTimes(2)
    expect(warnSpy).toHaveBeenCalledTimes(1)

    // Advance past 5m -> IP A logs at error again
    vi.advanceTimersByTime(5 * 60_000 + 1)
    await proxyGraphqlRequest(buildGraphqlRequest(reqBody, { 'do-connecting-ip': '203.0.113.1' }))
    expect(errorSpy).toHaveBeenCalledTimes(3)
    expect(warnSpy).toHaveBeenCalledTimes(1)

    // Upstream 5xx from IP A -> ALWAYS error, never downgraded
    await proxyGraphqlRequest(buildGraphqlRequest(reqBody, { 'do-connecting-ip': '203.0.113.1' }))
    await proxyGraphqlRequest(buildGraphqlRequest(reqBody, { 'do-connecting-ip': '203.0.113.1' }))
    expect(errorSpy).toHaveBeenCalledTimes(5)
    expect(warnSpy).toHaveBeenCalledTimes(1)
    expect(fetchSpy).toHaveBeenCalledTimes(6)
  })

  it('logs structured JSON and returns 502 when upstream fetch rejects', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('ECONNREFUSED'))

    const req = buildGraphqlRequest({
      operationName: 'GetSwapQuote',
      query: 'query GetSwapQuote { sorGetSwapPaths { swapAmount } }',
    })

    const res = await proxyGraphqlRequest(req)
    expect(res.status).toBe(502)
    expect(errorSpy).toHaveBeenCalledOnce()

    const logged = JSON.parse(errorSpy.mock.calls[0]?.[0] as string)

    expect(logged).toMatchObject({
      level: 'error',
      source: 'graphql-proxy',
      status: 502,
      operationName: 'GetSwapQuote',
      message: 'ECONNREFUSED',
    })
  })
})

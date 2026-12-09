// @vitest-environment node
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  getClientErrorContext,
  getCriticalFlow,
  getErrorFingerprint,
  handleClientErrorLogRequest,
  reportClientError,
  resetErrorLoggerStateForTests,
  safeJsonStringify,
  setClientErrorContext,
} from './error-logger'
import { MAX_SERVER_LOG_BYTES } from './server-log'

const ALLOWED_ORIGIN = 'https://app.frontier.fi'

function createValidLogRequest(body: unknown, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest('https://app.frontier.fi/api/log', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      origin: ALLOWED_ORIGIN,
      ...headers,
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

describe('error-logger', () => {
  beforeEach(() => {
    vi.stubGlobal('window', { location: { href: 'https://app.frontier.fi/pools' } })
  })

  afterEach(() => {
    resetErrorLoggerStateForTests()
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    delete process.env.ALLOWED_ORIGINS

    setClientErrorContext({
      userAddress: undefined,
      wallet: undefined,
      walletNetwork: undefined,
    })
  })

  describe('getCriticalFlow', () => {
    it('extracts critical flow path from URLs', () => {
      expect(getCriticalFlow('https://app.frontier.fi/pools/ethereum/v3/0x123/add-liquidity')).toBe(
        'add-liquidity'
      )

      expect(
        getCriticalFlow('https://app.frontier.fi/pools/ethereum/v3/0x123/remove-liquidity')
      ).toBe('remove-liquidity')

      expect(getCriticalFlow('https://app.frontier.fi/swap/ethereum/ETH/USDC')).toBe('swap')
      expect(getCriticalFlow('https://app.frontier.fi/pools/ethereum/v3/0x123/stake')).toBe('stake')
      expect(getCriticalFlow('https://app.frontier.fi/create/ethereum')).toBe('create')
    })

    it('returns undefined for non-critical URLs and ignores flow keywords in query/hash', () => {
      expect(getCriticalFlow('https://app.frontier.fi/pools')).toBeUndefined()
      expect(getCriticalFlow('https://app.frontier.fi/pools?tab=swap#create')).toBeUndefined()
      expect(getCriticalFlow(undefined)).toBeUndefined()
    })
  })

  describe('getErrorFingerprint', () => {
    it('dynamically maps any Balancer v3 custom error from megazordBalancerAbi or decodedRevert', () => {
      expect(getErrorFingerprint('Reverted with custom error: SwapLimit(100, 90)')).toBe(
        'SwapLimit'
      )

      expect(getErrorFingerprint('Error: BptAmountOutBelowMin')).toBe('BptAmountOutBelowMin')
      expect(getErrorFingerprint('Error: HookAdjustedSwapLimit')).toBe('HookAdjustedSwapLimit')

      expect(
        getErrorFingerprint('Execution reverted for an unknown reason', {
          errorName: 'AmountInAboveMax',
          args: [100n, 50n],
        })
      ).toBe('AmountInAboveMax')
    })

    it('maps known RPC, wallet, and browser error messages to fingerprints', () => {
      expect(getErrorFingerprint('ERC20: transfer amount exceeds balance')).toBe(
        'TransferAmountExceedsBalance'
      )

      expect(getErrorFingerprint('Apollo network error in DefaultSwapHandler')).toBe(
        'SwapApolloNetworkError'
      )

      expect(getErrorFingerprint('ChunkLoadError: Loading chunk 123 failed')).toBe('ChunkLoadError')
      expect(getErrorFingerprint('RPC Request failed.')).toBe('RPCRequestFailed')

      expect(getErrorFingerprint('Execution reverted for an unknown reason.')).toBe(
        'ExecutionRevertedUnknownReason'
      )

      expect(getErrorFingerprint('Unexpected KyberSwap router address 0x1234 on MAINNET')).toBe(
        'KyberUntrustedRouter'
      )

      expect(getErrorFingerprint('KyberSwap did not return a router address on BASE')).toBe(
        'KyberUntrustedRouter'
      )

      expect(
        getErrorFingerprint(
          'Unsupported KyberSwap router ABI for 0x6131... (selector 0xdeadbeef) on MAINNET'
        )
      ).toBe('KyberUnsupportedCalldataAbi')

      expect(
        getErrorFingerprint(
          'KyberSwap calldata verification failed (dstReceiver mismatch) for router 0x6131... on BASE'
        )
      ).toBe('KyberCalldataMismatch')
    })

    it('returns undefined for unrecognized messages', () => {
      expect(getErrorFingerprint('Some random unknown error')).toBeUndefined()
      expect(getErrorFingerprint('')).toBeUndefined()
    })
  })

  describe('safeJsonStringify', () => {
    it('serializes bigint, Error, functions, and circular references without throwing', () => {
      const circular: Record<string, unknown> = { amount: 1000000000000000000n }
      circular.self = circular
      circular.err = new Error('inner error')
      circular.fn = function myHelper() {}

      const parsed = JSON.parse(safeJsonStringify(circular))

      expect(parsed).toMatchObject({
        amount: '1000000000000000000',
        self: '[Circular]',
        err: {
          name: 'Error',
          message: 'inner error',
        },
        fn: '[Function: myHelper]',
      })
    })
  })

  describe('reportClientError', () => {
    it('attaches client context, flow, fingerprint, and fatal severity on critical paths', () => {
      vi.stubEnv('NODE_ENV', 'production')
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null))

      setClientErrorContext({
        userAddress: '0x1111111111111111111111111111111111111111',
        wallet: 'io.metamask',
        walletNetwork: 'Ethereum',
      })

      expect(getClientErrorContext()).toEqual({
        userAddress: '0x1111111111111111111111111111111111111111',
        wallet: 'io.metamask',
        walletNetwork: 'Ethereum',
      })

      reportClientError({
        category: 'react-query',
        errorName: 'ContractFunctionExecutionError',
        message: 'Execution reverted: BptAmountOutBelowMin',
        url: 'https://app.frontier.fi/pools/ethereum/v3/0x123/add-liquidity',
      })

      expect(fetchSpy).toHaveBeenCalledOnce()
      const [url, init] = fetchSpy.mock.calls[0]!
      expect(url).toBe('/api/log')

      const body = JSON.parse(init?.body as string)

      expect(body).toMatchObject({
        category: 'react-query',
        severity: 'fatal',
        flow: 'add-liquidity',
        fingerprint: 'BptAmountOutBelowMin',
        userAddress: '0x1111111111111111111111111111111111111111',
        wallet: 'io.metamask',
        walletNetwork: 'Ethereum',
        url: 'https://app.frontier.fi/pools/ethereum/v3/0x123/add-liquidity',
      })
    })

    it('downgrades swap-with-no-paths errors to error severity even on swap flow', () => {
      vi.stubEnv('NODE_ENV', 'production')
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null))

      reportClientError({
        category: 'react-query',
        message: 'Must contain at least 1 path.',
        url: 'https://app.frontier.fi/swap/ethereum/ETH/USDC',
      })

      const body = JSON.parse(fetchSpy.mock.calls[0]?.[1]?.body as string)
      expect(body.severity).toBe('error')
      expect(body.flow).toBe('swap')
    })

    it('deduplicates identical category|errorName|message|url payloads within 30s and caps keepalive body <= 12 KB', () => {
      vi.useFakeTimers()
      vi.stubEnv('NODE_ENV', 'production')
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null))

      const payload = {
        category: 'react-query' as const,
        errorName: 'EstimateGasExecutionError',
        message: 'Execution reverted',
        url: 'https://app.frontier.fi/swap/sepolia',
        variables: { huge: 'a'.repeat(16 * 1024) },
      }

      reportClientError(payload)
      reportClientError(payload)

      expect(fetchSpy).toHaveBeenCalledOnce()
      const sentBody = fetchSpy.mock.calls[0]?.[1]?.body as string
      expect(new TextEncoder().encode(sentBody).byteLength).toBeLessThanOrEqual(12 * 1024)

      vi.advanceTimersByTime(30_001)
      reportClientError(payload)
      expect(fetchSpy).toHaveBeenCalledTimes(2)
    })

    it('reports KyberSwap unsupported router ABI errors as fatal with structured selector metadata', () => {
      vi.stubEnv('NODE_ENV', 'production')
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null))

      reportClientError({
        category: 'react-query',
        errorName: 'KyberApiError',
        message:
          'Unsupported KyberSwap router ABI for 0x6131B5fae19EA4f9D964eAc0408E4408b66337b5 (selector 0xdeadbeef) on MAINNET',
        url: 'https://app.frontier.fi/pools/ethereum/v3/0x123/add-liquidity',
        extra: {
          kyberErrorCode: 'UNSUPPORTED_CALLDATA_ABI',
          chain: 'MAINNET',
          routerAddress: '0x6131B5fae19EA4f9D964eAc0408E4408b66337b5',
          selector: '0xdeadbeef',
        },
      })

      expect(fetchSpy).toHaveBeenCalledOnce()
      const body = JSON.parse(fetchSpy.mock.calls[0]?.[1]?.body as string)

      expect(body).toMatchObject({
        category: 'react-query',
        severity: 'fatal',
        flow: 'add-liquidity',
        fingerprint: 'KyberUnsupportedCalldataAbi',
        errorName: 'KyberApiError',
        extra: {
          kyberErrorCode: 'UNSUPPORTED_CALLDATA_ABI',
          chain: 'MAINNET',
          routerAddress: '0x6131B5fae19EA4f9D964eAc0408E4408b66337b5',
          selector: '0xdeadbeef',
        },
      })
    })
  })

  describe('handleClientErrorLogRequest', () => {
    it('logs compact single-line JSON <= 1,600 bytes to console.error and returns 204', async () => {
      process.env.ALLOWED_ORIGINS = ALLOWED_ORIGIN
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

      const req = createValidLogRequest({
        category: 'react-query',
        errorName: 'ContractFunctionExecutionError',
        message: 'Execution reverted',
        queryKey: ['estimateGas', { chainId: 1 }],
      })

      const res = await handleClientErrorLogRequest(req)
      expect(res.status).toBe(204)
      expect(errorSpy).toHaveBeenCalledOnce()

      const rawLine = errorSpy.mock.calls[0]?.[0] as string
      expect(new TextEncoder().encode(rawLine).byteLength).toBeLessThanOrEqual(MAX_SERVER_LOG_BYTES)

      const logged = JSON.parse(rawLine)

      expect(logged).toMatchObject({
        level: 'error',
        source: 'client',
        category: 'react-query',
        errorName: 'ContractFunctionExecutionError',
        message: 'Execution reverted',
        queryKey: ['estimateGas', { chainId: 1 }],
      })
    })

    it('enforces Origin unconditionally (rejects missing Origin, mismatched Origin, or unset ALLOWED_ORIGINS with 403)', async () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

      const unsetEnvReq = createValidLogRequest({ category: 'error-boundary', message: 'boom' })
      expect((await handleClientErrorLogRequest(unsetEnvReq)).status).toBe(403)

      process.env.ALLOWED_ORIGINS = ALLOWED_ORIGIN

      const missingOriginReq = new NextRequest('https://app.frontier.fi/api/log', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ category: 'error-boundary', message: 'boom' }),
      })

      expect((await handleClientErrorLogRequest(missingOriginReq)).status).toBe(403)

      const mismatchedOriginReq = createValidLogRequest(
        { category: 'error-boundary', message: 'boom' },
        { origin: 'https://evil.example.com' }
      )

      expect((await handleClientErrorLogRequest(mismatchedOriginReq)).status).toBe(403)
      expect(errorSpy).not.toHaveBeenCalled()
    })

    it('drops unknown top-level keys, __proto__, Syslog keys, and object-typed flow/severity/category', async () => {
      process.env.ALLOWED_ORIGINS = ALLOWED_ORIGIN
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

      const rawJson =
        '{"category":{"bad":1},"severity":{"bad":1},"flow":["swap"],"message":"Real error","__proto__":{"polluted":true},"syslog":"spoof","arbitraryTopLevel":"dropMe"}'

      const res = await handleClientErrorLogRequest(createValidLogRequest(rawJson))
      expect(res.status).toBe(204)

      const logged = JSON.parse(errorSpy.mock.calls[0]?.[0] as string) as Record<string, unknown>
      expect(logged.message).toBe('Real error')
      expect(logged.category).toBeUndefined()
      expect(logged.severity).toBeUndefined()
      expect(logged.flow).toBeUndefined()
      expect(logged.syslog).toBeUndefined()
      expect(logged.arbitraryTopLevel).toBeUndefined()
      expect(Object.prototype.hasOwnProperty.call(logged, 'polluted')).toBe(false)
    })

    it('stream-caps bodies exceeding 16 KB even without Content-Length', async () => {
      process.env.ALLOWED_ORIGINS = ALLOWED_ORIGIN

      const chunk = new TextEncoder().encode('x'.repeat(9 * 1024))

      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(chunk)
          controller.enqueue(chunk)
          controller.close()
        },
      })

      const req = new NextRequest('https://app.frontier.fi/api/log', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          origin: ALLOWED_ORIGIN,
        },
        body: stream,
        duplex: 'half',
      })

      const res = await handleClientErrorLogRequest(req)
      expect(res.status).toBe(400)
    })

    it('returns 400 on malformed JSON or empty unallowlisted objects', async () => {
      process.env.ALLOWED_ORIGINS = ALLOWED_ORIGIN

      expect(
        (await handleClientErrorLogRequest(createValidLogRequest('{not-valid-json'))).status
      ).toBe(400)

      expect(
        (await handleClientErrorLogRequest(createValidLogRequest({ foo: 'bar' }))).status
      ).toBe(400)
    })

    it('rate-limits per IP (preferring do-connecting-ip) and enforces the 120/min global cap', async () => {
      process.env.ALLOWED_ORIGINS = ALLOWED_ORIGIN
      vi.spyOn(console, 'error').mockImplementation(() => {})

      for (let i = 0; i < 20; i += 1) {
        const res = await handleClientErrorLogRequest(
          createValidLogRequest(
            { category: 'window-error', message: `err-${i}` },
            {
              'do-connecting-ip': '203.0.113.10',
              'x-forwarded-for': `198.51.100.${i}`,
            }
          )
        )

        expect(res.status).toBe(204)
      }

      const ipLimited = await handleClientErrorLogRequest(
        createValidLogRequest(
          { category: 'window-error', message: 'err-21' },
          {
            'do-connecting-ip': '203.0.113.10',
            'x-forwarded-for': '198.51.100.99',
          }
        )
      )

      expect(ipLimited.status).toBe(429)
      expect(ipLimited.headers.get('Retry-After')).toBeTruthy()

      for (let i = 0; i < 100; i += 1) {
        const res = await handleClientErrorLogRequest(
          createValidLogRequest(
            { category: 'window-error', message: `global-${i}` },
            { 'do-connecting-ip': `192.0.2.${i}` }
          )
        )

        expect(res.status).toBe(204)
      }

      const globalLimited = await handleClientErrorLogRequest(
        createValidLogRequest(
          { category: 'window-error', message: 'global-overflow' },
          { 'do-connecting-ip': '198.18.0.1' }
        )
      )

      expect(globalLimited.status).toBe(429)
    })

    it('uses the rightmost x-forwarded-for IP when do-connecting-ip is absent', async () => {
      process.env.ALLOWED_ORIGINS = ALLOWED_ORIGIN
      vi.spyOn(console, 'error').mockImplementation(() => {})

      // Varying leftmost forwarded entries still resolve to the rightmost proxy IP
      for (let i = 0; i < 20; i += 1) {
        const res = await handleClientErrorLogRequest(
          createValidLogRequest(
            { category: 'window-error', message: `xff-${i}` },
            { 'x-forwarded-for': `10.0.0.${i}, 203.0.113.77` }
          )
        )

        expect(res.status).toBe(204)
      }

      const limited = await handleClientErrorLogRequest(
        createValidLogRequest(
          { category: 'window-error', message: 'xff-overflow' },
          { 'x-forwarded-for': '10.0.0.99, 203.0.113.77' }
        )
      )

      expect(limited.status).toBe(429)
    })

    it('deduplicates identical client errors per IP for 60s without re-logging and returns 204', async () => {
      vi.useFakeTimers()
      process.env.ALLOWED_ORIGINS = ALLOWED_ORIGIN
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

      const payload = {
        category: 'react-query',
        errorName: 'ContractFunctionExecutionError',
        fingerprint: 'SwapLimit',
        flow: 'swap',
        url: 'https://app.frontier.fi/swap/ethereum/ETH/USDC',
        message: 'Execution reverted: SwapLimit(100, 90)',
      }

      // First hit from IP A -> logs
      expect(
        (
          await handleClientErrorLogRequest(
            createValidLogRequest(payload, { 'do-connecting-ip': '203.0.113.1' })
          )
        ).status
      ).toBe(204)

      expect(errorSpy).toHaveBeenCalledTimes(1)

      // Duplicate hit from IP A within 60s -> returns 204 without logging
      expect(
        (
          await handleClientErrorLogRequest(
            createValidLogRequest(payload, { 'do-connecting-ip': '203.0.113.1' })
          )
        ).status
      ).toBe(204)

      expect(errorSpy).toHaveBeenCalledTimes(1)

      // Same payload from IP B -> logs
      expect(
        (
          await handleClientErrorLogRequest(
            createValidLogRequest(payload, { 'do-connecting-ip': '203.0.113.2' })
          )
        ).status
      ).toBe(204)

      expect(errorSpy).toHaveBeenCalledTimes(2)

      // After 60s window expires -> IP A logs again
      vi.advanceTimersByTime(60_001)

      expect(
        (
          await handleClientErrorLogRequest(
            createValidLogRequest(payload, { 'do-connecting-ip': '203.0.113.1' })
          )
        ).status
      ).toBe(204)

      expect(errorSpy).toHaveBeenCalledTimes(3)
    })

    it('caps fatal and error-boundary errors to 1 level:error per IP per 10m and downgrades repeats to level:warn and severity:warn', async () => {
      vi.useFakeTimers()
      process.env.ALLOWED_ORIGINS = ALLOWED_ORIGIN
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

      // 1st fatal error from IP A -> level: error, severity: fatal
      const firstRes = await handleClientErrorLogRequest(
        createValidLogRequest(
          {
            category: 'react-query',
            severity: 'fatal',
            flow: 'swap',
            url: 'https://app.frontier.fi/swap/ethereum/ETH/USDC',
            message: 'Fatal swap error 1',
          },
          { 'do-connecting-ip': '203.0.113.50' }
        )
      )

      expect(firstRes.status).toBe(204)
      expect(errorSpy).toHaveBeenCalledTimes(1)
      expect(warnSpy).toHaveBeenCalledTimes(0)

      expect(JSON.parse(errorSpy.mock.calls[0]?.[0] as string)).toMatchObject({
        level: 'error',
        severity: 'fatal',
        flow: 'swap',
      })

      // 2nd distinct fatal error from IP A within 10m -> downgraded to level: warn AND severity: warn
      const secondRes = await handleClientErrorLogRequest(
        createValidLogRequest(
          {
            category: 'react-query',
            severity: 'fatal',
            flow: 'swap',
            url: 'https://app.frontier.fi/swap/ethereum/ETH/USDC',
            message: 'Fatal swap error 2',
          },
          { 'do-connecting-ip': '203.0.113.50' }
        )
      )

      expect(secondRes.status).toBe(204)
      expect(errorSpy).toHaveBeenCalledTimes(1)
      expect(warnSpy).toHaveBeenCalledTimes(1)

      expect(JSON.parse(warnSpy.mock.calls[0]?.[0] as string)).toMatchObject({
        level: 'warn',
        severity: 'warn',
        flow: 'swap',
        message: 'Fatal swap error 2',
      })

      // 3rd high-severity hit (error-boundary crash) from IP A within 10m -> also downgraded to level: warn, severity: warn
      const crashRes = await handleClientErrorLogRequest(
        createValidLogRequest(
          {
            category: 'error-boundary',
            url: 'https://app.frontier.fi/pools',
            message: 'Boundary crash from same IP',
          },
          { 'do-connecting-ip': '203.0.113.50' }
        )
      )

      expect(crashRes.status).toBe(204)
      expect(errorSpy).toHaveBeenCalledTimes(1)
      expect(warnSpy).toHaveBeenCalledTimes(2)

      expect(JSON.parse(warnSpy.mock.calls[1]?.[0] as string)).toMatchObject({
        level: 'warn',
        severity: 'warn',
        category: 'error-boundary',
      })

      // Distinct IP B -> still logs its 1st error-boundary crash at level: error
      const otherIpRes = await handleClientErrorLogRequest(
        createValidLogRequest(
          {
            category: 'global-error-boundary',
            url: 'https://app.frontier.fi/pools',
            message: 'Global boundary crash from IP B',
          },
          { 'do-connecting-ip': '203.0.113.51' }
        )
      )

      expect(otherIpRes.status).toBe(204)
      expect(errorSpy).toHaveBeenCalledTimes(2)

      expect(JSON.parse(errorSpy.mock.calls[1]?.[0] as string)).toMatchObject({
        level: 'error',
        category: 'global-error-boundary',
      })

      // After 10m window expires -> IP A logs at level: error again
      vi.advanceTimersByTime(10 * 60_000 + 1)

      const afterWindowRes = await handleClientErrorLogRequest(
        createValidLogRequest(
          {
            category: 'react-query',
            severity: 'fatal',
            flow: 'swap',
            url: 'https://app.frontier.fi/swap/ethereum/ETH/USDC',
            message: 'Fatal swap error after 10m',
          },
          { 'do-connecting-ip': '203.0.113.50' }
        )
      )

      expect(afterWindowRes.status).toBe(204)
      expect(errorSpy).toHaveBeenCalledTimes(3)

      expect(JSON.parse(errorSpy.mock.calls[2]?.[0] as string)).toMatchObject({
        level: 'error',
        severity: 'fatal',
      })
    })

    it('validates url, flow, and severity server-side and downgrades unmatched or no-path fatals', async () => {
      process.env.ALLOWED_ORIGINS = ALLOWED_ORIGIN
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

      // 1. Missing url -> drop flow, downgrade fatal to error
      await handleClientErrorLogRequest(
        createValidLogRequest(
          {
            category: 'react-query',
            severity: 'fatal',
            flow: 'swap',
            message: 'missing url fatal',
          },
          { 'do-connecting-ip': '198.51.100.1' }
        )
      )

      expect(JSON.parse(errorSpy.mock.calls[0]?.[0] as string)).toMatchObject({
        level: 'error',
        severity: 'error',
        message: 'missing url fatal',
      })

      expect(JSON.parse(errorSpy.mock.calls[0]?.[0] as string).flow).toBeUndefined()

      // 2. Foreign origin url -> drop flow, downgrade fatal to error
      await handleClientErrorLogRequest(
        createValidLogRequest(
          {
            category: 'react-query',
            severity: 'fatal',
            flow: 'swap',
            url: 'https://other.example.com/swap/ethereum',
            message: 'foreign url fatal',
          },
          { 'do-connecting-ip': '198.51.100.2' }
        )
      )

      expect(JSON.parse(errorSpy.mock.calls[1]?.[0] as string)).toMatchObject({
        level: 'error',
        severity: 'error',
      })

      expect(JSON.parse(errorSpy.mock.calls[1]?.[0] as string).flow).toBeUndefined()

      // 3. Allowed origin url whose path does not match claimed flow -> drop flow, downgrade fatal
      await handleClientErrorLogRequest(
        createValidLogRequest(
          {
            category: 'react-query',
            severity: 'fatal',
            flow: 'swap',
            url: 'https://app.frontier.fi/pools',
            message: 'mismatched flow fatal',
          },
          { 'do-connecting-ip': '198.51.100.3' }
        )
      )

      expect(JSON.parse(errorSpy.mock.calls[2]?.[0] as string)).toMatchObject({
        level: 'error',
        severity: 'error',
      })

      expect(JSON.parse(errorSpy.mock.calls[2]?.[0] as string).flow).toBeUndefined()

      // 4. Allowed origin critical flow with swap-no-paths error -> keep flow, downgrade fatal to error
      await handleClientErrorLogRequest(
        createValidLogRequest(
          {
            category: 'react-query',
            severity: 'fatal',
            flow: 'swap',
            url: 'https://app.frontier.fi/swap/ethereum/ETH/USDC',
            message: 'Must contain at least 1 path.',
          },
          { 'do-connecting-ip': '198.51.100.4' }
        )
      )

      expect(JSON.parse(errorSpy.mock.calls[3]?.[0] as string)).toMatchObject({
        level: 'error',
        severity: 'error',
        flow: 'swap',
      })

      // 5. Legitimate tx-receipt-timeout fatal on non-flow allowed-origin page -> remains fatal
      await handleClientErrorLogRequest(
        createValidLogRequest(
          {
            category: 'tx-receipt-timeout',
            severity: 'fatal',
            url: 'https://app.frontier.fi/pools',
            message: 'Timed out waiting for receipt',
          },
          { 'do-connecting-ip': '198.51.100.5' }
        )
      )

      expect(JSON.parse(errorSpy.mock.calls[4]?.[0] as string)).toMatchObject({
        level: 'error',
        severity: 'fatal',
        category: 'tx-receipt-timeout',
      })
    })
  })
})

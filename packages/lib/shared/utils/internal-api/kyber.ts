import { PROJECT_CONFIG } from '@repo/lib/config/getProjectConfig'
import { NextRequest } from 'next/server'
import { logServerEvent, stripServerSecrets } from '../server-log'
import {
  createBadRequestResponse,
  createForbiddenResponse,
  getAllowedOrigins,
  isAllowedOrigin,
} from './errors'
import { createRateLimiter, createTooManyRequestsResponse } from './rate-limit'

export const KYBER_GATEWAY_API_URL = 'https://api.kyberswap.com/swap'
export const KYBER_PUBLIC_API_URL = 'https://aggregator-api.kyberswap.com'

const ALLOWED_KYBER_CHAINS = new Set<string>(['ethereum', 'base', 'monad'])
const EVM_ADDRESS_REGEX = /^0x[0-9a-fA-F]{40}$/
const POSITIVE_INT_REGEX = /^[1-9]\d{0,77}$/

const MAX_BUILD_BODY_BYTES = 64 * 1024
const UPSTREAM_TIMEOUT_MS = 15_000
const MAX_QUEUE_WAIT_MS = 8_000
const UPSTREAM_MAX_RETRIES = 1

// Short-TTL route cache + in-flight deduplication (KyberSwap routes stay fresh 5-10s).
export const KYBER_ROUTE_CACHE_TTL_MS = 2_000
const MAX_ROUTE_CACHE_ENTRIES = 500

// Whitelisted X-Api-Key tier is 6 rps globally across all users; pace at 5 req / 1.05s for headroom.
export const KYBER_KEYED_MAX_REQUESTS = 5
export const KYBER_KEYED_WINDOW_MS = 1_050

// Keyless local-dev fallback uses public aggregator-api (20 req / 10s).
export const KYBER_PUBLIC_MAX_REQUESTS = 16
export const KYBER_PUBLIC_WINDOW_MS = 10_000

// Per-IP / global inbound rate limits to prevent a single IP from starving the shared 6 rps key.
export const KYBER_RATE_LIMIT_WINDOW_MS = 10_000
export const KYBER_RATE_LIMIT_PER_IP = 30
export const KYBER_RATE_LIMIT_GLOBAL = 55

const kyberRateLimiter = createRateLimiter({
  windowMs: KYBER_RATE_LIMIT_WINDOW_MS,
  maxPerIp: KYBER_RATE_LIMIT_PER_IP,
  maxGlobal: KYBER_RATE_LIMIT_GLOBAL,
})

type CachedRouteResponse = {
  status: number
  bodyText: string
  expiresAt: number
}

const routeCache = new Map<string, CachedRouteResponse>()

type InFlightRouteEntry = {
  promise: Promise<{ status: number; bodyText: string; retryAfter?: string }>
  controller: AbortController
  activeCallers: number
}

const inFlightRouteRequests = new Map<string, InFlightRouteEntry>()

let dispatchedAt: number[] = []
let blockedUntil = 0
let pacerTail: Promise<void> = Promise.resolve()
let warnedMissingProdKey = false

export function resetKyberProxyForTests(): void {
  kyberRateLimiter.reset()
  routeCache.clear()
  inFlightRouteRequests.clear()
  dispatchedAt = []
  blockedUntil = 0
  pacerTail = Promise.resolve()
  warnedMissingProdKey = false
}

class QueueOverloadedError extends Error {
  constructor(public readonly retryAfterSeconds: number) {
    super('KyberSwap proxy queue overloaded')
    this.name = 'QueueOverloadedError'
  }
}

function createAbortError() {
  return new DOMException('The operation was aborted.', 'AbortError')
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(createAbortError())

  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer)
      reject(createAbortError())
    }

    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)

    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

function raceWithAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise
  if (signal.aborted) return Promise.reject(createAbortError())

  return new Promise((resolve, reject) => {
    const onAbort = () => reject(createAbortError())
    signal.addEventListener('abort', onAbort, { once: true })

    promise.then(
      value => {
        signal.removeEventListener('abort', onAbort)
        resolve(value)
      },
      error => {
        signal.removeEventListener('abort', onAbort)
        reject(error)
      }
    )
  })
}

type UpstreamConfig = {
  baseUrl: string
  headers: Record<string, string>
  maxRequests: number
  windowMs: number
  hasApiKey: boolean
}

function getUpstreamConfig(chain: string, isPost: boolean): UpstreamConfig {
  const apiKey = process.env.KYBER_API_KEY?.trim() || ''

  if (apiKey) {
    // KyberSwap requirement: drop `x-client-id` when sending `X-Api-Key` to api.kyberswap.com/swap.
    return {
      baseUrl: `${KYBER_GATEWAY_API_URL}/${chain}/api/v1`,
      headers: {
        accept: 'application/json',
        'X-Api-Key': apiKey,
        ...(isPost ? { 'content-type': 'application/json' } : {}),
      },
      maxRequests: KYBER_KEYED_MAX_REQUESTS,
      windowMs: KYBER_KEYED_WINDOW_MS,
      hasApiKey: true,
    }
  }

  if (process.env.NEXT_PUBLIC_APP_ENV === 'prod' && !warnedMissingProdKey) {
    warnedMissingProdKey = true

    logServerEvent({
      level: 'error',
      source: 'kyber-proxy',
      chain,
      message: 'KYBER_API_KEY is missing in production; falling back to public KyberSwap endpoint',
    })
  }

  const clientId = PROJECT_CONFIG.kyberswap?.clientId

  return {
    baseUrl: `${KYBER_PUBLIC_API_URL}/${chain}/api/v1`,
    headers: {
      accept: 'application/json',
      ...(isPost ? { 'content-type': 'application/json' } : {}),
      ...(clientId ? { 'x-client-id': clientId } : {}),
    },
    maxRequests: KYBER_PUBLIC_MAX_REQUESTS,
    windowMs: KYBER_PUBLIC_WINDOW_MS,
    hasApiKey: false,
  }
}

function msUntilNextUpstreamSlot(now: number, maxRequests: number, windowMs: number): number {
  dispatchedAt = dispatchedAt.filter(timestamp => now - timestamp < windowMs)

  const windowWait = dispatchedAt.length >= maxRequests ? dispatchedAt[0]! + windowMs - now : 0

  return Math.max(0, blockedUntil - now, windowWait)
}

async function waitForUpstreamSlot(
  maxRequests: number,
  windowMs: number,
  signal?: AbortSignal
): Promise<void> {
  if (signal?.aborted) throw createAbortError()

  const previous = pacerTail
  let release!: () => void

  pacerTail = new Promise<void>(resolve => {
    release = resolve
  })

  try {
    await raceWithAbort(previous, signal)
    if (signal?.aborted) throw createAbortError()

    let waitMs = msUntilNextUpstreamSlot(Date.now(), maxRequests, windowMs)

    while (waitMs > 0) {
      if (waitMs > MAX_QUEUE_WAIT_MS) {
        throw new QueueOverloadedError(Math.max(1, Math.ceil(waitMs / 1000)))
      }

      await sleepWithAbort(waitMs, signal)
      waitMs = msUntilNextUpstreamSlot(Date.now(), maxRequests, windowMs)
    }

    if (signal?.aborted) throw createAbortError()
    dispatchedAt.push(Date.now())
  } finally {
    // Only release our tail after `previous` completes so an early abort never breaks FIFO mutual exclusion.
    void previous.then(release)
  }
}

function parseRetryAfterMs(response: Response, fallbackMs: number): number {
  const raw =
    response.headers.get('retry-after')?.trim() ||
    response.headers.get('x-ratelimit-reset-after')?.trim()

  if (raw) {
    const seconds = Number(raw)

    if (Number.isFinite(seconds) && seconds > 0) {
      return Math.min(10_000, Math.max(500, Math.ceil(seconds * 1000)))
    }
  }

  return fallbackMs
}

function combineFetchSignal(requestSignal?: AbortSignal): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(UPSTREAM_TIMEOUT_MS)
  if (!requestSignal) return timeoutSignal
  return AbortSignal.any([requestSignal, timeoutSignal])
}

async function fetchKyberUpstream(
  url: string,
  config: UpstreamConfig,
  init: { method: 'GET' | 'POST'; body?: string; signal?: AbortSignal },
  attempt = 0
): Promise<{ status: number; bodyText: string; retryAfter?: string }> {
  await waitForUpstreamSlot(config.maxRequests, config.windowMs, init.signal)

  const response = await fetch(url, {
    method: init.method,
    headers: config.headers,
    body: init.body,
    signal: combineFetchSignal(init.signal),
    next: {
      revalidate: 0,
    },
  })

  if (response.status === 429) {
    const backoffMs = parseRetryAfterMs(response, config.windowMs)
    blockedUntil = Math.max(blockedUntil, Date.now() + backoffMs)

    if (attempt < UPSTREAM_MAX_RETRIES && !init.signal?.aborted) {
      return fetchKyberUpstream(url, config, init, attempt + 1)
    }

    const bodyText = await response.text()

    return {
      status: 429,
      bodyText,
      retryAfter: String(Math.max(1, Math.ceil(backoffMs / 1000))),
    }
  }

  const bodyText = await response.text()
  return { status: response.status, bodyText }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

async function readStreamedBodyWithCap(
  request: NextRequest,
  maxBytes: number
): Promise<{ ok: true; text: string } | { ok: false; status: 400 | 413; message: string }> {
  const contentLength = request.headers.get('content-length')

  if (contentLength && Number(contentLength) > maxBytes) {
    return { ok: false, status: 413, message: 'Request body too large' }
  }

  if (!request.body) {
    return { ok: true, text: '' }
  }

  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let totalBytes = 0

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break

      if (value) {
        totalBytes += value.byteLength

        if (totalBytes > maxBytes) {
          await reader.cancel().catch(() => {})
          return { ok: false, status: 413, message: 'Request body too large' }
        }

        chunks.push(value)
      }
    }
  } catch {
    return { ok: false, status: 400, message: 'Invalid JSON request body' }
  }

  const combined = new Uint8Array(totalBytes)
  let offset = 0

  for (const chunk of chunks) {
    combined.set(chunk, offset)
    offset += chunk.byteLength
  }

  return { ok: true, text: new TextDecoder().decode(combined) }
}

function setRouteCacheEntry(cacheKey: string, entry: CachedRouteResponse): void {
  const now = Date.now()

  if (routeCache.size >= MAX_ROUTE_CACHE_ENTRIES) {
    for (const [key, cached] of routeCache) {
      if (now >= cached.expiresAt) {
        routeCache.delete(key)
      }
    }

    while (routeCache.size >= MAX_ROUTE_CACHE_ENTRIES) {
      const oldestKey = routeCache.keys().next().value
      if (oldestKey === undefined) break
      routeCache.delete(oldestKey)
    }
  }

  routeCache.set(cacheKey, entry)
}

function isCacheableKyberSuccess(status: number, bodyText: string): boolean {
  if (status !== 200) return false

  try {
    const parsed = JSON.parse(bodyText) as { code?: unknown; data?: unknown }
    return parsed.code === 0 && Boolean(parsed.data)
  } catch {
    return false
  }
}

function createJsonProxyResponse(status: number, bodyText: string, retryAfter?: string): Response {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'cache-control': 'no-store',
    ...(retryAfter ? { 'Retry-After': retryAfter } : {}),
  }

  return new Response(bodyText, { status, headers })
}

function logUpstreamFailure(endpoint: 'routes' | 'build', chain: string, status: number): void {
  const level = status === 400 || status === 404 || status === 422 ? 'warn' : 'error'

  logServerEvent({
    level,
    source: 'kyber-proxy',
    status,
    chain,
    message: `[kyber-proxy] ${chain} ${endpoint} HTTP ${status}`,
  })
}

export async function getKyberRouteProxy(request: NextRequest): Promise<Response> {
  if (!isAllowedOrigin(request, getAllowedOrigins())) {
    return createForbiddenResponse()
  }

  const searchParams = request.nextUrl.searchParams
  const chain = searchParams.get('chain')?.trim().toLowerCase() || ''

  if (!ALLOWED_KYBER_CHAINS.has(chain)) {
    return createBadRequestResponse('Unsupported chain')
  }

  const rateLimitResponse = kyberRateLimiter.consume(request, 1)
  if (rateLimitResponse) return rateLimitResponse

  const tokenIn = searchParams.get('tokenIn')?.trim() || ''
  const tokenOut = searchParams.get('tokenOut')?.trim() || ''
  const amountIn = searchParams.get('amountIn')?.trim() || ''
  const origin = searchParams.get('origin')?.trim() || undefined

  if (!EVM_ADDRESS_REGEX.test(tokenIn)) {
    return createBadRequestResponse('Invalid tokenIn address')
  }

  if (!EVM_ADDRESS_REGEX.test(tokenOut)) {
    return createBadRequestResponse('Invalid tokenOut address')
  }

  if (!POSITIVE_INT_REGEX.test(amountIn)) {
    return createBadRequestResponse('Invalid amountIn')
  }

  if (origin !== undefined && !EVM_ADDRESS_REGEX.test(origin)) {
    return createBadRequestResponse('Invalid origin address')
  }

  const cacheKey = `${chain}:${tokenIn.toLowerCase()}:${tokenOut.toLowerCase()}:${amountIn}:${origin?.toLowerCase() ?? ''}`
  const cached = routeCache.get(cacheKey)

  if (cached && Date.now() < cached.expiresAt) {
    return createJsonProxyResponse(cached.status, cached.bodyText)
  }

  const upstreamConfig = getUpstreamConfig(chain, false)

  const upstreamParams = new URLSearchParams({
    tokenIn,
    tokenOut,
    amountIn,
    ...(origin ? { origin } : {}),
  })

  const upstreamUrl = `${upstreamConfig.baseUrl}/routes?${upstreamParams.toString()}`

  try {
    let entry = inFlightRouteRequests.get(cacheKey)

    if (!entry || entry.controller.signal.aborted) {
      const controller = new AbortController()

      const promise = (async () => {
        const outcome = await fetchKyberUpstream(upstreamUrl, upstreamConfig, {
          method: 'GET',
          signal: controller.signal,
        })

        if (isCacheableKyberSuccess(outcome.status, outcome.bodyText)) {
          setRouteCacheEntry(cacheKey, {
            status: outcome.status,
            bodyText: outcome.bodyText,
            expiresAt: Date.now() + KYBER_ROUTE_CACHE_TTL_MS,
          })
        }

        return outcome
      })().finally(() => {
        if (inFlightRouteRequests.get(cacheKey)?.promise === promise) {
          inFlightRouteRequests.delete(cacheKey)
        }
      })

      // Prevent unhandledRejection when all callers abort before the shared fetch settles.
      promise.catch(() => {})

      entry = { promise, controller, activeCallers: 0 }
      inFlightRouteRequests.set(cacheKey, entry)
    }

    entry.activeCallers += 1
    let callerReleased = false

    const releaseCaller = (wasAborted: boolean) => {
      if (callerReleased) return
      callerReleased = true
      entry.activeCallers -= 1

      if (wasAborted && entry.activeCallers <= 0) {
        if (inFlightRouteRequests.get(cacheKey) === entry) {
          inFlightRouteRequests.delete(cacheKey)
        }

        entry.controller.abort()
      }
    }

    const onCallerAbort = () => releaseCaller(true)
    request.signal?.addEventListener('abort', onCallerAbort, { once: true })

    let outcome: { status: number; bodyText: string; retryAfter?: string }

    try {
      outcome = await raceWithAbort(entry.promise, request.signal)
    } finally {
      request.signal?.removeEventListener('abort', onCallerAbort)
      releaseCaller(Boolean(request.signal?.aborted))
    }

    if (outcome.status < 200 || outcome.status >= 300) {
      logUpstreamFailure('routes', chain, outcome.status)
    }

    return createJsonProxyResponse(outcome.status, outcome.bodyText, outcome.retryAfter)
  } catch (error) {
    if (error instanceof QueueOverloadedError) {
      return createTooManyRequestsResponse(error.retryAfterSeconds)
    }

    if (request.signal?.aborted) {
      return new Response(null, { status: 499 })
    }

    const rawMessage = error instanceof Error ? error.message : String(error)

    logServerEvent({
      level: 'error',
      source: 'kyber-proxy',
      status: 502,
      chain,
      errorName: error instanceof Error ? error.name : undefined,
      message: stripServerSecrets(rawMessage),
    })

    return Response.json(
      { error: 'Upstream KyberSwap route request failed' },
      { status: 502, headers: { 'cache-control': 'no-store' } }
    )
  }
}

export async function postKyberBuildProxy(request: NextRequest): Promise<Response> {
  if (!isAllowedOrigin(request, getAllowedOrigins())) {
    return createForbiddenResponse()
  }

  const rateLimitResponse = kyberRateLimiter.consume(request, 1)
  if (rateLimitResponse) return rateLimitResponse

  const contentType = request.headers.get('content-type') || ''

  if (!contentType.toLowerCase().startsWith('application/json')) {
    return Response.json(
      { error: 'Unsupported Content-Type; expected application/json' },
      { status: 415 }
    )
  }

  const bodyResult = await readStreamedBodyWithCap(request, MAX_BUILD_BODY_BYTES)

  if (!bodyResult.ok) {
    return Response.json({ error: bodyResult.message }, { status: bodyResult.status })
  }

  let parsedBody: unknown

  try {
    parsedBody = JSON.parse(bodyResult.text)
  } catch {
    return createBadRequestResponse('Invalid JSON request body')
  }

  if (!isPlainObject(parsedBody)) {
    return createBadRequestResponse('Invalid JSON request body')
  }

  const chain = typeof parsedBody.chain === 'string' ? parsedBody.chain.trim().toLowerCase() : ''

  if (!ALLOWED_KYBER_CHAINS.has(chain)) {
    return createBadRequestResponse('Unsupported chain')
  }

  const { routeSummary, sender, recipient, slippageTolerance, deadline, origin } = parsedBody

  if (
    !isPlainObject(routeSummary) ||
    typeof routeSummary.tokenIn !== 'string' ||
    typeof routeSummary.tokenOut !== 'string' ||
    typeof routeSummary.amountIn !== 'string' ||
    typeof routeSummary.amountOut !== 'string'
  ) {
    return createBadRequestResponse('Invalid routeSummary')
  }

  if (typeof sender !== 'string' || !EVM_ADDRESS_REGEX.test(sender)) {
    return createBadRequestResponse('Invalid sender address')
  }

  if (typeof recipient !== 'string' || !EVM_ADDRESS_REGEX.test(recipient)) {
    return createBadRequestResponse('Invalid recipient address')
  }

  if (
    slippageTolerance !== undefined &&
    (typeof slippageTolerance !== 'number' ||
      !Number.isFinite(slippageTolerance) ||
      slippageTolerance < 0 ||
      slippageTolerance > 2000)
  ) {
    return createBadRequestResponse('Invalid slippageTolerance')
  }

  if (
    deadline !== undefined &&
    (typeof deadline !== 'number' || !Number.isSafeInteger(deadline) || deadline <= 0)
  ) {
    return createBadRequestResponse('Invalid deadline')
  }

  if (origin !== undefined && (typeof origin !== 'string' || !EVM_ADDRESS_REGEX.test(origin))) {
    return createBadRequestResponse('Invalid origin address')
  }

  const clientId = PROJECT_CONFIG.kyberswap?.clientId
  const upstreamConfig = getUpstreamConfig(chain, true)

  const upstreamBody = JSON.stringify({
    routeSummary,
    sender,
    recipient,
    ...(slippageTolerance !== undefined ? { slippageTolerance } : {}),
    ...(deadline !== undefined ? { deadline } : {}),
    ...(origin !== undefined ? { origin } : {}),
    ...(clientId ? { source: clientId } : {}),
  })

  try {
    const outcome = await fetchKyberUpstream(
      `${upstreamConfig.baseUrl}/route/build`,
      upstreamConfig,
      {
        method: 'POST',
        body: upstreamBody,
        signal: request.signal,
      }
    )

    if (outcome.status < 200 || outcome.status >= 300) {
      logUpstreamFailure('build', chain, outcome.status)
    }

    return createJsonProxyResponse(outcome.status, outcome.bodyText, outcome.retryAfter)
  } catch (error) {
    if (error instanceof QueueOverloadedError) {
      return createTooManyRequestsResponse(error.retryAfterSeconds)
    }

    if (request.signal?.aborted) {
      return new Response(null, { status: 499 })
    }

    const rawMessage = error instanceof Error ? error.message : String(error)

    logServerEvent({
      level: 'error',
      source: 'kyber-proxy',
      status: 502,
      chain,
      errorName: error instanceof Error ? error.name : undefined,
      message: stripServerSecrets(rawMessage),
    })

    return Response.json(
      { error: 'Upstream KyberSwap build request failed' },
      { status: 502, headers: { 'cache-control': 'no-store' } }
    )
  }
}

import { PROJECT_CONFIG } from '@repo/lib/config/getProjectConfig'
import type { AppChain } from '@repo/lib/shared/services/api/graphql-enums'
import { GqlChainValues } from '@repo/lib/shared/services/api/graphql-enums'
import { isSameAddress } from '@repo/lib/shared/utils/addresses'
import { Address, Hex } from 'viem'

/**
 * KyberSwap Aggregator API (https://docs.kyberswap.com/developer-guide/aggregator-api)
 *
 * Each route swaps one tokenIn -> one tokenOut through an official KyberSwap aggregator router.
 */
export const KYBER_AGGREGATOR_API_URL = 'https://aggregator-api.kyberswap.com'

// Native asset placeholder expected by KyberSwap for tokenIn/tokenOut
export const KYBER_NATIVE_ADDRESS = '0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE' as Address

// Official KyberSwap Aggregator router deployments (same deterministic addresses on Ethereum, Base, Monad)
export const KYBER_META_AGGREGATION_ROUTER_V2 =
  '0x6131B5fae19EA4f9D964eAc0408E4408b66337b5' as Address

export const KYBER_AGGREGATION_ROUTER_V3 = '0x6868d319c8c9a78f7d39dc3602c5c917315132d7' as Address

export const DEFAULT_KYBER_ALLOWED_ROUTERS: readonly Address[] = [
  KYBER_META_AGGREGATION_ROUTER_V2,
  KYBER_AGGREGATION_ROUTER_V3,
] as const

const KYBER_CHAIN_SLUGS: Partial<Record<AppChain, string>> = {
  [GqlChainValues.Mainnet]: 'ethereum',
  [GqlChainValues.Base]: 'base',
  [GqlChainValues.Monad]: 'monad',
}

export function getKyberChainSlug(chain: AppChain): string | undefined {
  return KYBER_CHAIN_SLUGS[chain]
}

export function isKyberSupportedChain(chain: AppChain): boolean {
  return !!getKyberChainSlug(chain)
}

export function getAllowedKyberRouters(): Address[] {
  return [...DEFAULT_KYBER_ALLOWED_ROUTERS, ...(PROJECT_CONFIG.kyberswap?.allowedRouters ?? [])]
}

export type KyberApiErrorCode =
  | 'NO_ROUTE'
  | 'RATE_LIMITED'
  | 'UNTRUSTED_ROUTER'
  | 'UNSUPPORTED_CALLDATA_ABI'
  | 'CALLDATA_MISMATCH'
  | 'API_ERROR'

export class KyberApiError extends Error {
  public readonly extra?: Record<string, unknown>

  constructor(
    public readonly code: KyberApiErrorCode,
    message: string,
    options?: { cause?: unknown; extra?: Record<string, unknown> }
  ) {
    super(message, options)
    this.name = 'KyberApiError'
    this.extra = options?.extra
  }
}

export function assertAllowedKyberRouter(
  routerAddress: Address | undefined,
  chain: AppChain
): Address {
  if (!routerAddress) {
    throw new KyberApiError(
      'UNTRUSTED_ROUTER',
      `KyberSwap did not return a router address on ${chain}`,
      {
        extra: {
          kyberErrorCode: 'UNTRUSTED_ROUTER',
          chain,
          routerAddress: null,
        },
      }
    )
  }

  const allowed = getAllowedKyberRouters()
  const isAllowed = allowed.some(candidate => isSameAddress(candidate, routerAddress))

  if (!isAllowed) {
    throw new KyberApiError(
      'UNTRUSTED_ROUTER',
      `Unexpected KyberSwap router address ${routerAddress} on ${chain}`,
      {
        extra: {
          kyberErrorCode: 'UNTRUSTED_ROUTER',
          chain,
          routerAddress,
        },
      }
    )
  }

  return routerAddress
}

// Opaque object returned by GET /routes that must be passed unchanged to POST /route/build
export type KyberRouteSummary = {
  tokenIn: string
  amountIn: string
  tokenOut: string
  amountOut: string
  [key: string]: unknown
}

export type KyberRoute = {
  routeSummary: KyberRouteSummary
  routerAddress: Address
}

export type KyberBuiltRoute = {
  amountIn: string
  amountOut: string
  data: Hex
  routerAddress: Address
  transactionValue: string
}

type KyberResponse<T> = { code: number; message: string; data?: T }

// Public API is rate limited (~3 req/s without an API key); space requests out cleanly.
const MIN_REQUEST_SPACING_MS = 350
let lastDispatchedAt = 0
let queueTail: Promise<void> = Promise.resolve()

export function resetKyberThrottleForTests() {
  lastDispatchedAt = 0
  queueTail = Promise.resolve()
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

async function waitForThrottleSlot(signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) throw createAbortError()

  const previous = queueTail
  let release!: () => void

  queueTail = new Promise<void>(resolve => {
    release = resolve
  })

  try {
    await previous
    if (signal?.aborted) throw createAbortError()

    const waitMs = Math.max(0, lastDispatchedAt + MIN_REQUEST_SPACING_MS - Date.now())
    if (waitMs > 0) await sleepWithAbort(waitMs, signal)

    if (signal?.aborted) throw createAbortError()
    lastDispatchedAt = Date.now()
  } finally {
    release()
  }
}

const NO_ROUTE_API_CODES = new Set([4000, 4008, 4221])

function classifyKyberError(status: number, json?: KyberResponse<unknown>): KyberApiErrorCode {
  if (status === 429) return 'RATE_LIMITED'

  const message = json?.message ?? ''

  if (
    status === 404 ||
    (json && NO_ROUTE_API_CODES.has(json.code)) ||
    /route not found|no route|insufficient liquidity/i.test(message)
  ) {
    return 'NO_ROUTE'
  }

  return 'API_ERROR'
}

async function kyberRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const signal = init?.signal ?? undefined
  await waitForThrottleSlot(signal)

  const clientId = PROJECT_CONFIG.kyberswap?.clientId

  const headers: Record<string, string> = {
    ...(clientId ? { 'x-client-id': clientId } : {}),
    ...(init?.body ? { 'content-type': 'application/json' } : {}),
  }

  let response: Response

  try {
    response = await fetch(url, {
      ...init,
      headers: {
        ...headers,
        ...init?.headers,
      },
    })
  } catch (error) {
    if (signal?.aborted || (error instanceof DOMException && error.name === 'AbortError')) {
      throw error
    }

    throw new KyberApiError(
      'API_ERROR',
      `KyberSwap request failed: ${error instanceof Error ? error.message : 'network error'}`,
      { cause: error }
    )
  }

  const json = (await response.json().catch(() => undefined)) as KyberResponse<T> | undefined

  if (!response.ok || !json || json.code !== 0 || !json.data) {
    const code = classifyKyberError(response.status, json)

    const message =
      code === 'RATE_LIMITED'
        ? 'KyberSwap rate limit reached. Please wait a moment and try again.'
        : `KyberSwap: ${json?.message || response.statusText || 'request failed'}`

    throw new KyberApiError(code, message)
  }

  return json.data
}

function baseUrl(chain: AppChain) {
  const slug = getKyberChainSlug(chain)
  if (!slug) throw new KyberApiError('API_ERROR', `KyberSwap does not support ${chain}`)
  return `${KYBER_AGGREGATOR_API_URL}/${slug}/api/v1`
}

export async function fetchKyberRoute({
  chain,
  tokenIn,
  tokenOut,
  amountIn,
  signal,
}: {
  chain: AppChain
  tokenIn: Address
  tokenOut: Address
  amountIn: bigint
  signal?: AbortSignal
}): Promise<KyberRoute> {
  const params = new URLSearchParams({
    tokenIn,
    tokenOut,
    amountIn: amountIn.toString(),
  })

  const route = await kyberRequest<KyberRoute>(`${baseUrl(chain)}/routes?${params.toString()}`, {
    signal,
  })

  assertAllowedKyberRouter(route.routerAddress, chain)
  return route
}

export async function buildKyberRoute({
  chain,
  routeSummary,
  account,
  slippageBps,
  deadline,
  signal,
}: {
  chain: AppChain
  routeSummary: KyberRouteSummary
  account: Address
  slippageBps: number
  deadline: bigint
  signal?: AbortSignal
}): Promise<KyberBuiltRoute> {
  const built = await kyberRequest<KyberBuiltRoute>(`${baseUrl(chain)}/route/build`, {
    method: 'POST',
    signal,
    body: JSON.stringify({
      routeSummary,
      sender: account,
      recipient: account,
      slippageTolerance: slippageBps,
      deadline: Number(deadline),
      ...(PROJECT_CONFIG.kyberswap?.clientId ? { source: PROJECT_CONFIG.kyberswap.clientId } : {}),
    }),
  })

  assertAllowedKyberRouter(built.routerAddress, chain)
  return built
}

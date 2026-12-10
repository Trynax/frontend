import { PROJECT_CONFIG } from '@repo/lib/config/getProjectConfig'
import type { CustomToken } from '@repo/lib/modules/tokens/token.types'
import type { GqlChain } from '@repo/lib/shared/services/api/generated/graphql'
import type { AppChain } from '@repo/lib/shared/services/api/graphql-enums'
import { GqlChainValues } from '@repo/lib/shared/services/api/graphql-enums'
import { isSameAddress } from '@repo/lib/shared/utils/addresses'
import { Address, Hex } from 'viem'

/**
 * Same-origin Next.js proxy endpoints for the KyberSwap Aggregator API
 * (https://docs.kyberswap.com/developer-guide/aggregator-api).
 *
 * The server proxy attaches the secret `X-Api-Key` header against `https://api.kyberswap.com/swap`
 * (dropping `x-client-id`), paces traffic under the shared 6 rps quota, and avoids browser CORS preflights.
 */
export const KYBER_PROXY_ROUTES_URL = '/api/kyber/routes'
export const KYBER_PROXY_BUILD_URL = '/api/kyber/build'
export const KYBER_PROXY_TOKENS_URL = '/api/kyber/tokens'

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
  amountInUsd?: string
  tokenOut: string
  amountOut: string
  amountOutUsd?: string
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

type KyberResponse<T> = { code?: number; message?: string; error?: string; data?: T }

export const KYBER_CLIENT_RETRY_DEFAULT_MS = 1_500
const KYBER_CLIENT_MAX_RETRY_DELAY_MS = 3_000
const KYBER_CLIENT_MAX_RETRIES = 1

function createAbortError() {
  return new DOMException('The operation was aborted.', 'AbortError')
}

function isAbort(error: unknown, signal?: AbortSignal): boolean {
  return Boolean(signal?.aborted) || (error instanceof DOMException && error.name === 'AbortError')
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

function parseClientRetryDelayMs(response: Response): number {
  const raw = response.headers.get('retry-after')?.trim()

  if (raw) {
    const seconds = Number(raw)

    if (Number.isFinite(seconds) && seconds > 0) {
      return Math.min(KYBER_CLIENT_MAX_RETRY_DELAY_MS, Math.max(500, Math.ceil(seconds * 1000)))
    }
  }

  return KYBER_CLIENT_RETRY_DEFAULT_MS
}

const NO_ROUTE_API_CODES = new Set([4000, 4008, 4221])

function classifyKyberError(status: number, json?: KyberResponse<unknown>): KyberApiErrorCode {
  if (status === 429) return 'RATE_LIMITED'

  const message = json?.message ?? ''

  if (
    status === 404 ||
    (json?.code !== undefined && NO_ROUTE_API_CODES.has(json.code)) ||
    /route not found|no route|insufficient liquidity/i.test(message)
  ) {
    return 'NO_ROUTE'
  }

  return 'API_ERROR'
}

async function kyberRequest<T>(url: string, init?: RequestInit, attempt = 0): Promise<T> {
  const signal = init?.signal ?? undefined
  if (signal?.aborted) throw createAbortError()

  const headers: Record<string, string> = {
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
    if (isAbort(error, signal)) throw error

    throw new KyberApiError(
      'API_ERROR',
      `KyberSwap request failed: ${error instanceof Error ? error.message : 'network error'}`,
      { cause: error }
    )
  }

  if (response.status === 429 && attempt < KYBER_CLIENT_MAX_RETRIES) {
    await sleepWithAbort(parseClientRetryDelayMs(response), signal)
    return kyberRequest<T>(url, init, attempt + 1)
  }

  const json = (await response.json().catch(() => undefined)) as KyberResponse<T> | undefined

  if (!response.ok || !json || json.code !== 0 || !json.data) {
    const code = classifyKyberError(response.status, json)

    const message =
      code === 'RATE_LIMITED'
        ? 'KyberSwap rate limit reached. Please wait a few seconds and try again.'
        : `KyberSwap: ${json?.message || json?.error || response.statusText || 'request failed'}`

    throw new KyberApiError(code, message)
  }

  return json.data
}

function requireKyberChainSlug(chain: AppChain): string {
  const slug = getKyberChainSlug(chain)
  if (!slug) throw new KyberApiError('API_ERROR', `KyberSwap does not support ${chain}`)
  return slug
}

export async function fetchKyberRoute({
  chain,
  tokenIn,
  tokenOut,
  amountIn,
  origin,
  signal,
}: {
  chain: AppChain
  tokenIn: Address
  tokenOut: Address
  amountIn: bigint
  origin?: Address
  signal?: AbortSignal
}): Promise<KyberRoute> {
  const slug = requireKyberChainSlug(chain)

  const params = new URLSearchParams({
    chain: slug,
    tokenIn,
    tokenOut,
    amountIn: amountIn.toString(),
    ...(origin ? { origin } : {}),
  })

  const route = await kyberRequest<KyberRoute>(`${KYBER_PROXY_ROUTES_URL}?${params.toString()}`, {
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
  origin,
  signal,
}: {
  chain: AppChain
  routeSummary: KyberRouteSummary
  account: Address
  slippageBps: number
  deadline: bigint
  origin?: Address
  signal?: AbortSignal
}): Promise<KyberBuiltRoute> {
  const slug = requireKyberChainSlug(chain)

  const built = await kyberRequest<KyberBuiltRoute>(KYBER_PROXY_BUILD_URL, {
    method: 'POST',
    signal,
    body: JSON.stringify({
      chain: slug,
      routeSummary,
      sender: account,
      recipient: account,
      slippageTolerance: slippageBps,
      deadline: Number(deadline),
      ...(origin ? { origin } : {}),
    }),
  })

  assertAllowedKyberRouter(built.routerAddress, chain)
  return built
}

export async function fetchKyberTokens({
  chain,
  signal,
}: {
  chain: GqlChain
  signal?: AbortSignal
}): Promise<CustomToken[]> {
  const slug = getKyberChainSlug(chain)
  if (!slug) return []

  if (signal?.aborted) throw createAbortError()

  let response: Response

  try {
    response = await fetch(`${KYBER_PROXY_TOKENS_URL}?chain=${encodeURIComponent(slug)}`, {
      signal,
    })
  } catch (error) {
    if (isAbort(error, signal)) throw error

    throw new KyberApiError(
      'API_ERROR',
      `KyberSwap token list request failed: ${error instanceof Error ? error.message : 'network error'}`,
      { cause: error }
    )
  }

  const json = (await response.json().catch(() => undefined)) as
    | {
        tokens?: {
          address: Address
          symbol: string
          name: string
          decimals: number
          chainId: number
          logoURI?: string
        }[]
      }
    | undefined

  if (!response.ok || !Array.isArray(json?.tokens)) {
    throw new KyberApiError(
      'API_ERROR',
      `KyberSwap token list request failed (${response.status || 'invalid response'})`
    )
  }

  return json.tokens.map(token => ({
    address: token.address,
    symbol: token.symbol,
    name: token.name,
    decimals: token.decimals,
    chain,
    chainId: token.chainId,
    logoURI: token.logoURI,
  }))
}

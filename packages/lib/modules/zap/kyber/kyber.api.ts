import { PROJECT_CONFIG } from '@repo/lib/config/getProjectConfig'
import type { AppChain } from '@repo/lib/shared/services/api/graphql-enums'
import { GqlChainValues } from '@repo/lib/shared/services/api/graphql-enums'
import { Address, Hex } from 'viem'

/**
 * KyberSwap Aggregator API (https://docs.kyberswap.com/developer-guide/aggregator-api)
 *
 * A route is always one token in -> one token out, executed by the MetaAggregationRouterV2.
 */
export const KYBER_AGGREGATOR_API_URL = 'https://aggregator-api.kyberswap.com'

// Native asset placeholder used by KyberSwap for tokenIn/tokenOut
export const KYBER_NATIVE_ADDRESS = '0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE' as Address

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

// Opaque object returned by GET /routes that must be sent back unchanged to POST /route/build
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

/*
  The public API is rate limited (~3 requests per second without an API key).
  Requests are spaced out so a multi-token zap quote does not get throttled.
*/
const MIN_REQUEST_SPACING_MS = 350
let nextRequestAt = 0

async function throttle() {
  const now = Date.now()
  const waitMs = Math.max(0, nextRequestAt - now)
  nextRequestAt = Math.max(now, nextRequestAt) + MIN_REQUEST_SPACING_MS
  if (waitMs > 0) await new Promise(resolve => setTimeout(resolve, waitMs))
}

async function kyberRequest<T>(url: string, init?: RequestInit): Promise<T> {
  await throttle()

  const response = await fetch(url, {
    ...init,
    headers: {
      'x-client-id': PROJECT_CONFIG.kyberswap?.clientId ?? '',
      ...(init?.body ? { 'content-type': 'application/json' } : {}),
      ...init?.headers,
    },
  })

  const json = (await response.json().catch(() => undefined)) as KyberResponse<T> | undefined

  if (!response.ok || !json || json.code !== 0 || !json.data) {
    throw new Error(`KyberSwap: ${json?.message || response.statusText || 'request failed'}`)
  }

  return json.data
}

function baseUrl(chain: AppChain) {
  const slug = getKyberChainSlug(chain)
  if (!slug) throw new Error(`KyberSwap does not support ${chain}`)
  return `${KYBER_AGGREGATOR_API_URL}/${slug}/api/v1`
}

export async function fetchKyberRoute({
  chain,
  tokenIn,
  tokenOut,
  amountIn,
}: {
  chain: AppChain
  tokenIn: Address
  tokenOut: Address
  amountIn: bigint
}): Promise<KyberRoute> {
  const params = new URLSearchParams({
    tokenIn,
    tokenOut,
    amountIn: amountIn.toString(),
  })

  return kyberRequest<KyberRoute>(`${baseUrl(chain)}/routes?${params.toString()}`)
}

export async function buildKyberRoute({
  chain,
  routeSummary,
  account,
  slippageBps,
  deadline,
}: {
  chain: AppChain
  routeSummary: KyberRouteSummary
  account: Address
  slippageBps: number
  deadline: bigint
}): Promise<KyberBuiltRoute> {
  return kyberRequest<KyberBuiltRoute>(`${baseUrl(chain)}/route/build`, {
    method: 'POST',
    body: JSON.stringify({
      routeSummary,
      sender: account,
      recipient: account,
      slippageTolerance: slippageBps,
      deadline: Number(deadline),
      source: PROJECT_CONFIG.kyberswap?.clientId,
    }),
  })
}

import { config } from '@repo/lib/config/app.config'
import { readRequestBodyWithCap } from '../../utils/internal-api/body'
import {
  createForbiddenResponse,
  getAllowedOrigins,
  isAllowedOrigin,
} from '../../utils/internal-api/errors'
import { createRateLimiter, getClientIp } from '../../utils/internal-api/rate-limit'
import { logServerEvent } from '../../utils/server-log'

const MAX_GRAPHQL_BODY_BYTES = 256 * 1024
const UPSTREAM_TIMEOUT_MS = 15_000
const GRAPHQL_4XX_ERROR_WINDOW_MS = 5 * 60_000
const MAX_4XX_ERROR_IP_ENTRIES = 5_000

export const GRAPHQL_RATE_LIMIT_PER_IP = 120
export const GRAPHQL_RATE_LIMIT_GLOBAL = 1_200

const GRAPHQL_CLIENT_ERROR_CODES = new Set<string>([
  'BAD_REQUEST',
  'BAD_USER_INPUT',
  'GRAPHQL_PARSE_FAILED',
  'OPERATION_RESOLUTION_FAILURE',
  'TOO_MANY_REQUESTS',
  'NOT_FOUND',
])

const GRAPHQL_ARMOR_LIMIT_PATTERNS = [
  /query cost limit/i,
  /depth limit/i,
  /aliases limit/i,
  /directives limit/i,
]

const graphqlRateLimiter = createRateLimiter({
  windowMs: 60_000,
  maxPerIp: GRAPHQL_RATE_LIMIT_PER_IP,
  maxGlobal: GRAPHQL_RATE_LIMIT_GLOBAL,
})

const perIp4xxErrorWindowMap = new Map<string, number>()

export function resetGraphqlProxyStateForTests(): void {
  graphqlRateLimiter.reset()
  perIp4xxErrorWindowMap.clear()
}

function shouldLog4xxAtErrorForIp(ip: string): boolean {
  const now = Date.now()
  const existingExpiresAt = perIp4xxErrorWindowMap.get(ip)

  if (existingExpiresAt !== undefined && now < existingExpiresAt) {
    return false
  }

  if (!perIp4xxErrorWindowMap.has(ip) && perIp4xxErrorWindowMap.size >= MAX_4XX_ERROR_IP_ENTRIES) {
    for (const [key, expiresAt] of perIp4xxErrorWindowMap) {
      if (now >= expiresAt) {
        perIp4xxErrorWindowMap.delete(key)
      }
    }

    while (perIp4xxErrorWindowMap.size >= MAX_4XX_ERROR_IP_ENTRIES) {
      const oldestKey = perIp4xxErrorWindowMap.keys().next().value
      if (oldestKey === undefined) break
      perIp4xxErrorWindowMap.delete(oldestKey)
    }
  }

  perIp4xxErrorWindowMap.set(ip, now + GRAPHQL_4XX_ERROR_WINDOW_MS)
  return true
}

function isGraphqlClientOrArmorError(
  operationName: string | undefined,
  graphqlCode: string | undefined,
  graphqlError: string | undefined
): boolean {
  if (!operationName) return true
  if (graphqlCode && GRAPHQL_CLIENT_ERROR_CODES.has(graphqlCode)) return true

  if (graphqlError && GRAPHQL_ARMOR_LIMIT_PATTERNS.some(pattern => pattern.test(graphqlError))) {
    return true
  }

  return false
}

function resolveUpstreamErrorLogLevel(
  status: number,
  clientIp: string,
  operationName: string | undefined,
  graphqlCode: string | undefined,
  graphqlError: string | undefined
): 'error' | 'warn' {
  if (status >= 500) return 'error'
  if (isGraphqlClientOrArmorError(operationName, graphqlCode, graphqlError)) return 'warn'

  return shouldLog4xxAtErrorForIp(clientIp) ? 'error' : 'warn'
}

function extractGraphqlErrorInfo(responseText: string): {
  graphqlError?: string
  graphqlCode?: string
} {
  try {
    const parsed = JSON.parse(responseText) as {
      errors?: Array<{ message?: unknown; extensions?: { code?: unknown } }>
    }

    if (!Array.isArray(parsed?.errors) || parsed.errors.length === 0) {
      return {}
    }

    const firstError = parsed.errors[0]

    const graphqlError =
      typeof firstError?.message === 'string' && firstError.message.length > 0
        ? firstError.message
        : undefined

    const graphqlCode =
      typeof firstError?.extensions?.code === 'string' && firstError.extensions.code.length > 0
        ? firstError.extensions.code
        : undefined

    return { graphqlError, graphqlCode }
  } catch {
    return {}
  }
}

/** Same-origin proxy for browser GraphQL. Avoids Apollo CSRF failing CORS preflight. */
export async function proxyGraphqlRequest(request: Request) {
  if (!isAllowedOrigin(request, getAllowedOrigins())) {
    return createForbiddenResponse()
  }

  const clientIp = getClientIp(request)
  const rateLimit = graphqlRateLimiter.check(clientIp)

  if (!rateLimit.allowed) {
    return Response.json(
      {
        errors: [
          {
            message: 'Too many requests',
            extensions: { code: 'TOO_MANY_REQUESTS' },
          },
        ],
      },
      {
        status: 429,
        headers: {
          'Retry-After': String(Math.max(1, rateLimit.retryAfterSeconds)),
        },
      }
    )
  }

  const contentType = request.headers.get('content-type') || ''

  if (!contentType.toLowerCase().startsWith('application/json')) {
    return Response.json(
      { errors: [{ message: 'Unsupported Content-Type; expected application/json' }] },
      { status: 415 }
    )
  }

  const bodyResult = await readRequestBodyWithCap(request, MAX_GRAPHQL_BODY_BYTES)

  if (!bodyResult.ok) {
    return bodyResult.reason === 'too_large'
      ? Response.json({ errors: [{ message: 'GraphQL request body too large' }] }, { status: 413 })
      : Response.json({ errors: [{ message: 'Invalid GraphQL request body' }] }, { status: 400 })
  }

  const body = bodyResult.text
  let operationName: string | undefined

  try {
    const parsedBody = JSON.parse(body) as { operationName?: unknown }

    if (typeof parsedBody?.operationName === 'string') {
      const trimmed = parsedBody.operationName.trim()

      if (trimmed.length > 0) {
        operationName = trimmed
      }
    }
  } catch {
    // Ignore non-JSON or malformed GraphQL payload parsing for logging metadata
  }

  try {
    const upstream = await fetch(config.apiUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body,
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    })

    const responseContentType = upstream.headers.get('content-type') || 'application/json'

    if (upstream.status >= 400) {
      const responseText = await upstream.text()
      const { graphqlError, graphqlCode } = extractGraphqlErrorInfo(responseText)
      const opLabel = operationName ?? 'unknown'

      const message = graphqlError
        ? `[graphql-proxy] ${opLabel} HTTP ${upstream.status}: ${graphqlError}`
        : `[graphql-proxy] ${opLabel} HTTP ${upstream.status}`

      const level = resolveUpstreamErrorLogLevel(
        upstream.status,
        clientIp,
        operationName,
        graphqlCode,
        graphqlError
      )

      logServerEvent({
        level,
        source: 'graphql-proxy',
        status: upstream.status,
        operationName,
        message,
        graphqlCode,
        graphqlError,
        apiUrl: config.apiUrl,
      })

      return new Response(responseText, {
        status: upstream.status,
        headers: {
          'content-type': responseContentType,
        },
      })
    }

    return new Response(upstream.body, {
      status: upstream.status,
      headers: {
        'content-type': responseContentType,
      },
    })
  } catch (error) {
    logServerEvent({
      level: 'error',
      source: 'graphql-proxy',
      status: 502,
      operationName,
      errorName: error instanceof Error ? error.name : undefined,
      message: error instanceof Error ? error.message : String(error),
      apiUrl: config.apiUrl,
    })

    return Response.json(
      { errors: [{ message: 'Upstream GraphQL request failed' }] },
      { status: 502 }
    )
  }
}

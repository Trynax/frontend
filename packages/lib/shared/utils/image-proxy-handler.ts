import { NextRequest, NextResponse } from 'next/server'
import { secondsToMilliseconds } from 'date-fns'
import { createRateLimiter } from './internal-api/rate-limit'
import { logServerEvent } from './server-log'

const MAX_IMAGE_URL_LENGTH = 2048

export const IMAGE_PROXY_RATE_LIMIT_PER_IP = 120
export const IMAGE_PROXY_RATE_LIMIT_GLOBAL = 600

const ALLOWED_IMAGE_HOSTS = new Set(['assets.coingecko.com', 'coin-images.coingecko.com'])

const ALLOWED_IMAGE_PATH_PREFIXES = [
  '/coins/images/',
  '/nft_contracts/images/',
  '/asset_platforms/images/',
  '/markets/images/',
]

const imageProxyRateLimiter = createRateLimiter({
  windowMs: 60_000,
  maxPerIp: IMAGE_PROXY_RATE_LIMIT_PER_IP,
  maxGlobal: IMAGE_PROXY_RATE_LIMIT_GLOBAL,
})

export function resetImageProxyRateLimiterForTests(): void {
  imageProxyRateLimiter.reset()
}

function isAllowedImagePath(pathname: string): boolean {
  return ALLOWED_IMAGE_PATH_PREFIXES.some(
    prefix => pathname.startsWith(prefix) && pathname.length > prefix.length
  )
}

const SUPPORTED_IMAGE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
  'image/avif',
])

function normalizeImageMimeType(rawContentType: string | null): string {
  if (!rawContentType) return 'image/png'
  return rawContentType.split(';')[0]?.trim().toLowerCase() || 'image/png'
}

function hasPathTraversal(rawUrl: string): boolean {
  const schemeEnd = rawUrl.indexOf('://')
  const authorityStart = schemeEnd === -1 ? 0 : schemeEnd + 3
  const pathStart = rawUrl.indexOf('/', authorityStart)
  if (pathStart === -1) return false

  const rawPath = rawUrl.slice(pathStart).split(/[?#]/, 1)[0] ?? ''

  return rawPath.split('/').some(segment => {
    try {
      return decodeURIComponent(segment) === '..'
    } catch {
      return segment === '..'
    }
  })
}

/**
 * Generic image proxy handler to avoid CORS issues with external images
 * Particularly useful for CoinGecko assets that don't have proper CORS headers
 */
export async function handleImageProxy(request: NextRequest) {
  const rateLimitResponse = imageProxyRateLimiter.consume(request)
  if (rateLimitResponse) return rateLimitResponse

  const { searchParams } = new URL(request.url)
  const imageUrl = searchParams.get('url')

  if (!imageUrl) {
    return NextResponse.json({ error: 'Missing URL parameter' }, { status: 400 })
  }

  if (imageUrl.length > MAX_IMAGE_URL_LENGTH || imageUrl.includes('\\')) {
    return NextResponse.json({ error: 'Invalid URL format' }, { status: 400 })
  }

  // Validate URL format and protocol
  let parsedUrl: URL

  try {
    parsedUrl = new URL(imageUrl)
  } catch {
    return NextResponse.json({ error: 'Invalid URL format' }, { status: 400 })
  }

  // Restrict to HTTPS only for security
  if (parsedUrl.protocol !== 'https:') {
    return NextResponse.json({ error: 'Only HTTPS URLs are allowed' }, { status: 400 })
  }

  if (parsedUrl.username || parsedUrl.password) {
    return NextResponse.json({ error: 'URL credentials are not allowed' }, { status: 400 })
  }

  if (parsedUrl.port !== '') {
    return NextResponse.json({ error: 'Custom ports are not allowed' }, { status: 400 })
  }

  if (hasPathTraversal(imageUrl)) {
    return NextResponse.json({ error: 'Invalid URL path' }, { status: 400 })
  }

  // Exact allowlist of permitted CoinGecko image CDN hostnames
  if (!ALLOWED_IMAGE_HOSTS.has(parsedUrl.hostname)) {
    return NextResponse.json({ error: 'Domain not allowed' }, { status: 403 })
  }

  if (!isAllowedImagePath(parsedUrl.pathname)) {
    return NextResponse.json({ error: 'Invalid URL path' }, { status: 400 })
  }

  parsedUrl.hash = ''
  const upstreamUrl = parsedUrl.toString()

  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), secondsToMilliseconds(10))

  try {
    const response = await fetch(upstreamUrl, {
      signal: controller.signal,
      redirect: 'manual', // Disable automatic redirects for security
      headers: {
        'User-Agent': 'ImageProxy/1.0', // Identify your proxy
      },
    })

    if (!response.ok) {
      const isUpstreamError = response.status >= 500 || response.status === 429

      logServerEvent({
        level: isUpstreamError ? 'error' : 'warn',
        source: 'image-proxy',
        status: response.status,
        imageUrl: upstreamUrl,
        message: `[image-proxy] HTTP ${response.status}`,
      })

      return NextResponse.json({ error: 'Failed to fetch image' }, { status: 502 })
    }

    // Check content size before buffering (limit to 10MB)
    const contentLength = response.headers.get('content-length')
    const maxSize = 10 * 1024 * 1024 // 10MB

    if (!contentLength) {
      return NextResponse.json({ error: 'Content-Length header required' }, { status: 400 })
    }

    if (contentLength && parseInt(contentLength) > maxSize) {
      return NextResponse.json({ error: 'Image too large' }, { status: 413 })
    }

    const contentType = normalizeImageMimeType(response.headers.get('content-type'))

    if (!SUPPORTED_IMAGE_MIME_TYPES.has(contentType)) {
      return NextResponse.json({ error: 'Unsupported image content type' }, { status: 415 })
    }

    const imageBuffer = await response.arrayBuffer()

    // Double-check actual buffer size
    if (imageBuffer.byteLength > maxSize) {
      return NextResponse.json({ error: 'Image too large' }, { status: 413 })
    }

    return new NextResponse(imageBuffer, {
      headers: {
        'Content-Type': contentType,
        'Cache-Control': 'public, max-age=86400, s-maxage=86400', // Cache for 24 hours
        'Access-Control-Allow-Origin': '*',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'X-Content-Type-Options': 'nosniff',
        'Content-Disposition': 'inline; filename="image"',
      },
    })
  } catch (error) {
    logServerEvent({
      level: 'error',
      source: 'image-proxy',
      imageUrl: upstreamUrl,
      message: error instanceof Error ? error.message : String(error),
    })

    if (error instanceof Error && error.name === 'AbortError') {
      return NextResponse.json({ error: 'Request timeout' }, { status: 504 })
    }

    return NextResponse.json({ error: 'Proxy failed' }, { status: 500 })
  } finally {
    clearTimeout(timeoutId)
  }
}

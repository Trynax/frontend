import { NextRequest } from 'next/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  handleImageProxy,
  IMAGE_PROXY_RATE_LIMIT_PER_IP,
  resetImageProxyRateLimiterForTests,
} from './image-proxy-handler'

function makeRequest(targetUrl: string, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(
    `https://example.com/api/proxy/image?url=${encodeURIComponent(targetUrl)}`,
    { headers }
  )
}

describe('handleImageProxy', () => {
  afterEach(() => {
    resetImageProxyRateLimiterForTests()
    vi.restoreAllMocks()
  })

  it('returns raster images with standard response headers and strips URL fragments before fetching', async () => {
    const bytes = new Uint8Array([137, 80, 78, 71])

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(bytes, {
        status: 200,
        headers: {
          'content-type': 'image/png; charset=binary',
          'content-length': String(bytes.byteLength),
        },
      })
    )

    const response = await handleImageProxy(
      makeRequest(
        'https://assets.coingecko.com:443/coins/images/1/small/token.png?123#@169.254.169.254/'
      )
    )

    expect(response.status).toBe(200)
    expect(response.headers.get('Content-Type')).toBe('image/png')
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff')
    expect(response.headers.get('Content-Security-Policy')).toBe("default-src 'none'; sandbox")

    expect(fetchSpy).toHaveBeenCalledWith(
      'https://assets.coingecko.com/coins/images/1/small/token.png?123',
      expect.objectContaining({ redirect: 'manual' })
    )
  })

  it('allows coin-images.coingecko.com', async () => {
    const bytes = new Uint8Array([137, 80, 78, 71])

    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(bytes, {
        status: 200,
        headers: {
          'content-type': 'image/png',
          'content-length': String(bytes.byteLength),
        },
      })
    )

    const response = await handleImageProxy(
      makeRequest('https://coin-images.coingecko.com/coins/images/1/small/token.png')
    )

    expect(response.status).toBe(200)
  })

  it('returns 415 when upstream content type is not a raster image format', async () => {
    const body = '<svg xmlns="http://www.w3.org/2000/svg"></svg>'

    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(body, {
        status: 200,
        headers: {
          'content-type': 'image/svg+xml',
          'content-length': String(body.length),
        },
      })
    )

    const response = await handleImageProxy(
      makeRequest('https://assets.coingecko.com/coins/images/1/small/token.svg')
    )

    expect(response.status).toBe(415)
  })

  it.each([
    ['custom port 8080', 'https://assets.coingecko.com:8080/x.png'],
    ['custom port 9999', 'https://assets.coingecko.com:9999/x.png'],
    [
      'backslash authority confusion',
      'https://assets.coingecko.com\\@169.254.169.254/latest/meta-data/',
    ],
    ['userinfo credentials', 'https://user:pass@assets.coingecko.com/x.png'],
    ['raw path traversal', 'https://assets.coingecko.com/../169.254.169.254/'],
    ['encoded path traversal', 'https://assets.coingecko.com/coins/%2e%2e/169.254.169.254/'],
    ['non-HTTPS protocol', 'http://assets.coingecko.com/x.png'],
    ['root path on CDN host', 'https://assets.coingecko.com/'],
    ['arbitrary top-level path on CDN host', 'https://assets.coingecko.com/x.png'],
    ['authority-like path on CDN host', 'https://assets.coingecko.com/@127.0.0.1/a.png'],
    ['bare allowed prefix with no asset', 'https://coin-images.coingecko.com/coins/images/'],
  ])('rejects %s with 400 before making an upstream fetch', async (_label, targetUrl) => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')

    const response = await handleImageProxy(makeRequest(targetUrl))

    expect(response.status).toBe(400)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it.each([
    'https://coingecko.com/x.png',
    'https://api.coingecko.com/api/v3/ping',
    'https://static.coingecko.com/s/missing_large.png',
    'https://notcoingecko.com/x.png',
  ])('rejects non-CDN hostname %s with 403 before fetching', async targetUrl => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')

    const response = await handleImageProxy(makeRequest(targetUrl))

    expect(response.status).toBe(403)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it.each([
    'https://assets.coingecko.com/coins/images/1/small/token.png',
    'https://assets.coingecko.com/nft_contracts/images/1/small/nft.png',
    'https://coin-images.coingecko.com/asset_platforms/images/279/small/ethereum.png',
    'https://assets.coingecko.com/markets/images/1/small/exchange.png',
  ])('allows CoinGecko CDN asset path %s', async targetUrl => {
    const bytes = new Uint8Array([137, 80, 78, 71])

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(bytes, {
        status: 200,
        headers: {
          'content-type': 'image/png',
          'content-length': String(bytes.byteLength),
        },
      })
    )

    const response = await handleImageProxy(makeRequest(targetUrl))
    expect(response.status).toBe(200)
  })

  it.each([302, 403, 404])(
    'logs upstream %i responses at warn level without emitting errors',
    async status => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
      const targetUrl = 'https://assets.coingecko.com/coins/images/1/small/missing.png'

      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(null, { status }))

      const response = await handleImageProxy(makeRequest(targetUrl))

      expect(response.status).toBe(502)
      expect(errorSpy).not.toHaveBeenCalled()
      expect(warnSpy).toHaveBeenCalledTimes(1)

      const logged = JSON.parse(String(warnSpy.mock.calls[0]?.[0]))

      expect(logged).toMatchObject({
        level: 'warn',
        source: 'image-proxy',
        status,
        message: `[image-proxy] HTTP ${status}`,
        imageUrl: targetUrl,
      })
    }
  )

  it.each([429, 500, 503])('logs upstream %i responses at error level', async status => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(null, { status }))

    const response = await handleImageProxy(
      makeRequest('https://assets.coingecko.com/coins/images/1/small/missing.png')
    )

    expect(response.status).toBe(502)
    expect(warnSpy).not.toHaveBeenCalled()
    expect(errorSpy).toHaveBeenCalledTimes(1)

    const logged = JSON.parse(String(errorSpy.mock.calls[0]?.[0]))

    expect(logged).toMatchObject({
      level: 'error',
      source: 'image-proxy',
      status,
      message: `[image-proxy] HTTP ${status}`,
    })
  })

  it('enforces per-IP rate limiting with 429 and Retry-After before fetching upstream', async () => {
    const bytes = new Uint8Array([137, 80, 78, 71])
    const targetUrl = 'https://assets.coingecko.com/coins/images/1/small/token.png'

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(
      async () =>
        new Response(bytes, {
          status: 200,
          headers: {
            'content-type': 'image/png',
            'content-length': String(bytes.byteLength),
          },
        })
    )

    for (let i = 0; i < IMAGE_PROXY_RATE_LIMIT_PER_IP; i += 1) {
      const res = await handleImageProxy(
        makeRequest(targetUrl, { 'do-connecting-ip': '203.0.113.88' })
      )

      expect(res.status).toBe(200)
    }

    const limitedRes = await handleImageProxy(
      makeRequest(targetUrl, { 'do-connecting-ip': '203.0.113.88' })
    )

    expect(limitedRes.status).toBe(429)
    expect(limitedRes.headers.get('Retry-After')).toBeTruthy()
    expect(fetchSpy).toHaveBeenCalledTimes(IMAGE_PROXY_RATE_LIMIT_PER_IP)
  })
})

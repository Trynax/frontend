const PROXY_IMAGE_HOSTS = new Set(['assets.coingecko.com', 'coin-images.coingecko.com'])

/**
 * Proxies external image URLs through the Next.js API to avoid CORS issues
 */
export function proxyExternalImageUrl(originalUrl: string): string {
  try {
    const url = new URL(originalUrl)

    if (
      url.protocol !== 'https:' ||
      url.port !== '' ||
      url.username !== '' ||
      url.password !== '' ||
      !PROXY_IMAGE_HOSTS.has(url.hostname)
    ) {
      return originalUrl
    }
  } catch {
    // Invalid URL, return as-is
    return originalUrl
  }

  return `/api/proxy/image?url=${encodeURIComponent(originalUrl)}`
}

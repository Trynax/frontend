import { tryGetSupportedChainSlug } from '@repo/lib/modules/chains/chain-slug.utils'
import { type NextRequest, NextResponse } from 'next/server'

function extractRouteChainSlug(pathname: string): string | null {
  const segments = pathname.split('/').filter(Boolean)
  const [root, chainSegment] = segments

  if (!chainSegment) return null

  if (root === 'pools' && segments.length >= 4) return chainSegment
  if (root === 'swap' && segments.length >= 2) return chainSegment
  if (root === 'portfolio' && segments.length === 2) return chainSegment

  return null
}

function safeDecodeSegment(segment: string): string | undefined {
  try {
    return decodeURIComponent(segment)
  } catch {
    return undefined
  }
}

/**
 * 1. Reject Next.js Server Action probe traffic before it reaches app-render.
 *    This application does not define any Server Actions (`'use server'`), so
 *    requests carrying a `Next-Action` header are automated scanner probes.
 * 2. Rewrite invalid or unsupported `[chain]` route slugs to `/not-found`
 *    before RSC streaming starts so callers receive a wire HTTP 404 + `noindex`
 *    without running root-layout data fetches.
 */
export function proxy(request: NextRequest) {
  if (request.headers.has('next-action')) {
    return new NextResponse('Invalid Server Action request.', {
      status: 400,
      headers: {
        'content-type': 'text/plain; charset=utf-8',
      },
    })
  }

  const rawChainSlug = extractRouteChainSlug(request.nextUrl.pathname)

  if (rawChainSlug !== null) {
    const decodedChainSlug = safeDecodeSegment(rawChainSlug)

    if (!decodedChainSlug || !tryGetSupportedChainSlug(decodedChainSlug)) {
      return NextResponse.rewrite(new URL('/not-found', request.url))
    }
  }

  return NextResponse.next()
}

export const config = {
  matcher: [
    {
      source: '/:path*',
      has: [{ type: 'header', key: 'next-action' }],
    },
    '/pools/:chain/:variant/:id/:rest*',
    '/swap/:chain/:rest*',
    '/portfolio/:chain',
  ],
}

import {
  getRewrittenUrl,
  isRewrite,
  unstable_doesMiddlewareMatch,
} from 'next/experimental/testing/server'
import { NextRequest } from 'next/server'
import { describe, expect, it, vi } from 'vitest'
import { onRequestError } from './instrumentation'
import { config, proxy } from './proxy'

describe('proxy and instrumentation scanner handling', () => {
  it('matches requests with a Next-Action header and chain-parameterized routes while skipping index routes', () => {
    expect(
      unstable_doesMiddlewareMatch({
        config,
        url: '/pools',
        headers: { 'next-action': 'y' },
      })
    ).toBe(true)

    expect(
      unstable_doesMiddlewareMatch({
        config,
        url: '/',
        headers: { 'next-action': 'y' },
      })
    ).toBe(true)

    for (const matchedUrl of [
      '/pools/%3C/script%3E%3Cscript%3Ealert(1)%3C/script%3E',
      '/pools/arbitrum/v3/0x123',
      '/pools/ethereum/v3/0x123/add-liquidity',
      '/swap/invalid',
      '/swap/arbitrum/USDC/WETH',
      '/portfolio/invalid',
      '/portfolio/sepolia',
    ]) {
      expect(unstable_doesMiddlewareMatch({ config, url: matchedUrl })).toBe(true)
    }

    for (const skippedUrl of ['/pools', '/pools/manifest.json', '/swap', '/portfolio', '/']) {
      expect(unstable_doesMiddlewareMatch({ config, url: skippedUrl })).toBe(false)
    }
  })

  it('returns 400 Invalid Server Action request from proxy() when Next-Action header is present', async () => {
    const response = proxy(
      new NextRequest('https://app.frontier.fi/pools/invalid/v3/0x123', {
        method: 'POST',
        headers: { 'next-action': 'y' },
      })
    )

    expect(response.status).toBe(400)
    expect(await response.text()).toBe('Invalid Server Action request.')
  })

  it('rewrites invalid or unsupported chain slugs to /not-found before streaming starts', () => {
    for (const invalidPath of [
      '/pools/%3C/script%3E%3Cscript%3Ealert(1)%3C/script%3E',
      '/pools/arbitrum/v3/0x123',
      '/pools/%ZZ/v3/0x123',
      '/swap/invalid',
      '/swap/arbitrum',
      '/swap/polygon/USDC/WETH',
      '/portfolio/invalid',
      '/portfolio/arbitrum',
    ]) {
      const response = proxy(new NextRequest(`https://app.frontier.fi${invalidPath}`))

      expect(isRewrite(response)).toBe(true)
      expect(getRewrittenUrl(response)).toBe('https://app.frontier.fi/not-found')
    }
  })

  it('passes through supported chain slugs and index paths untouched', () => {
    for (const validPath of [
      '/pools',
      '/pools/ethereum/v3/0x123',
      '/pools/base/v3/0x123/add-liquidity',
      '/pools/monad/v3/0x123',
      '/pools/sepolia/v3/0x123',
      '/swap',
      '/swap/ethereum',
      '/swap/base/USDC/WETH',
      '/portfolio',
      '/portfolio/sepolia',
    ]) {
      const response = proxy(new NextRequest(`https://app.frontier.fi${validPath}`))

      expect(isRewrite(response)).toBe(false)
      expect(response.headers.get('x-middleware-next')).toBe('1')
    }
  })

  it('ignores malformed Server Action and router state header scanner errors in onRequestError', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    onRequestError(
      new Error('The Server Reference ID did not match the expected format. Received "y".'),
      { path: '/pools', method: 'POST', headers: {} },
      {
        routerKind: 'App Router',
        routePath: '/pools',
        routeType: 'action',
        revalidateReason: undefined,
      }
    )

    onRequestError(
      new Error('The router state header was sent but could not be parsed.'),
      { path: '/pools', method: 'GET', headers: { 'next-router-state-tree': 'malformed' } },
      {
        routerKind: 'App Router',
        routePath: '/pools',
        routeType: 'render',
        revalidateReason: undefined,
      }
    )

    expect(errorSpy).not.toHaveBeenCalled()

    onRequestError(
      new Error('Unexpected SSR crash'),
      { path: '/pools', method: 'GET', headers: {} },
      {
        routerKind: 'App Router',
        routePath: '/pools',
        routeType: 'render',
        revalidateReason: undefined,
      }
    )

    expect(errorSpy).toHaveBeenCalledTimes(1)
    errorSpy.mockRestore()
  })
})

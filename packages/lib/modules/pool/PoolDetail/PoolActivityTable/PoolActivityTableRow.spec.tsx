import { ChakraProvider, extendTheme } from '@chakra-ui/react'
import { type AppChain, GqlChainValues } from '@repo/lib/shared/services/api/graphql-enums'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ReactNode } from 'react'
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'
import {
  PoolActivityAggregator,
  PoolActivityEl,
  PoolActivityMetaData,
} from '../PoolActivity/poolActivity.types'
import { PoolActivityTableRow } from './PoolActivityTableRow'

let mockChain: AppChain = GqlChainValues.Base

vi.mock('@repo/lib/shared/hooks/useCurrency', () => ({
  useCurrency: () => ({
    toCurrency: (value: string) => `$${value}`,
  }),
}))

vi.mock('../../PoolProvider', () => ({
  usePool: () => ({
    chain: mockChain,
  }),
}))

vi.mock('@repo/lib/modules/user/EnsOrAddress', () => ({
  EnsOrAddress: ({ userAddress }: { userAddress: string }) => <span>{userAddress}</span>,
}))

vi.mock('@repo/lib/modules/tokens/TokenIcon', () => ({
  TokenIcon: () => null,
}))

vi.mock('@repo/lib/shared/components/containers/FadeInOnView', () => ({
  default: ({ children }: { children: ReactNode }) => <>{children}</>,
}))

const testTheme = extendTheme({
  semanticTokens: {
    colors: {
      border: { base: '#333' },
      background: { level0: '#111', level2: '#1a1a1a', level3: '#222', level4: '#333' },
      font: { secondary: '#ccc', highlight: '#fff' },
      chart: {
        pool: {
          scatter: {
            swap: { label: 'linear-gradient(#000, #111)' },
            add: { label: 'linear-gradient(#000, #222)' },
            remove: { label: 'linear-gradient(#000, #333)' },
          },
        },
      },
    },
  },
})

const KYBERSWAP: PoolActivityAggregator = {
  id: 'aggregator_kyberswap',
  name: 'KyberSwap',
  logoUrl:
    'https://raw.githubusercontent.com/frontier-fi/metadata/main/aggregators/images/kyberswap.png',
  url: 'https://kyberswap.com',
}

const LIFI: PoolActivityAggregator = {
  id: 'aggregator_lifi',
  name: 'LI.FI',
  logoUrl:
    'https://raw.githubusercontent.com/frontier-fi/metadata/main/aggregators/images/lifi.png',
  url: 'https://li.fi',
}

const ONEINCH: PoolActivityAggregator = {
  id: 'aggregator_1inch',
  name: '1inch',
  logoUrl:
    'https://raw.githubusercontent.com/frontier-fi/metadata/main/aggregators/images/1inch.png',
  url: 'https://1inch.io',
}

const COWSWAP: PoolActivityAggregator = {
  id: 'aggregator_cowswap',
  name: 'CoW Swap',
  logoUrl:
    'https://raw.githubusercontent.com/frontier-fi/metadata/main/aggregators/images/cowswap.png',
  url: 'https://swap.cow.fi',
}

const RELAY: PoolActivityAggregator = {
  id: 'aggregator_relay',
  name: 'Relay',
  logoUrl:
    'https://raw.githubusercontent.com/frontier-fi/metadata/main/aggregators/images/relay.png',
  url: 'https://relay.link',
}

const DEFAULT_TX_HASH = '0xa15b4b4af6e56f337f01d125d1e93e2fc210e1da520fa5a10984ff42ce14cbc8'

function makeActivityEvent(overrides: Partial<PoolActivityMetaData> = {}): PoolActivityEl {
  return [
    1700000000,
    '42',
    {
      id: '0xswap1',
      tx: DEFAULT_TX_HASH,
      userAddress: '0xuser1',
      usdValue: '42',
      action: 'swap',
      tokens: [],
      ...overrides,
    },
  ]
}

describe('PoolActivityTableRow', () => {
  const originalAnimate = Element.prototype.animate

  beforeAll(() => {
    // happy-dom's Animation.cancel() rejects `.finished` with AbortError inside Chakra/motion-dom transitions.
    Element.prototype.animate = vi.fn().mockImplementation(() => {
      const anim: Record<string, unknown> = {
        finished: Promise.resolve(),
        cancel: vi.fn(),
        play: vi.fn(),
        pause: vi.fn(),
        reverse: vi.fn(),
        finish: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        onfinish: null,
        oncancel: null,
      }

      queueMicrotask(() => {
        if (typeof anim.onfinish === 'function') {
          ;(anim.onfinish as () => void)()
        }
      })

      return anim as unknown as Animation
    })
  })

  beforeEach(() => {
    mockChain = GqlChainValues.Base
  })

  afterAll(() => {
    Element.prototype.animate = originalAnimate
  })

  test('renders a focusable aggregator button and icon in the User column for single-aggregator swaps', () => {
    render(
      <ChakraProvider theme={testTheme}>
        <PoolActivityTableRow
          event={makeActivityEvent({
            action: 'swap',
            aggregators: [KYBERSWAP],
          })}
          keyValue={0}
        />
      </ChakraProvider>
    )

    const button = screen.getByRole('button', { name: 'Swapped via KyberSwap' })
    const userCellStack = screen.getByText('0xuser1').closest('.chakra-stack')
    const imgs = button.querySelectorAll('img')

    expect(userCellStack).toContainElement(button)
    expect(imgs).toHaveLength(1)
    expect(imgs[0]).toHaveAttribute('src', KYBERSWAP.logoUrl)
  })

  test('renders an external CoW Explorer link for direct CoW Swap swaps across supported chains', async () => {
    const { rerender } = render(
      <ChakraProvider theme={testTheme}>
        <PoolActivityTableRow
          event={makeActivityEvent({
            action: 'swap',
            aggregators: [COWSWAP],
          })}
          keyValue={0}
        />
      </ChakraProvider>
    )

    const baseLink = screen.getByRole('link', {
      name: 'Swapped via CoW Swap · View on CoW Explorer',
    })

    const userCellStack = screen.getByText('0xuser1').closest('.chakra-stack')

    expect(userCellStack).toContainElement(baseLink)
    expect(baseLink).toHaveAttribute('href', `https://explorer.cow.fi/base/tx/${DEFAULT_TX_HASH}`)
    expect(baseLink).toHaveAttribute('target', '_blank')
    expect(baseLink).toHaveAttribute('rel', 'noopener')
    expect(baseLink.querySelectorAll('img')).toHaveLength(1)
    expect(baseLink.querySelector('img')).toHaveAttribute('src', COWSWAP.logoUrl)

    fireEvent.focus(baseLink)

    expect(
      await screen.findByText('Swapped via CoW Swap · View on CoW Explorer')
    ).toBeInTheDocument()

    mockChain = GqlChainValues.Mainnet

    rerender(
      <ChakraProvider theme={testTheme}>
        <PoolActivityTableRow
          event={makeActivityEvent({
            action: 'swap',
            aggregators: [COWSWAP],
          })}
          keyValue={1}
        />
      </ChakraProvider>
    )

    const mainnetLink = screen.getByRole('link', {
      name: 'Swapped via CoW Swap · View on CoW Explorer',
    })

    expect(mainnetLink).toHaveAttribute('href', `https://explorer.cow.fi/tx/${DEFAULT_TX_HASH}`)
  })

  test('falls back to a non-link button when CoW Swap occurs on an unsupported chain or invalid tx hash', () => {
    mockChain = GqlChainValues.Monad

    const { rerender } = render(
      <ChakraProvider theme={testTheme}>
        <PoolActivityTableRow
          event={makeActivityEvent({
            action: 'swap',
            aggregators: [COWSWAP],
          })}
          keyValue={0}
        />
      </ChakraProvider>
    )

    expect(screen.getByRole('button', { name: 'Swapped via CoW Swap' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /CoW Explorer/i })).not.toBeInTheDocument()

    mockChain = GqlChainValues.Mainnet

    rerender(
      <ChakraProvider theme={testTheme}>
        <PoolActivityTableRow
          event={makeActivityEvent({
            action: 'swap',
            tx: '0x1234',
            aggregators: [COWSWAP],
          })}
          keyValue={1}
        />
      </ChakraProvider>
    )

    expect(screen.getByRole('button', { name: 'Swapped via CoW Swap' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /CoW Explorer/i })).not.toBeInTheDocument()
  })

  test('renders an overlapping icon stack with combined route label for multi-hop meta-aggregator swaps', async () => {
    const { rerender } = render(
      <ChakraProvider theme={testTheme}>
        <PoolActivityTableRow
          event={makeActivityEvent({
            action: 'swap',
            aggregators: [KYBERSWAP, ONEINCH],
          })}
          keyValue={0}
        />
      </ChakraProvider>
    )

    const twoHopButton = screen.getByRole('button', { name: 'Swapped via KyberSwap → 1inch' })
    const twoHopImgs = twoHopButton.querySelectorAll('img')
    expect(twoHopImgs).toHaveLength(2)
    expect(twoHopImgs[0]).toHaveAttribute('src', KYBERSWAP.logoUrl)
    expect(twoHopImgs[1]).toHaveAttribute('src', ONEINCH.logoUrl)

    fireEvent.focus(twoHopButton)
    expect(await screen.findByText('Swapped via KyberSwap → 1inch')).toBeInTheDocument()

    rerender(
      <ChakraProvider theme={testTheme}>
        <PoolActivityTableRow
          event={makeActivityEvent({
            action: 'swap',
            aggregators: [LIFI, ONEINCH],
          })}
          keyValue={1}
        />
      </ChakraProvider>
    )

    const lifiLink = screen.getByRole('link', {
      name: 'Swapped via LI.FI → 1inch · View on LI.FI Scan',
    })

    expect(lifiLink).toHaveAttribute('href', `https://scan.li.fi/tx/${DEFAULT_TX_HASH}`)
    expect(lifiLink).toHaveAttribute('target', '_blank')

    const lifiImgs = lifiLink.querySelectorAll('img')
    expect(lifiImgs).toHaveLength(2)
    expect(lifiImgs[0]).toHaveAttribute('src', LIFI.logoUrl)
    expect(lifiImgs[1]).toHaveAttribute('src', ONEINCH.logoUrl)

    rerender(
      <ChakraProvider theme={testTheme}>
        <PoolActivityTableRow
          event={makeActivityEvent({
            action: 'swap',
            aggregators: [RELAY, KYBERSWAP],
          })}
          keyValue={2}
        />
      </ChakraProvider>
    )

    const relayLink = screen.getByRole('link', {
      name: 'Swapped via Relay → KyberSwap · View on Relay',
    })

    expect(relayLink).toHaveAttribute('href', `https://relay.link/transaction/${DEFAULT_TX_HASH}`)
    expect(relayLink).toHaveAttribute('target', '_blank')

    rerender(
      <ChakraProvider theme={testTheme}>
        <PoolActivityTableRow
          event={makeActivityEvent({
            action: 'swap',
            aggregators: [COWSWAP, LIFI, ONEINCH],
          })}
          keyValue={3}
        />
      </ChakraProvider>
    )

    const threeHopLink = screen.getByRole('link', {
      name: 'Swapped via CoW Swap → LI.FI → 1inch · View on CoW Explorer',
    })

    expect(threeHopLink).toHaveAttribute(
      'href',
      `https://explorer.cow.fi/base/tx/${DEFAULT_TX_HASH}`
    )

    expect(threeHopLink).toHaveAttribute('target', '_blank')

    const threeHopImgs = threeHopLink.querySelectorAll('img')
    expect(threeHopImgs).toHaveLength(3)
    expect(threeHopImgs[0]).toHaveAttribute('src', COWSWAP.logoUrl)
    expect(threeHopImgs[1]).toHaveAttribute('src', LIFI.logoUrl)
    expect(threeHopImgs[2]).toHaveAttribute('src', ONEINCH.logoUrl)
  })

  test('reveals the aggregator tooltip on keyboard focus and dismisses on Escape or blur', async () => {
    render(
      <ChakraProvider theme={testTheme}>
        <PoolActivityTableRow
          event={makeActivityEvent({
            action: 'swap',
            aggregators: [KYBERSWAP],
          })}
          keyValue={0}
        />
      </ChakraProvider>
    )

    const button = screen.getByRole('button', { name: 'Swapped via KyberSwap' })

    fireEvent.focus(button)
    expect(await screen.findByText('Swapped via KyberSwap')).toBeInTheDocument()

    fireEvent.keyDown(button, { key: 'Escape' })

    await waitFor(() => {
      expect(screen.queryByText('Swapped via KyberSwap')).not.toBeInTheDocument()
    })

    fireEvent.focus(button)
    expect(await screen.findByText('Swapped via KyberSwap')).toBeInTheDocument()

    fireEvent.blur(button)

    await waitFor(() => {
      expect(screen.queryByText('Swapped via KyberSwap')).not.toBeInTheDocument()
    })
  })

  test('does not render an aggregator badge when aggregators is empty or omitted', () => {
    const { rerender } = render(
      <ChakraProvider theme={testTheme}>
        <PoolActivityTableRow
          event={makeActivityEvent({ action: 'swap', aggregators: [] })}
          keyValue={0}
        />
      </ChakraProvider>
    )

    expect(screen.queryByRole('button', { name: /Swapped via/i })).not.toBeInTheDocument()

    rerender(
      <ChakraProvider theme={testTheme}>
        <PoolActivityTableRow event={makeActivityEvent({ action: 'swap' })} keyValue={1} />
      </ChakraProvider>
    )

    expect(screen.queryByRole('button', { name: /Swapped via/i })).not.toBeInTheDocument()
  })

  test('does not render an aggregator badge for non-swap events', () => {
    render(
      <ChakraProvider theme={testTheme}>
        <PoolActivityTableRow
          event={makeActivityEvent({
            action: 'add',
            aggregators: [KYBERSWAP],
          })}
          keyValue={0}
        />
      </ChakraProvider>
    )

    expect(screen.queryByRole('button', { name: /Swapped via/i })).not.toBeInTheDocument()
  })

  test('filters out unsafe aggregator logoUrls and omits the badge when none are safe', () => {
    const badAggregator: PoolActivityAggregator = {
      id: 'aggregator_bad',
      name: 'BadAggregator',
      logoUrl: 'javascript:alert(1)',
      url: 'https://example.com',
    }

    const { rerender } = render(
      <ChakraProvider theme={testTheme}>
        <PoolActivityTableRow
          event={makeActivityEvent({
            action: 'swap',
            aggregators: [badAggregator],
          })}
          keyValue={0}
        />
      </ChakraProvider>
    )

    expect(screen.queryByRole('button', { name: /Swapped via/i })).not.toBeInTheDocument()

    rerender(
      <ChakraProvider theme={testTheme}>
        <PoolActivityTableRow
          event={makeActivityEvent({
            action: 'swap',
            aggregators: [badAggregator, ONEINCH],
          })}
          keyValue={1}
        />
      </ChakraProvider>
    )

    const button = screen.getByRole('button', { name: 'Swapped via 1inch' })
    const imgs = button.querySelectorAll('img')
    expect(imgs).toHaveLength(1)
    expect(imgs[0]).toHaveAttribute('src', ONEINCH.logoUrl)

    const badCowSwap: PoolActivityAggregator = {
      ...COWSWAP,
      logoUrl: 'javascript:alert(1)',
    }

    rerender(
      <ChakraProvider theme={testTheme}>
        <PoolActivityTableRow
          event={makeActivityEvent({
            action: 'swap',
            aggregators: [badCowSwap, ONEINCH],
          })}
          keyValue={2}
        />
      </ChakraProvider>
    )

    expect(screen.getByRole('button', { name: 'Swapped via 1inch' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /CoW Explorer/i })).not.toBeInTheDocument()
  })
})

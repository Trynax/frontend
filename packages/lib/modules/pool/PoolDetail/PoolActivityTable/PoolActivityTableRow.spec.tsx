import { ChakraProvider, extendTheme } from '@chakra-ui/react'
import { GqlChainValues } from '@repo/lib/shared/services/api/graphql-enums'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ReactNode } from 'react'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'
import {
  PoolActivityAggregator,
  PoolActivityEl,
  PoolActivityMetaData,
} from '../PoolActivity/poolActivity.types'
import { PoolActivityTableRow } from './PoolActivityTableRow'

vi.mock('@repo/lib/shared/hooks/useCurrency', () => ({
  useCurrency: () => ({
    toCurrency: (value: string) => `$${value}`,
  }),
}))

vi.mock('../../PoolProvider', () => ({
  usePool: () => ({
    chain: GqlChainValues.Base,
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

function makeActivityEvent(overrides: Partial<PoolActivityMetaData> = {}): PoolActivityEl {
  return [
    1700000000,
    '42',
    {
      id: '0xswap1',
      tx: '0x1234',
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

  test('renders an overlapping icon stack with combined route label for multi-hop meta-aggregator swaps', async () => {
    const { rerender } = render(
      <ChakraProvider theme={testTheme}>
        <PoolActivityTableRow
          event={makeActivityEvent({
            action: 'swap',
            aggregators: [LIFI, ONEINCH],
          })}
          keyValue={0}
        />
      </ChakraProvider>
    )

    const twoHopButton = screen.getByRole('button', { name: 'Swapped via LI.FI → 1inch' })
    const twoHopImgs = twoHopButton.querySelectorAll('img')
    expect(twoHopImgs).toHaveLength(2)
    expect(twoHopImgs[0]).toHaveAttribute('src', LIFI.logoUrl)
    expect(twoHopImgs[1]).toHaveAttribute('src', ONEINCH.logoUrl)

    fireEvent.focus(twoHopButton)
    expect(await screen.findByText('Swapped via LI.FI → 1inch')).toBeInTheDocument()

    rerender(
      <ChakraProvider theme={testTheme}>
        <PoolActivityTableRow
          event={makeActivityEvent({
            action: 'swap',
            aggregators: [COWSWAP, LIFI, ONEINCH],
          })}
          keyValue={1}
        />
      </ChakraProvider>
    )

    const threeHopButton = screen.getByRole('button', {
      name: 'Swapped via CoW Swap → LI.FI → 1inch',
    })

    const threeHopImgs = threeHopButton.querySelectorAll('img')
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
  })
})

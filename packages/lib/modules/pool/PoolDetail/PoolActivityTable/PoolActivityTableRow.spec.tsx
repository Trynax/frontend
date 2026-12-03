import { ChakraProvider, extendTheme } from '@chakra-ui/react'
import { GqlChainValues } from '@repo/lib/shared/services/api/graphql-enums'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ReactNode } from 'react'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'
import { PoolActivityEl, PoolActivityMetaData } from '../PoolActivity/poolActivity.types'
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
      background: { level0: '#111', level3: '#222', level4: '#333' },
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

  test('renders a focusable aggregator button and icon in the User column for valid swaps', () => {
    render(
      <ChakraProvider theme={testTheme}>
        <PoolActivityTableRow
          event={makeActivityEvent({
            action: 'swap',
            aggregator: {
              id: 'aggregator_kyberswap',
              name: 'KyberSwap',
              logoUrl:
                'https://raw.githubusercontent.com/frontier-fi/metadata/main/aggregators/images/kyberswap.png',
              url: 'https://kyberswap.com',
            },
          })}
          keyValue={0}
        />
      </ChakraProvider>
    )

    const button = screen.getByRole('button', { name: 'Swapped via KyberSwap' })
    const userCellStack = screen.getByText('0xuser1').closest('.chakra-stack')
    const img = button.querySelector('img')

    expect(userCellStack).toContainElement(button)

    expect(img).toHaveAttribute(
      'src',
      'https://raw.githubusercontent.com/frontier-fi/metadata/main/aggregators/images/kyberswap.png'
    )
  })

  test('reveals the aggregator tooltip on keyboard focus and dismisses on Escape or blur', async () => {
    render(
      <ChakraProvider theme={testTheme}>
        <PoolActivityTableRow
          event={makeActivityEvent({
            action: 'swap',
            aggregator: {
              id: 'aggregator_kyberswap',
              name: 'KyberSwap',
              logoUrl:
                'https://raw.githubusercontent.com/frontier-fi/metadata/main/aggregators/images/kyberswap.png',
              url: 'https://kyberswap.com',
            },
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

  test('does not render an aggregator badge when aggregator is null or omitted', () => {
    const { rerender } = render(
      <ChakraProvider theme={testTheme}>
        <PoolActivityTableRow
          event={makeActivityEvent({ action: 'swap', aggregator: null })}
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
            aggregator: {
              id: 'aggregator_kyberswap',
              name: 'KyberSwap',
              logoUrl:
                'https://raw.githubusercontent.com/frontier-fi/metadata/main/aggregators/images/kyberswap.png',
              url: 'https://kyberswap.com',
            },
          })}
          keyValue={0}
        />
      </ChakraProvider>
    )

    expect(screen.queryByRole('button', { name: /Swapped via/i })).not.toBeInTheDocument()
  })

  test('rejects an unsafe aggregator logoUrl', () => {
    render(
      <ChakraProvider theme={testTheme}>
        <PoolActivityTableRow
          event={makeActivityEvent({
            action: 'swap',
            aggregator: {
              id: 'aggregator_bad',
              name: 'BadAggregator',
              logoUrl: 'javascript:alert(1)',
              url: 'https://example.com',
            },
          })}
          keyValue={0}
        />
      </ChakraProvider>
    )

    expect(screen.queryByRole('button', { name: /Swapped via/i })).not.toBeInTheDocument()
  })
})

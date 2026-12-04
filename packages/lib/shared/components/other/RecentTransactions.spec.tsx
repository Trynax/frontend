import { ChakraProvider } from '@chakra-ui/react'
import { fireEvent, render, screen } from '@testing-library/react'
import { Hash } from 'viem'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GqlChainValues } from '@repo/lib/shared/services/api/graphql-enums'
import {
  TrackedTransaction,
  sanitizeStoredTransactions,
} from '@repo/lib/modules/transactions/RecentTransactionsProvider'
import RecentTransactions from './RecentTransactions'

const useRecentTransactionsMock = vi.fn()

vi.mock('@repo/lib/modules/transactions/RecentTransactionsProvider', async () => {
  const actual = await vi.importActual<
    typeof import('@repo/lib/modules/transactions/RecentTransactionsProvider')
  >('@repo/lib/modules/transactions/RecentTransactionsProvider')

  return { ...actual, useRecentTransactions: () => useRecentTransactionsMock() }
})

const validHash = `0x${'ab'.repeat(32)}` as Hash
const sig65 = `0x${'cd'.repeat(65)}` as Hash

describe('RecentTransactions hash sanitization', () => {
  beforeEach(() => vi.clearAllMocks())

  it('prunes invalid standard tx hashes on hydration while preserving valid and eip5792 entries', () => {
    const callsId = '0xbatch-calls-id' as Hash
    const base = { chain: GqlChainValues.Mainnet, timestamp: 1 }

    const raw: Record<string, TrackedTransaction> = {
      [validHash]: { ...base, hash: validHash, type: 'standard', status: 'confirmed' },
      [sig65]: { ...base, hash: sig65, type: 'standard', status: 'unknown' },
      [callsId]: { ...base, hash: callsId, type: 'eip5792', status: 'confirming' },
    }

    const { cleaned, didPrune } = sanitizeStoredTransactions(raw)
    expect(didPrune).toBe(true)
    expect(Object.keys(cleaned)).toEqual([validHash, callsId])
  })

  it('suppresses block explorer links for non-tx-hash entries', () => {
    const base = { chain: GqlChainValues.Mainnet, type: 'standard' as const, timestamp: Date.now() }

    useRecentTransactionsMock.mockReturnValue({
      transactions: {
        [validHash]: { ...base, hash: validHash, status: 'confirmed', init: 'Valid swap' },
        [sig65]: { ...base, hash: sig65, status: 'unknown', init: 'Legacy signature' },
      },
      clearTransactions: vi.fn(),
    })

    render(
      <ChakraProvider>
        <RecentTransactions />
      </ChakraProvider>
    )

    fireEvent.click(screen.getByRole('button'))

    const links = screen.getAllByRole('link', { hidden: true })
    expect(links).toHaveLength(1)
    expect(links[0]).toHaveAttribute('href', expect.stringContaining(validHash))
  })
})

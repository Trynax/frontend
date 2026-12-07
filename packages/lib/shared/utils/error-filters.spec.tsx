import { ChakraProvider } from '@chakra-ui/react'
import { render, screen } from '@testing-library/react'
import { encodeErrorResult } from 'viem'
import { describe, expect, it } from 'vitest'
import { GenericError } from '../components/errors/GenericError'
import {
  isAmountInAboveMaxError,
  isProportionalAddQuoteStaleError,
  isTransferFromFailedError,
} from './error-filters'

const AMOUNT_IN_ABOVE_MAX_DATA = encodeErrorResult({
  abi: [
    {
      type: 'error',
      name: 'AmountInAboveMax',
      inputs: [
        { name: 'tokenIn', type: 'address' },
        { name: 'amountIn', type: 'uint256' },
        { name: 'maxAmountIn', type: 'uint256' },
      ],
    },
  ],
  errorName: 'AmountInAboveMax',
  args: ['0x2Ae3F1Ec7F1F5012CFEab0185bfc7aa3cf0DEc22', 228967625982563502n, 219076633667281391n],
})

describe('proportional add revert error filters', () => {
  it('detects TRANSFER_FROM_FAILED and transfer amount exceeds balance', () => {
    const permit2Revert = new Error('Execution reverted with reason: TRANSFER_FROM_FAILED.')
    const erc20Revert = new Error('ERC20: transfer amount exceeds balance')
    const unrelated = new Error('User rejected the request.')

    expect(isTransferFromFailedError(permit2Revert)).toBe(true)
    expect(isTransferFromFailedError(erc20Revert)).toBe(true)
    expect(isTransferFromFailedError(unrelated)).toBe(false)
    expect(isProportionalAddQuoteStaleError(permit2Revert)).toBe(true)
  })

  it('detects AmountInAboveMax by name or raw revert selector in walked cause', () => {
    const namedError = new Error('Execution reverted with reason: AmountInAboveMax.')

    const nestedCause = Object.assign(new Error('execution reverted'), {
      data: AMOUNT_IN_ABOVE_MAX_DATA,
    })

    const wrappedUnknownRevert = Object.assign(
      new Error('Execution reverted for an unknown reason.'),
      {
        cause: nestedCause,
        walk: () => nestedCause,
      }
    )

    expect(isAmountInAboveMaxError(namedError)).toBe(true)
    expect(isAmountInAboveMaxError(wrappedUnknownRevert)).toBe(true)
    expect(isProportionalAddQuoteStaleError(wrappedUnknownRevert)).toBe(true)
  })

  it('ignores unrelated custom revert data and handles cyclic causes safely', () => {
    const cyclic: Error & { cause?: unknown; data?: string } = new Error('Unknown error')
    cyclic.cause = cyclic
    cyclic.data = '0xdeadbeef'

    expect(isAmountInAboveMaxError(cyclic)).toBe(false)
    expect(isTransferFromFailedError(cyclic)).toBe(false)
    expect(isProportionalAddQuoteStaleError(cyclic)).toBe(false)
  })
})

describe('GenericError revert copy', () => {
  it('renders friendly copy for AmountInAboveMax reverts', () => {
    const nestedCause = Object.assign(new Error('execution reverted'), {
      data: AMOUNT_IN_ABOVE_MAX_DATA,
    })

    const err = Object.assign(new Error('Execution reverted for an unknown reason.'), {
      cause: nestedCause,
      walk: () => nestedCause,
    })

    render(
      <ChakraProvider>
        <GenericError error={err} />
      </ChakraProvider>
    )

    expect(screen.getByText('Slippage tolerance exceeded')).toBeInTheDocument()

    expect(
      screen.getByText(/pool balances changed beyond your slippage tolerance/i)
    ).toBeInTheDocument()
  })

  it('renders friendly copy for TRANSFER_FROM_FAILED reverts', () => {
    const err = new Error('Execution reverted with reason: TRANSFER_FROM_FAILED.')

    render(
      <ChakraProvider>
        <GenericError error={err} />
      </ChakraProvider>
    )

    expect(screen.getByText('Token transfer failed')).toBeInTheDocument()

    expect(
      screen.getByText(/required token amount exceeded your wallet balance or allowance/i)
    ).toBeInTheDocument()
  })
})

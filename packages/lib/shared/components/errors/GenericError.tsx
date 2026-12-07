'use client'

import { AlertProps, Text } from '@chakra-ui/react'
import { ErrorAlert } from './ErrorAlert'
import {
  isAmountInAboveMaxError,
  isLedgerUnknownError,
  isNotEnoughGasError,
  isPausedError,
  isTooManyRequestsError,
  isTransferFromFailedError,
  isUserRejectedError,
  isViemHttpFetchError,
} from '../../utils/error-filters'
import { ensureError } from '../../utils/errors'
import { DiscordLink } from '@repo/lib/shared/components/links/DiscordLink'

export type ErrorWithOptionalShortMessage = Error & { shortMessage?: string }

type Props = AlertProps & {
  error: ErrorWithOptionalShortMessage
  customErrorName?: string
  skipError?: boolean
}

export function GenericError({ error: _error, customErrorName, skipError, ...rest }: Props) {
  if (skipError) return
  const error = ensureError(_error)
  if (isUserRejectedError(error)) return null
  const errorName = customErrorName ? `${customErrorName} (${error.name})` : error.name

  if (isViemHttpFetchError(_error)) {
    return (
      <ErrorAlert title={customErrorName} {...rest}>
        <Text color="black" variant="secondary">
          It looks like there was a network issue. Check your connection and try again. You can
          report the problem in <DiscordLink /> if the issue persists.
        </Text>
      </ErrorAlert>
    )
  }

  if (isLedgerUnknownError(_error)) {
    return (
      <ErrorAlert title={customErrorName} {...rest}>
        <Text color="black" variant="secondary">
          There was an issue related with your Ledger and wallet connection setup. Make sure that
          your Ledger is updated. We also recommend trying with more modern wallets that work better
          with Ledger. You can report the problem in <DiscordLink /> if the issue persists.
        </Text>
      </ErrorAlert>
    )
  }

  if (isPausedError(_error)) {
    return (
      <ErrorAlert title={customErrorName} {...rest}>
        <Text color="black" variant="secondary">
          The pool or one of the pool tokens is paused. Check <DiscordLink /> for more information.
        </Text>
      </ErrorAlert>
    )
  }

  if (isTooManyRequestsError(_error)) {
    return (
      <ErrorAlert title={customErrorName} {...rest}>
        <Text color="black" variant="secondary">
          Too many RPC requests. Please try again in some minutes. You can report the problem in{' '}
          <DiscordLink /> if the issue persists.
        </Text>
      </ErrorAlert>
    )
  }

  if (isNotEnoughGasError(_error)) {
    return (
      <ErrorAlert title={customErrorName} {...rest}>
        <Text color="black" variant="secondary">
          It looks like you don't have enough gas to complete this transaction. If you believe this
          is a mistake, please report it in <DiscordLink />.
        </Text>
      </ErrorAlert>
    )
  }

  if (isAmountInAboveMaxError(_error)) {
    return (
      <ErrorAlert title={customErrorName || 'Slippage tolerance exceeded'} {...rest}>
        <Text color="black" variant="secondary">
          Pool balances changed beyond your slippage tolerance. Refresh the quote or increase your
          slippage tolerance and try again.
        </Text>
      </ErrorAlert>
    )
  }

  if (isTransferFromFailedError(_error)) {
    return (
      <ErrorAlert title={customErrorName || 'Token transfer failed'} {...rest}>
        <Text color="black" variant="secondary">
          The required token amount exceeded your wallet balance or allowance. If you are adding max
          liquidity, pool balances may have shifted — try refreshing the quote or increasing your
          slippage tolerance.
        </Text>
      </ErrorAlert>
    )
  }

  const errorMessage = error?.shortMessage || error.message

  if (errorMessage === 'RPC Request failed.' || errorMessage === 'An unknown RPC error occurred.') {
    return (
      <ErrorAlert title={errorMessage} {...rest}>
        <Text color="black" variant="secondary">
          It looks like there was an RPC Request issue. You can report the problem in{' '}
          <DiscordLink /> if the issue persists.
        </Text>
      </ErrorAlert>
    )
  }

  return (
    <ErrorAlert title={errorName} {...rest}>
      <Text color="black" variant="secondary">
        Error details: {errorMessage}
      </Text>
    </ErrorAlert>
  )
}

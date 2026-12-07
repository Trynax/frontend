import { BaseError, decodeErrorResult, isHex } from 'viem'
import { hasSurgeHook } from '@repo/lib/modules/pool/pool.helpers'
import { Pool } from '@repo/lib/modules/pool/pool.types'
import { ErrorWithOptionalShortMessage } from '../components/errors/GenericError'

const AMOUNT_IN_ABOVE_MAX_ABI = [
  {
    type: 'error',
    name: 'AmountInAboveMax',
    inputs: [
      { name: 'tokenIn', type: 'address' },
      { name: 'amountIn', type: 'uint256' },
      { name: 'maxAmountIn', type: 'uint256' },
    ],
  },
] as const

function walkErrorChain(error?: ErrorWithOptionalShortMessage | null) {
  const nodes: Record<string, unknown>[] = []
  if (!error) return nodes

  const seen = new Set<unknown>()

  const push = (start: unknown) => {
    for (let cur = start, i = 0; i < 10 && cur && typeof cur === 'object' && !seen.has(cur); i++) {
      seen.add(cur)
      const record = cur as Record<string, unknown>
      nodes.push(record)
      cur = record.cause
    }
  }

  push(error)
  push((error as BaseError).walk?.())

  return nodes
}

export function isUserRejectedError(error: Error): boolean {
  return (
    error.message.startsWith('User rejected the request.') ||
    // When the user rejects a transaction in the Safe App and when Safe + WalletConnect:
    error.message.includes('Details: User rejected transaction') ||
    error.message.includes('Details: Transaction was rejected')
  )
}

/*
  Detects "Failed to fetch" Http request errors thrown by wagmi/viem
  These errors could be caused by different reasons, like network issues, CORS, 429 etc.
*/
export function isViemHttpFetchError(error?: Error | null): boolean {
  if (!error) return false
  return (
    error.message.startsWith('HTTP request failed.') && error.message.includes('Failed to fetch')
  )
}

/*
  Detects 429 Too Many Requests errors thrown by wagmi/viem
  We should not have many of them as we are using a private RPC provider but they still could happen when:
  - the provider's rate limiting is not working as expected
  - the provider is down and we are using a public fallback
  - others
*/
export function isTooManyRequestsError(error?: Error | null): boolean {
  if (!error) return false
  return error.message.startsWith('HTTP request failed.') && error.message.includes('Status: 429')
}

export function isNotEnoughGasError(error?: Error | null): boolean {
  if (!error) return false
  return isNotEnoughGasErrorMessage(error.message)
}

export function isNotEnoughGasErrorMessage(errorMessage: string): boolean {
  return errorMessage.startsWith(
    'The total cost (gas * gas fee + value) of executing this transaction exceeds the balance of the account.'
  )
}

export function isPausedError(error?: Error | null): boolean {
  if (!error) return false
  return isPausedErrorMessage(error.message)
}

export function isPausedErrorMessage(errorMessage: string): boolean {
  return (
    errorMessage.includes('PoolPaused') ||
    errorMessage.includes('VaultPaused') ||
    errorMessage.includes('VaultBuffersArePaused')
  )
}

export function isUnbalancedAddError(error: Error | null, pool: Pool): boolean {
  if (!error) return false
  if (isPoolSurgingError(error.message, hasSurgeHook(pool))) return true

  if (
    isInvariantRatioSimulationErrorMessage(error.message) ||
    isInvariantRatioPIErrorMessage(error.message) ||
    isUnbalancedAddErrorMessage(error)
  ) {
    return true
  }

  return false
}

export function isUnbalancedAddErrorMessage(error: Error | null): boolean {
  const errorStrings = ['queryAddLiquidityUnbalanced', 'Exact BPT out calculation failed']

  const hasErrors = (errorString: string) => error?.message.includes(errorString)

  return errorStrings.some(hasErrors)
}

export function isInvariantRatioSimulationErrorMessage(errorMessage?: string): boolean {
  return (
    isInvariantRatioAboveMaxSimulationErrorMessage(errorMessage) ||
    isInvariantRatioAboveMinSimulationErrorMessage(errorMessage)
  )
}

export function isInvariantRatioAboveMaxSimulationErrorMessage(errorMessage?: string): boolean {
  return !!errorMessage?.includes('InvariantRatioAboveMax')
}

export function isInvariantRatioAboveMinSimulationErrorMessage(errorMessage?: string): boolean {
  return !!errorMessage?.includes('InvariantRatioBelowMin')
}

export function isInvariantRatioPIErrorMessage(errorMessage?: string): boolean {
  if (!errorMessage) return false

  if (
    errorMessage.includes(
      'addLiquidityUnbalanced operation will fail at SC level with user defined input.'
    ) ||
    errorMessage.includes('Arithmetic operation resulted in underflow or overflow.')
  ) {
    return true
  }

  return false
}

export function isWrapWithTooSmallAmount(errorMessage?: string): boolean {
  if (!errorMessage) return false
  return errorMessage.includes('WrapAmountTooSmall')
}

export function isPoolSurgingError(errorMessage: string, hasSurgeHook: boolean): boolean {
  return (
    hasSurgeHook &&
    (isAfterAddUnbalancedHookError(errorMessage) || isSingleRemoveHookError(errorMessage))
  )
}

function isAfterAddUnbalancedHookError(errorMessage: string): boolean {
  if (!errorMessage) return false
  return errorMessage.includes('AfterAddLiquidityHookFailed()')
}

function isSingleRemoveHookError(errorMessage: string): boolean {
  if (!errorMessage) return false
  return errorMessage.includes('AfterRemoveLiquidityHookFailed()')
}

export function isLedgerUnknownError(error?: ErrorWithOptionalShortMessage | null): boolean {
  /* Some users reported errors when using Ledger

  Example in veBal BPT approvals: https://discord.com/channels/638460494168064021/1356279093045498029/1356279506733895811

  The root cause can be:
  - Ledger not being updated
  - Ledger + Metamask or other wallets not working properly in edge case scenarios like v2 BPT approvals
    (using increaseApproval instead of approve could be a workaround for that specific case)
  - Users reported that using Frame wallet also workarounds those issues
  */
  if (!error) return false
  const hasErrorInMessage = error.message?.includes('Ledger: Unknown error') ?? false
  const hasErrorInShortMessage = error.shortMessage?.includes('Ledger: Unknown error') ?? false

  return hasErrorInMessage || hasErrorInShortMessage
}

export function isSwapWithNoPathsError(errorMessage: string) {
  return errorMessage.includes('Must contain at least 1 path.')
}

export function isTransferFromFailedError(error?: ErrorWithOptionalShortMessage | null): boolean {
  return walkErrorChain(error).some(node =>
    [node.message, node.shortMessage, node.details].some(
      val =>
        typeof val === 'string' &&
        (val.includes('TRANSFER_FROM_FAILED') ||
          val.toLowerCase().includes('transfer amount exceeds balance'))
    )
  )
}

export function isAmountInAboveMaxError(error?: ErrorWithOptionalShortMessage | null): boolean {
  return walkErrorChain(error).some(node => {
    if (
      [node.message, node.shortMessage, node.details].some(
        val => typeof val === 'string' && val.includes('AmountInAboveMax')
      )
    ) {
      return true
    }

    if (typeof node.data === 'string' && isHex(node.data) && node.data !== '0x') {
      try {
        return (
          decodeErrorResult({ abi: AMOUNT_IN_ABOVE_MAX_ABI, data: node.data }).errorName ===
          'AmountInAboveMax'
        )
      } catch {
        return false
      }
    }

    return false
  })
}

export function isProportionalAddQuoteStaleError(
  error?: ErrorWithOptionalShortMessage | null
): boolean {
  return isAmountInAboveMaxError(error) || isTransferFromFailedError(error)
}

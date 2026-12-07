/*
  Wallets cap how many calls fit in a single EIP-5792 bundle (e.g. MetaMask caps at 10 calls).
  A first-time zap into a 4–5 token pool can take 12–16 calls (tokenIn approval, N swaps,
  N Permit2 token approvals, N Permit2 router approvals, add liquidity). When a wallet refuses
  a bundle with EIP-5792 code 5740, we split remaining calls into consecutive smaller batches.
*/

// EIP-5792 error code: "The call bundle is too large for the Wallet to process"
export const BUNDLE_TOO_LARGE_CODE = 5740

// First reduced batch size tried after a wallet refuses a large bundle
export const FALLBACK_MAX_BATCH_CALLS = 10

type ErrorLike = { code?: unknown; message?: unknown; cause?: unknown }

export function isBundleTooLargeError(error: unknown): boolean {
  let current = error as ErrorLike | undefined

  // viem wraps provider errors: walk the cause chain
  for (let depth = 0; current && depth < 6; depth++) {
    if (current.code === BUNDLE_TOO_LARGE_CODE) return true

    if (typeof current.message === 'string' && /bundle is too large/i.test(current.message)) {
      return true
    }

    current = current.cause as ErrorLike | undefined
  }

  return false
}

// Next batch size to attempt after a bundle of failedBatchSize calls was refused as too large
export function getReducedMaxBatchCalls(failedBatchSize: number): number {
  if (failedBatchSize > FALLBACK_MAX_BATCH_CALLS) return FALLBACK_MAX_BATCH_CALLS
  return Math.max(1, Math.ceil(failedBatchSize / 2))
}

/**
 * Splits steps, in order, into consecutive groups of at most `maxCalls` steps.
 * Order matters: add liquidity is last so it always lands after swaps and approvals.
 */
export function chunkSteps<T>(steps: T[], maxCalls: number): T[][] {
  const size = Math.max(1, Math.floor(maxCalls))
  const chunks: T[][] = []

  for (let i = 0; i < steps.length; i += size) {
    chunks.push(steps.slice(i, i + size))
  }

  return chunks
}

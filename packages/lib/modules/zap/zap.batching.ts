/*
  Wallets cap how many calls fit in one EIP-5792 bundle. A first zap into a 5 token pool is
  ~16 calls (token in approval, 4 swaps, 5 approvals to Permit2, 5 Permit2 approvals, the add),
  which some wallets refuse. When that happens the zap is split into consecutive batches.
*/

// EIP-5792 error code for "The call bundle is too large for the Wallet to process"
export const BUNDLE_TOO_LARGE_CODE = 5740

// First batch size tried after a wallet refuses a bundle as too large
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

// Batch size to try next after a batch of failedBatchSize calls was refused as too large
export function getReducedMaxBatchCalls(failedBatchSize: number): number {
  if (failedBatchSize > FALLBACK_MAX_BATCH_CALLS) return FALLBACK_MAX_BATCH_CALLS
  return Math.max(1, Math.ceil(failedBatchSize / 2))
}

/*
  Splits the steps, in order, into consecutive groups of at most maxCalls steps.
  Order matters: the add liquidity is last, so it always lands after every swap.
*/
export function chunkSteps<T>(steps: T[], maxCalls: number): T[][] {
  const size = Math.max(1, Math.floor(maxCalls))
  const chunks: T[][] = []

  for (let i = 0; i < steps.length; i += size) {
    chunks.push(steps.slice(i, i + size))
  }

  return chunks
}

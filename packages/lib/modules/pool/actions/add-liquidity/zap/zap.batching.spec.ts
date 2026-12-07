import { describe, expect, it } from 'vitest'
import {
  BUNDLE_TOO_LARGE_CODE,
  chunkSteps,
  getReducedMaxBatchCalls,
  isBundleTooLargeError,
} from './zap.batching'

describe('isBundleTooLargeError', () => {
  it('detects EIP-5792 code 5740 anywhere in the cause chain', () => {
    const inner = Object.assign(new Error('rpc error'), { code: BUNDLE_TOO_LARGE_CODE })
    const outer = new Error('TransactionExecutionError', { cause: inner })

    expect(isBundleTooLargeError(outer)).toBe(true)
  })

  it('detects the wallet message', () => {
    const error = new Error('The call bundle is too large for the Wallet to process.')
    expect(isBundleTooLargeError(error)).toBe(true)
  })

  it('ignores unrelated errors', () => {
    expect(isBundleTooLargeError(new Error('User rejected transaction'))).toBe(false)
    expect(isBundleTooLargeError(undefined)).toBe(false)
  })
})

describe('getReducedMaxBatchCalls', () => {
  it('drops large bundles to fallback size, then halves down to 1', () => {
    expect(getReducedMaxBatchCalls(16)).toBe(10)
    expect(getReducedMaxBatchCalls(10)).toBe(5)
    expect(getReducedMaxBatchCalls(5)).toBe(3)
    expect(getReducedMaxBatchCalls(1)).toBe(1)
  })
})

describe('chunkSteps', () => {
  it('splits steps in order into chunks of at most maxCalls', () => {
    const steps = Array.from({ length: 16 }, (_, i) => i)

    expect(chunkSteps(steps, 10)).toEqual([
      [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
      [10, 11, 12, 13, 14, 15],
    ])
  })

  it('keeps everything in one chunk when uncapped', () => {
    expect(chunkSteps([1, 2, 3], Infinity)).toEqual([[1, 2, 3]])
  })

  it('returns empty array for no steps', () => {
    expect(chunkSteps([], 10)).toEqual([])
  })
})

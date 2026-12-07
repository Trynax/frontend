'use client'

import { LS_KEYS } from '@repo/lib/modules/local-storage/local-storage.constants'
import { useUserAccount } from '@repo/lib/modules/web3/UserAccountProvider'
import { useCallback, useState } from 'react'
import { useLocalStorage } from 'usehooks-ts'

const MAX_BATCH_CALLS_TTL_MS = 7 * 24 * 60 * 60 * 1000 // 7 days

type StoredBatchLimit = {
  maxCalls: number
  updatedAt: number
}

/**
 * Remembers the reduced EIP-5792 batch size per account after a wallet refuses a bundle with 5740.
 * Expires after 7 days so wallet upgrades automatically re-try full atomic bundles.
 */
export function useZapMaxBatchCalls() {
  const { userAddress } = useUserAccount()
  const [mountedAt] = useState(() => Date.now())
  const key = `${LS_KEYS.Zap.MaxBatchCalls}.${(userAddress || 'disconnected').toLowerCase()}`

  const [stored, setStored] = useLocalStorage<StoredBatchLimit | null>(key, null, {
    initializeWithValue: false,
  })

  const isExpired = stored ? mountedAt - stored.updatedAt > MAX_BATCH_CALLS_TTL_MS : true
  const maxBatchCalls = stored && !isExpired && stored.maxCalls > 0 ? stored.maxCalls : undefined

  const setMaxBatchCalls = useCallback(
    (maxCalls: number) => {
      setStored({ maxCalls, updatedAt: Date.now() })
    },
    [setStored]
  )

  const resetMaxBatchCalls = useCallback(() => {
    setStored(null)
  }, [setStored])

  return [maxBatchCalls, setMaxBatchCalls, resetMaxBatchCalls] as const
}

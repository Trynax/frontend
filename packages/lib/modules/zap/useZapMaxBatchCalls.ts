'use client'

import { useLocalStorage } from 'usehooks-ts'
import { useUserAccount } from '../web3/UserAccountProvider'

/*
  Largest batch the connected wallet accepted, learned when it refuses a bundle as too large.
  Stored per account so the next zap is split right away instead of failing first.
  undefined = no known limit (the whole zap is sent as one batch).
*/
export function useZapMaxBatchCalls() {
  const { userAddress } = useUserAccount()
  const key = `frontier.zap.maxBatchCalls.${(userAddress || 'disconnected').toLowerCase()}`

  const [maxBatchCalls, setMaxBatchCalls] = useLocalStorage<number | null>(key, null, {
    initializeWithValue: false,
  })

  return [maxBatchCalls ?? undefined, (value: number) => setMaxBatchCalls(value)] as const
}

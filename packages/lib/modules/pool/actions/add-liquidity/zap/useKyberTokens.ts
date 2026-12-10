'use client'

import { useQuery } from '@tanstack/react-query'
import { ApiOrCustomToken, ApiToken, CustomToken } from '@repo/lib/modules/tokens/token.types'
import type { GqlChain } from '@repo/lib/shared/services/api/generated/graphql'
import { mins } from '@repo/lib/shared/utils/time'
import { fetchKyberTokens, isKyberSupportedChain } from './kyber.api'

const KYBER_TOKENS_STALE_TIME_MS = mins(60).toMs()

/**
 * Merges Frontier tokens, KyberSwap whitelisted tokens, and user-pasted custom tokens for a chain,
 * deduplicating by lowercase address while preserving precedence:
 * Frontier `ApiToken` > KyberSwap `CustomToken` > pasted `CustomToken`.
 */
export function mergeZapTokens(
  chainTokens: ApiToken[],
  kyberTokens: CustomToken[],
  customTokens: CustomToken[] = []
): ApiOrCustomToken[] {
  const seen = new Set<string>()
  const merged: ApiOrCustomToken[] = []

  const appendUnique = (list: ApiOrCustomToken[]) => {
    for (const token of list) {
      const key = token.address.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      merged.push(token)
    }
  }

  appendUnique(chainTokens)
  appendUnique(kyberTokens)
  appendUnique(customTokens)

  return merged
}

/**
 * Fetches KyberSwap's curated top-100 whitelisted tokens for the active Zap chain.
 * Gracefully degrades to `[]` while loading or on error so Zap always stays usable.
 */
export function useKyberTokens(chain: GqlChain) {
  const query = useQuery({
    queryKey: ['kyber-tokens', chain],
    queryFn: ({ signal }) => fetchKyberTokens({ chain, signal }),
    enabled: isKyberSupportedChain(chain),
    staleTime: KYBER_TOKENS_STALE_TIME_MS,
    gcTime: KYBER_TOKENS_STALE_TIME_MS,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: 1,
  })

  return {
    tokens: query.data ?? [],
    isLoading: query.isLoading,
  }
}

'use client'

import { useCallback, useMemo } from 'react'
import { useQuery } from '@apollo/client/react'
import {
  GetTokenRateProvidersDocument,
  type GqlChain,
} from '@repo/lib/shared/services/api/generated/graphql'
import type { GqlPriceRateProviderData } from '@repo/lib/shared/services/api/graphql-derived-types'
import type { ApiOrCustomToken } from '@repo/lib/modules/tokens/token.types'
import { filterVerifiedRateProviders } from './helpers'

export function useTokenRateProviders(chain: GqlChain | undefined) {
  const { data, loading } = useQuery(GetTokenRateProvidersDocument, {
    variables: { chains: chain ? [chain] : [] },
    skip: !chain,
    fetchPolicy: 'cache-first',
  })

  const byTokenAddress = useMemo(() => {
    const grouped = new Map<string, GqlPriceRateProviderData[]>()

    for (const entry of data?.tokenRateProviders ?? []) {
      const tokenKey = entry.tokenAddress.toLowerCase()
      const existing = grouped.get(tokenKey) ?? []
      existing.push(entry.priceRateProviderData)
      grouped.set(tokenKey, existing)
    }

    const filtered = new Map<string, GqlPriceRateProviderData[]>()

    for (const [tokenKey, providers] of grouped.entries()) {
      const selectable = filterVerifiedRateProviders(providers)

      if (selectable.length > 0) {
        filtered.set(tokenKey, selectable)
      }
    }

    return filtered
  }, [data])

  const getVerifiedRateProvidersForToken = useCallback(
    (
      tokenAddress: string | undefined,
      fallbackToken?: ApiOrCustomToken
    ): GqlPriceRateProviderData[] => {
      if (!tokenAddress) return []

      if (data) {
        return byTokenAddress.get(tokenAddress.toLowerCase()) ?? []
      }

      if (fallbackToken?.priceRateProviderData) {
        return filterVerifiedRateProviders([fallbackToken.priceRateProviderData])
      }

      return []
    },
    [byTokenAddress, data]
  )

  return {
    getVerifiedRateProvidersForToken,
    isLoading: loading,
  }
}

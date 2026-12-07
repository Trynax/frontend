'use client'

import type { GqlToken } from '@repo/lib/shared/services/api/graphql-derived-types'
import {
  GetTokenPricesDocument,
  GetTokensDocument,
} from '@repo/lib/shared/services/api/generated/graphql'
import type { AppChain } from '@repo/lib/shared/services/api/graphql-enums'
import { isSameAddress } from '@repo/lib/shared/utils/addresses'
import { useMandatoryContext } from '@repo/lib/shared/utils/contexts'
import { bn, Numberish, isBnParseable } from '@repo/lib/shared/utils/numbers'
import { useQuery } from '@apollo/client/react'
import { createContext, PropsWithChildren, useCallback } from 'react'
import { Address } from 'viem'
import {
  getNativeAssetAddress,
  getWrappedNativeAssetAddress,
  isDev,
  shouldUseAnvilFork,
} from '@repo/lib/config/app.config'
import { mins } from '@repo/lib/shared/utils/time'
import { PoolToken } from '../pool/pool.types'
import { ApiToken, ApiOrCustomToken } from './token.types'
import { useSupportedNetworks } from '../chains/useSupportedNetworks'

export type UseTokensResult = ReturnType<typeof useTokensLogic>
export const TokensContext = createContext<UseTokensResult | null>(null)

export type GetTokenFn = (address: string, chain: AppChain) => ApiToken | undefined

const POLL_INTERVAL = mins(3).toMs()

export function useTokensLogic() {
  const supportedNetworks = useSupportedNetworks()
  const supportedChainsVariables = { chains: supportedNetworks }

  const { data: tokensData, loading: isLoadingTokens } = useQuery(GetTokensDocument, {
    variables: supportedChainsVariables,
  })

  const tokens = tokensData?.tokens || []

  const {
    data: tokenPricesData,
    loading: isLoadingTokenPrices,
    startPolling,
    stopPolling,
  } = useQuery(GetTokenPricesDocument, {
    variables: supportedChainsVariables,
    /*
      FIXME: if we use initialFetchPolicy: no-cache in development, the query never finishes (isLoadingTokenPrices is always true)

      This started happening after @apollo/client v3.13.6
      https://github.com/apollographql/apollo-client/blob/main/CHANGELOG.md#3136

      Using undefined is a workaround to avoid the issue in development, but it should be understood and fixed properly
    */
    initialFetchPolicy: isDev ? undefined : 'no-cache',
    nextFetchPolicy: 'cache-and-network',
    pollInterval: POLL_INTERVAL,
  })

  const prices = tokenPricesData?.tokenPrices || []

  const getToken = (address: string, chain: AppChain | number): ApiToken | undefined => {
    const chainKey = typeof chain === 'number' ? 'chainId' : 'chain'
    return tokens.find(token => isSameAddress(token.address, address) && token[chainKey] === chain)
  }

  function getNativeAssetToken(chain: AppChain | number) {
    return getToken(getNativeAssetAddress(chain), chain)
  }

  function getWrappedNativeAssetToken(chain: AppChain | number) {
    return getToken(getWrappedNativeAssetAddress(chain), chain)
  }

  const getTokensByChain = useCallback(
    (chain: number | AppChain): GqlToken[] => {
      const chainKey = typeof chain === 'number' ? 'chainId' : 'chain'
      const result = tokens.filter(token => token[chainKey] === chain)
      // Limit to 10 tokens in Anvil fork to avoid Swap performance issues
      return shouldUseAnvilFork ? result.slice(0, 10) : result
    },
    [tokens]
  )

  function usdValueForToken(token: ApiOrCustomToken | undefined, amount: Numberish) {
    if (!token) return '0'
    if (amount === '') return '0'
    if (typeof amount === 'string' && !isBnParseable(amount)) return '0'
    return bn(amount)
      .times(priceFor(token.address as Address, token.chain))
      .toFixed()
  }

  function usdValueForTokenAddress(
    address: string,
    chain: AppChain,
    amount: Numberish,
    customUsdPrice?: string
  ) {
    if (amount === '') return '0'
    if (typeof amount === 'string' && !isBnParseable(amount)) return '0'
    return bn(amount)
      .times(customUsdPrice || priceFor(address, chain))
      .toFixed()
  }

  const priceFor = (address: string, chain: AppChain): number => {
    const chainPrices = prices.filter(price => price.chain === chain)
    const price = chainPrices.find(price => isSameAddress(price.address, address))
    if (!price) return 0

    return price.price
  }

  const calcWeightForBalance = (
    tokenAddress: Address | string,
    tokenBalance: string,
    totalLiquidity: string,
    chain: AppChain
  ): string => {
    const tokenPrice = priceFor(tokenAddress, chain)
    const totalLiquidityBn = bn(totalLiquidity || 0)

    if (totalLiquidityBn.isZero() || !isBnParseable(tokenBalance)) return '0'

    return bn(tokenPrice).times(tokenBalance).div(totalLiquidityBn).toString()
  }

  const calcTotalUsdValue = useCallback(
    (poolTokens: PoolToken[], chain: AppChain) => {
      return poolTokens
        .reduce((total, token) => {
          if (!isBnParseable(token.balance)) return total
          return total.plus(bn(priceFor(token.address, chain)).times(token.balance))
        }, bn(0))
        .toString()
    },
    [priceFor]
  )

  return {
    tokens,
    prices,
    isLoadingTokenPrices,
    isLoadingTokens,
    getToken,
    getNativeAssetToken,
    getWrappedNativeAssetToken,
    priceFor,
    getTokensByChain,
    usdValueForToken,
    usdValueForTokenAddress,
    calcWeightForBalance,
    calcTotalUsdValue,
    startTokenPricePolling: () => startPolling(POLL_INTERVAL),
    stopTokenPricePolling: stopPolling,
  }
}

export function TokensProvider({ children }: PropsWithChildren) {
  const tokens = useTokensLogic()

  return <TokensContext.Provider value={tokens}>{children}</TokensContext.Provider>
}

export const useTokens = (): UseTokensResult => useMandatoryContext(TokensContext, 'Tokens')

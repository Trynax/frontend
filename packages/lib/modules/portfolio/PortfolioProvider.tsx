'use client'

import { GetPoolsDocument } from '@repo/lib/shared/services/api/generated/graphql'
import { useQuery } from '@apollo/client/react'
import { createContext, PropsWithChildren, useMemo } from 'react'
import { bn } from '@repo/lib/shared/utils/numbers'
import { useMandatoryContext } from '@repo/lib/shared/utils/contexts'
import { useUserAccount } from '../web3/UserAccountProvider'
import { useOnchainUserPoolBalances } from '../pool/queries/useOnchainUserPoolBalances'
import { Pool } from '../pool/pool.types'
import { useRecentTransactions } from '../transactions/RecentTransactionsProvider'
import { isAfter } from 'date-fns'
import { compact, uniq, uniqBy } from 'lodash'
import { getUserTotalBalanceUsd } from '../pool/user-balance.helpers'
import { getTimestamp } from '@repo/lib/shared/utils/time'
import { useSupportedNetworks } from '../chains/useSupportedNetworks'

export type UsePortfolio = ReturnType<typeof usePortfolioLogic>

export function usePortfolioLogic() {
  const { userAddress, isConnected } = useUserAccount()
  const { transactions } = useRecentTransactions()

  const fiveMinutesAgo = getTimestamp().minsAgo(5)
  const chainIn = useSupportedNetworks()

  // filter in recent transactions that took place in the last 5 minutes
  const transactionsWithPoolIds = Object.values(transactions).filter(
    tx => isAfter(tx.timestamp, fiveMinutesAgo) && tx.poolId
  )

  const idIn = uniq(compact(transactionsWithPoolIds.map(tx => tx.poolId)))

  // fetch pools with a user balance
  const { data: poolsUserAddressData, loading: isLoadingPoolsUserAddress } = useQuery(
    GetPoolsDocument,
    {
      variables: {
        where: {
          userAddress: userAddress?.toLowerCase(),
          chainIn,
        },
      },
      fetchPolicy: 'no-cache',
      skip: !isConnected || !userAddress,
    }
  )

  // fetch pools with an id in recent transactions
  const { data: poolsIdData, loading: isLoadingPoolsId } = useQuery(GetPoolsDocument, {
    variables: {
      where: {
        idIn,
        chainIn,
      },
    },
    fetchPolicy: 'no-cache',
    skip: !isConnected || idIn.length === 0,
  })

  const poolsData = useMemo(
    () => uniqBy([...(poolsUserAddressData?.pools || []), ...(poolsIdData?.pools || [])], 'id'),
    [poolsUserAddressData?.pools, poolsIdData?.pools]
  )

  const { data: poolsWithOnchainUserBalances, isLoading: isLoadingOnchainUserBalances } =
    useOnchainUserPoolBalances((poolsData as unknown as Pool[]) || [])

  const portfolioData = useMemo(() => {
    if (!isConnected || !userAddress) {
      return {
        pools: [],
        userTotalBalance: bn(0),
      }
    }

    let userTotalBalance = bn(0)

    poolsWithOnchainUserBalances.forEach(pool => {
      if (pool.userBalance && pool.userBalance.totalBalance === '0') return

      userTotalBalance = userTotalBalance.plus(getUserTotalBalanceUsd(pool))
    })

    return {
      pools:
        poolsWithOnchainUserBalances.filter(
          pool => pool.userBalance && pool.userBalance.totalBalance !== '0'
        ) || [],
      userTotalBalance,
    }
  }, [poolsWithOnchainUserBalances, isConnected, userAddress])

  const totalFiatClaimableBalance = bn(0)

  return {
    portfolioData,
    poolsWithOnchainUserBalances,
    totalFiatClaimableBalance,
    isLoadingPortfolio:
      isLoadingPoolsUserAddress || isLoadingOnchainUserBalances || isLoadingPoolsId,
  }
}

export const PortfolioContext = createContext<UsePortfolio | null>(null)

export function PortfolioProvider({ children }: PropsWithChildren) {
  const hook = usePortfolioLogic()
  return <PortfolioContext.Provider value={hook}>{children}</PortfolioContext.Provider>
}

export const usePortfolio = (): UsePortfolio => useMandatoryContext(PortfolioContext, 'Provider')

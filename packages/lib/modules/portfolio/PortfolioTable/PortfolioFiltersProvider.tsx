'use client'

import { createContext, useEffect, useMemo, useState } from 'react'
import type { GqlChain, GqlPoolType } from '@repo/lib/shared/services/api/generated/graphql'
import { useMandatoryContext } from '@repo/lib/shared/utils/contexts'
import { uniq } from 'lodash'
import { useSupportedNetworks } from '../../chains/useSupportedNetworks'
import { POOL_TYPE_MAP, PoolFilterType } from '../../pool/pool.types'
import { useExpandedPools, ExpandedPoolInfo } from './useExpandedPools'
import { usePortfolio } from '../PortfolioProvider'
import { poolTypeLabel } from '../../pool/pool.helpers'
import { hasTinyBalance } from '../../pool/user-balance.helpers'
import { removeHookDataFromPoolIfNecessary } from '@repo/lib/modules/pool/pool.utils'

export type UsePortfolioFiltersResult = ReturnType<typeof usePortfolioFiltersLogic>

export function usePortfolioFiltersLogic() {
  const supportedNetworks = useSupportedNetworks()
  const [selectedNetworks, setSelectedNetworks] = useState<GqlChain[]>([])
  const [selectedPoolTypes, setSelectedPoolTypes] = useState<PoolFilterType[]>([])
  const [shouldFilterTinyBalances, setShouldFilterTinyBalances] = useState(true)
  const { portfolioData } = usePortfolio()

  useEffect(() => {
    setSelectedNetworks(current => {
      const next = current.filter(chain => supportedNetworks.includes(chain))
      return next.length === current.length ? current : next
    })
  }, [supportedNetworks])

  // Filter out pools with tiny balances (<0.01 USD)
  const minUsdBalance = 0.01

  const filteredBalancePools = useMemo(
    () =>
      shouldFilterTinyBalances
        ? portfolioData.pools.filter(pool => !hasTinyBalance(pool, minUsdBalance))
        : portfolioData.pools,
    [portfolioData.pools, shouldFilterTinyBalances]
  )

  const expandedPools = useExpandedPools(filteredBalancePools)

  function toggleNetwork(checked: boolean, network: GqlChain) {
    if (checked) {
      setSelectedNetworks(current => uniq([...current, network]))
    } else {
      setSelectedNetworks(current => current.filter(chain => chain !== network))
    }
  }

  function togglePoolType(checked: boolean, poolType: PoolFilterType) {
    if (checked) {
      setSelectedPoolTypes(current => uniq([...current, poolType]))
    } else {
      setSelectedPoolTypes(current => current.filter(type => type !== poolType))
    }
  }

  function resetFilters() {
    setSelectedNetworks([])
    setSelectedPoolTypes([])
  }

  const totalFilterCount = selectedNetworks.length + selectedPoolTypes.length

  const availableNetworks = useMemo(
    () =>
      [...new Set(filteredBalancePools.map(pool => pool.chain))].sort((a, b) => a.localeCompare(b)),
    [filteredBalancePools]
  )

  const availablePoolTypes = useMemo(() => {
    const gqlTypeToFilterKeyMap = new Map<GqlPoolType, PoolFilterType>()

    for (const key in POOL_TYPE_MAP) {
      const filterTypeKey = key as PoolFilterType
      const gqlTypes = POOL_TYPE_MAP[filterTypeKey]

      gqlTypes.forEach(gqlType => {
        gqlTypeToFilterKeyMap.set(gqlType, filterTypeKey)
      })
    }

    const foundFilterKeys = new Set<PoolFilterType>()

    filteredBalancePools.forEach(pool => {
      if (pool.type) {
        const filterKey = gqlTypeToFilterKeyMap.get(pool.type)

        if (filterKey) {
          foundFilterKeys.add(filterKey)
        }
      }
    })

    return Array.from(foundFilterKeys).sort((a, b) =>
      poolTypeLabel(a).localeCompare(poolTypeLabel(b))
    )
  }, [filteredBalancePools])

  const hasTinyBalances = portfolioData.pools.some(pool => hasTinyBalance(pool, minUsdBalance))

  const filteredExpandedPools = useMemo(() => {
    let filtered = [...expandedPools]

    if (selectedNetworks.length > 0) {
      filtered = filtered.filter(pool => selectedNetworks.includes(pool.chain))
    }

    if (selectedPoolTypes.length > 0) {
      filtered = filtered.filter(pool =>
        selectedPoolTypes.some(selectedFilterKey => {
          const correspondingGqlTypes = POOL_TYPE_MAP[selectedFilterKey]

          return correspondingGqlTypes && correspondingGqlTypes.includes(pool.type)
        })
      )
    }

    return filtered.map(pool => removeHookDataFromPoolIfNecessary(pool)) as ExpandedPoolInfo[]
  }, [expandedPools, selectedNetworks, selectedPoolTypes])

  return {
    selectedNetworks,
    setSelectedNetworks,
    toggleNetwork,
    totalFilterCount,
    resetFilters,
    availableNetworks,
    selectedPoolTypes,
    setSelectedPoolTypes,
    togglePoolType,
    availablePoolTypes,
    shouldFilterTinyBalances,
    setShouldFilterTinyBalances,
    hasTinyBalances,
    expandedPools,
    filteredExpandedPools,
  }
}

export const PortfolioFiltersContext = createContext<UsePortfolioFiltersResult | null>(null)

export function PortfolioFiltersProvider({ children }: { children: React.ReactNode }) {
  const filters = usePortfolioFiltersLogic()

  return (
    <PortfolioFiltersContext.Provider value={filters}>{children}</PortfolioFiltersContext.Provider>
  )
}

export function usePortfolioFilters() {
  return useMandatoryContext(PortfolioFiltersContext, 'PortfolioFilters')
}

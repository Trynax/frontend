'use client'

import { useMandatoryContext } from '@repo/lib/shared/utils/contexts'
import { createContext, PropsWithChildren, useContext } from 'react'
import { Pool, PoolCore } from '../pool.types'
import { Erc4626Metadata } from './getErc4626Metadata'
import { PoolListItem } from '../pool.types'
import { getChainId } from '@repo/lib/config/app.config'
import { PoolMetadata, PoolsMetadata } from './getPoolsMetadata'
import type { AppChain } from '@repo/lib/shared/services/api/graphql-enums'

export type UsePoolsMetadataResult = ReturnType<typeof usePoolsMetadataLogic>
export const PoolsMetadataContext = createContext<UsePoolsMetadataResult | null>(null)

export function usePoolsMetadataLogic(
  erc4626Metadata: Erc4626Metadata[] | undefined,
  poolsMetadata: PoolsMetadata | undefined
) {
  function getErc4626Metadata(pool: Pick<PoolCore, 'tags'>): Erc4626Metadata[] {
    if (!erc4626Metadata) return []

    return erc4626Metadata.filter(_metadata =>
      pool.tags?.map(tag => tag?.toLowerCase()).includes(_metadata.id)
    )
  }

  function getPoolMetadata(
    pool: Pick<Pool | PoolListItem, 'chain' | 'address'>
  ): PoolMetadata | undefined {
    if (!poolsMetadata) return undefined

    const poolChainId = getChainId(pool.chain)

    return poolsMetadata?.[poolChainId]?.[pool.address]
  }

  function getErc4626MetadataForToken(
    chain: AppChain | number,
    tokenAddress: string
  ): Erc4626Metadata | undefined {
    if (!erc4626Metadata) return undefined

    const chainKey = typeof chain === 'number' ? String(chain) : String(getChainId(chain))
    const target = tokenAddress.toLowerCase()

    return erc4626Metadata.find(metadata =>
      metadata.addresses[chainKey]?.some(address => address.toLowerCase() === target)
    )
  }

  function getErc4626ProtocolId(chain: AppChain, tokenAddress: string): string | undefined {
    return getErc4626MetadataForToken(chain, tokenAddress)?.id
  }

  return {
    getErc4626Metadata,
    getErc4626MetadataForToken,
    getErc4626ProtocolId,
    getPoolMetadata,
  }
}

export function PoolsMetadataProvider({
  children,
  erc4626Metadata,
  poolsMetadata,
}: PropsWithChildren & {
  erc4626Metadata: Erc4626Metadata[] | undefined
  poolsMetadata: PoolsMetadata | undefined
}) {
  const hook = usePoolsMetadataLogic(erc4626Metadata, poolsMetadata)
  return <PoolsMetadataContext.Provider value={hook}>{children}</PoolsMetadataContext.Provider>
}

export const usePoolsMetadata = (): UsePoolsMetadataResult =>
  useMandatoryContext(PoolsMetadataContext, 'PoolsMetadata')

export const useOptionalPoolsMetadata = (): UsePoolsMetadataResult | null =>
  useContext(PoolsMetadataContext)

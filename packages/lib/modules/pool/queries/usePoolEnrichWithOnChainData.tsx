import { cloneDeep } from 'lodash'
import { Address, formatUnits, parseAbi } from 'viem'
import { useReadContracts } from 'wagmi'
import { useTokens } from '../../tokens/TokensProvider'
import { Pool } from '../pool.types'
import { BPT_DECIMALS } from '../pool.constants'
import type { GqlChain } from '@repo/lib/shared/services/api/generated/graphql'
import { bn, safeSum } from '@repo/lib/shared/utils/numbers'
import { getVaultConfig, isV3Pool } from '../pool.helpers'
import { getChainId } from '@repo/lib/config/app.config'
import { vaultExtensionAbi_V3 } from '@frontier-fi/sdk'
import { getCompositionTokens } from '../pool-tokens.utils'

const totalSupplyAbi = parseAbi(['function totalSupply() view returns (uint256)'])

export function usePoolEnrichWithOnChainData(pool: Pool) {
  const { priceFor, isLoadingTokenPrices } = useTokens()

  const {
    isLoading: isLoadingPool,
    poolTokenBalances,
    isPoolInRecoveryMode,
    totalSupply,
    nestedPoolData,
    refetch,
  } = useV3PoolOnchainData(pool)

  const clone = enrichPool({
    isLoading: isLoadingTokenPrices || isLoadingPool,
    pool,
    priceFor,
    poolTokenBalances,
    isPoolInRecoveryMode,
    totalSupply,
    nestedPoolData,
  })

  return { isLoading: isLoadingTokenPrices || isLoadingPool, pool: clone, refetch }
}

function useV3PoolOnchainData(pool: Pool) {
  const { vaultAddress } = getVaultConfig(pool)
  const chainId = getChainId(pool.chain)

  const v3Query = useReadContracts({
    query: {
      enabled: isV3Pool(pool),
    },
    allowFailure: false,
    contracts: [
      {
        chainId,
        abi: vaultExtensionAbi_V3,
        address: vaultAddress,
        functionName: 'getPoolTokenInfo',
        args: [pool.address as Address],
      },
      {
        chainId,
        abi: totalSupplyAbi,
        address: pool.address as Address,
        functionName: 'totalSupply',
        args: [],
      },
      {
        chainId,
        abi: vaultExtensionAbi_V3,
        address: vaultAddress,
        functionName: 'getPoolConfig',
        args: [pool.address as Address],
      },
    ],
  })

  const nestedPoolTokens = pool.poolTokens.filter(token => token.hasNestedPool)

  const v3QueryNestedPools = useReadContracts({
    query: {
      enabled: isV3Pool(pool) && pool.poolTokens.some(token => token.hasNestedPool),
    },
    allowFailure: false,
    contracts: [
      // first half of nestedPoolData will be token balances
      ...nestedPoolTokens.map(token => ({
        chainId,
        abi: vaultExtensionAbi_V3,
        address: vaultAddress,
        functionName: 'getPoolTokenInfo',
        args: [token.address as Address],
      })),
      // second half of nestedPoolData will be totalSupply
      ...nestedPoolTokens.map(token => ({
        chainId,
        abi: totalSupplyAbi,
        address: token.address as Address,
        functionName: 'totalSupply',
        args: [],
      })),
    ],
  })

  return {
    ...v3Query,
    poolTokenBalances: v3Query.data?.[0][2],
    isPoolInRecoveryMode: v3Query.data?.[2].isPoolInRecoveryMode,
    totalSupply: v3Query.data?.[1],
    nestedPoolData: v3QueryNestedPools.data,
  }
}

type Params = {
  isLoading: boolean
  pool: Pool
  priceFor: (address: string, chain: GqlChain) => number
  poolTokenBalances: readonly bigint[] | undefined
  isPoolInRecoveryMode: boolean | undefined
  totalSupply: bigint | undefined
  nestedPoolData: any // TODO: how to type this?
}

function enrichPool({
  isLoading,
  pool,
  priceFor,
  poolTokenBalances,
  isPoolInRecoveryMode,
  totalSupply,
  nestedPoolData,
}: Params) {
  if (isLoading || !poolTokenBalances) return pool

  const clone = cloneDeep(pool)

  const filteredTokens = getCompositionTokens(clone)

  clone.poolTokens.forEach((token, index) => {
    if (!poolTokenBalances) return
    const poolTokenBalance = poolTokenBalances[index]
    if (poolTokenBalance === undefined) return
    const tokenBalance = formatUnits(poolTokenBalance, token.decimals)
    token.balance = tokenBalance
    token.balanceUSD = bn(tokenBalance).times(priceFor(token.address, pool.chain)).toString()
  })

  clone.dynamicData.totalLiquidity = safeSum(
    filteredTokens.map(
      token => (priceFor(token.address, pool.chain) || 0) * parseFloat(token.balance)
    )
  )

  clone.dynamicData.totalShares = formatUnits(totalSupply || 0n, BPT_DECIMALS)

  if (nestedPoolData) {
    const nestedPoolTokens = clone.poolTokens.filter(poolToken => poolToken.hasNestedPool)
    const nestedPoolBalancesIndex = 0 // first half of nestedPoolData is token balances
    const totalSupplyIndex = nestedPoolData.length / 2 // second half of nestedPoolData is totalSupply

    nestedPoolTokens.forEach((poolToken, poolTokenIndex) => {
      if (!poolToken.nestedPool) return

      const totalSupply = nestedPoolData[totalSupplyIndex + poolTokenIndex]
      poolToken.nestedPool.totalShares = formatUnits(totalSupply || 0n, BPT_DECIMALS)

      poolToken.nestedPool.totalLiquidity = bn(poolToken.nestedPool.totalShares)
        .times(priceFor(poolToken.address, pool.chain))
        .toString()

      poolToken.nestedPool.nestedPercentage = bn(poolToken.balance)
        .div(poolToken.nestedPool.totalShares)
        .toString()

      poolToken.nestedPool.nestedShares = bn(poolToken.nestedPool.totalShares)
        .times(poolToken.nestedPool.nestedPercentage)
        .toString()

      poolToken.nestedPool.tokens.forEach((nestedPoolToken, nestedPoolTokenIndex) => {
        nestedPoolToken.balance = bn(
          formatUnits(
            nestedPoolData[nestedPoolBalancesIndex + poolTokenIndex][2][nestedPoolTokenIndex],
            nestedPoolToken.decimals
          )
        )
          .times(bn(poolToken.nestedPool?.nestedPercentage || 0))
          .toString()

        nestedPoolToken.balanceUSD = bn(nestedPoolToken.balance)
          .times(priceFor(nestedPoolToken.address, pool.chain))
          .toString()
      })
    })
  }

  if (isPoolInRecoveryMode !== undefined) clone.dynamicData.isInRecoveryMode = isPoolInRecoveryMode

  return clone
}

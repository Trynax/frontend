import { PROJECT_CONFIG } from '@repo/lib/config/getProjectConfig'
import { TOTAL_APR_TYPES } from '@repo/lib/shared/hooks/useAprTooltip'
import type {
  GqlPoolAprItem,
  GqlPoolTokenDetail,
} from '@repo/lib/shared/services/api/graphql-derived-types'
import { GetPoolQuery } from '@repo/lib/shared/services/api/generated/graphql'
import type { GqlChain, GqlPoolType } from '@repo/lib/shared/services/api/generated/graphql'
import {
  AppChain,
  GqlChainValues,
  GqlPoolTypeValues,
} from '@repo/lib/shared/services/api/graphql-enums'
import { Numberish, bn, fNum, isBnParseable } from '@repo/lib/shared/utils/numbers'
import type BigNumber from 'bignumber.js'
import { cloneDeep } from 'lodash'
import { AppRouterInstance } from 'next/dist/shared/lib/app-router-context.shared-runtime'
import { Address, formatUnits, parseUnits } from 'viem'
import { TokenAmountHumanReadable } from '../tokens/token.types'
import { ClaimablePool } from './actions/claim/ClaimProvider'
import {
  BaseVariant,
  FetchPoolProps,
  PoolAction,
  PoolListItem,
  PoolVariant,
  PoolCore,
} from './pool.types'
import { Pool } from './pool.types'
import { isSameAddress } from '@frontier-fi/sdk'

// URL slug for each chain
export enum ChainSlug {
  Ethereum = 'ethereum',
  Arbitrum = 'arbitrum',
  Polygon = 'polygon',
  Avalanche = 'avalanche',
  Base = 'base',
  Optimisim = 'optimism',
  Gnosis = 'gnosis',
  Sepolia = 'sepolia',
  Mode = 'mode',
  Fraxtal = 'fraxtal',
  HyperEVM = 'hyperevm',
  Plasma = 'plasma',
  Monad = 'monad',
}

// Maps app chain ids to URL slug (AppChain is a superset of Frontier API GqlChain)
export const chainToSlugMap: Partial<Record<AppChain, ChainSlug>> = {
  [GqlChainValues.Mainnet]: ChainSlug.Ethereum,
  [GqlChainValues.Arbitrum]: ChainSlug.Arbitrum,
  [GqlChainValues.Polygon]: ChainSlug.Polygon,
  [GqlChainValues.Avalanche]: ChainSlug.Avalanche,
  [GqlChainValues.Base]: ChainSlug.Base,
  [GqlChainValues.Optimism]: ChainSlug.Optimisim,
  [GqlChainValues.Gnosis]: ChainSlug.Gnosis,
  [GqlChainValues.Sepolia]: ChainSlug.Sepolia,
  [GqlChainValues.Hyperevm]: ChainSlug.HyperEVM,
  [GqlChainValues.Plasma]: ChainSlug.Plasma,
  [GqlChainValues.Monad]: ChainSlug.Monad,
}

const slugToChainMap = new Map<string, AppChain>(
  Object.entries(chainToSlugMap).flatMap(([chain, slug]) =>
    slug ? [[slug, chain as AppChain]] : []
  )
)

export function tryGetChainSlug(chainSlug: string): AppChain | undefined {
  return slugToChainMap.get(chainSlug)
}

export function tryGetSupportedChainSlug(chainSlug: string): GqlChain | undefined {
  const chain = tryGetChainSlug(chainSlug)
  if (!chain || !PROJECT_CONFIG.supportedNetworks.includes(chain)) return undefined
  return chain
}

export function getChainSlug(chainSlug: ChainSlug): AppChain {
  const chain = tryGetChainSlug(chainSlug)
  if (!chain) throw new Error(`Chain ${chainSlug} is not a valid chainName`)
  return chain
}

function getVariant(_type: GqlPoolType, protocolVersion: number | undefined): PoolVariant {
  if (protocolVersion === 3) return BaseVariant.v3
  return BaseVariant.v2
}

/**
 * Constructs path to pool detail page.
 * @returns {String} Path to pool detail page.
 */

export function getPoolPath(params: Pick<PoolCore, 'id' | 'chain' | 'type' | 'protocolVersion'>) {
  const variant = getVariant(params.type, params.protocolVersion)
  return `/pools/${chainToSlugMap[params.chain]}/${variant}/${params.id}`
}

export function getNestedPoolPath({
  pool,
  nestedPoolAddress,
}: {
  pool: PoolCore
  nestedPoolAddress: Address
}) {
  const variant = getVariant(pool.type, pool.protocolVersion)
  return `/pools/${chainToSlugMap[pool.chain]}/${variant}/${nestedPoolAddress}`
}

// TODO: the following 2 functions (getAprLabel & getTotalAprLabel) most likely need revisiting somewhere in the near future and refactored to just one
/**
 * Constructs path to pool action page.
 * @param {String} id Pool ID could be ID or address depending on variant.
 * @param {GqlChain} chain Chain enum.
 * @param {String} variant Pool variant, defaults to v2.
 * @param {PoolAction} action Pool action.
 * @returns {String} Path to pool detail page.
 */
export function getPoolActionPath({
  id,
  chain,
  variant = BaseVariant.v2,
  action,
}: FetchPoolProps & { action: PoolAction }) {
  return `/pools/${chainToSlugMap[chain]}/${variant}/${id}/${action}`
}

/**
 * Calculates the total APR based on the array of APR items and an optional boost value.
 *
 * @param {GqlPoolAprItem[]} aprItems - The array of APR items to calculate the total APR from.
 * @returns {[BigNumber, BigNumber]} The total APR range.
 */
export function getTotalApr(aprItems: GqlPoolAprItem[]): [BigNumber, BigNumber] {
  let minTotal = bn(0)
  let maxTotal = bn(0)

  aprItems
    // Filter known APR types to avoid including new unknown API types that are not yet displayed in the APR tooltip
    .filter(item => TOTAL_APR_TYPES.includes(item.type))
    .forEach(item => {
      if (!isBnParseable(item.apr)) return

      minTotal = bn(item.apr).plus(minTotal)
      maxTotal = bn(item.apr).plus(maxTotal)
    })

  return [minTotal, maxTotal]
}

/**
 * Calculates the total APR label based on the array of APR items and an optional boost value.
 *
 * @param {GqlPoolAprItem[]} aprItems - The array of APR items to calculate the total APR label from.
 * @returns {string} The formatted total APR label.
 */
export function getTotalAprLabel(aprItems: GqlPoolAprItem[], canBeNegative = false): string {
  const [minTotal, maxTotal] = getTotalApr(aprItems)

  if (minTotal.eq(maxTotal)) {
    return fNum('apr', minTotal.toString(), { canBeNegative }) // only a single apr could be negative?
  } else {
    return `${fNum('apr', minTotal.toString())} - ${fNum('apr', maxTotal.toString())}`
  }
}

export function getTotalAprRaw(aprItems: GqlPoolAprItem[]): string {
  const [minTotal] = getTotalApr(aprItems)
  return minTotal.toString()
}

// Maps GraphQL pool type enum to human readable label for UI (Frontier: W / S / GYROE only).
const poolTypeLabelMap: Partial<Record<GqlPoolType, string>> = {
  [GqlPoolTypeValues.Weighted]: 'Weighted',
  [GqlPoolTypeValues.Stable]: 'Stable',
  [GqlPoolTypeValues.GyroE]: 'Concentrated',
}

export function getPoolTypeLabel(type: GqlPoolType): string {
  const label = type.replace(/_/g, ' ').toLowerCase()
  return poolTypeLabelMap[type] ?? label.charAt(0).toUpperCase() + label.slice(1)
}

export const poolClickHandler = (
  event: React.MouseEvent<HTMLElement>,
  pool: Pool | PoolListItem,
  router: AppRouterInstance
) => {
  const poolPath = getPoolPath(pool)

  if (event.ctrlKey || event.metaKey) {
    window.open(poolPath, '_blank', 'noopener,noreferrer')
  } else {
    router.push(poolPath)
  }
}

// Prefetch pool page on hover, otherwise there is a significant delay
// between clicking the pool and the pool page loading.
export const poolMouseEnterHandler = (
  event: React.MouseEvent<HTMLElement>,
  pool: Pool | PoolListItem,
  router: AppRouterInstance
) => {
  const poolPath = getPoolPath(pool)
  router.prefetch(poolPath)
}

/** Frontier API has no composable stable pools (WEIGHTED | STABLE | ECLP only). */
export function isComposableStablePool(_pool?: GetPoolQuery['pool']): boolean {
  return false
}

export function getProportionalExitAmountsForBptIn(
  bptInHumanReadable: string,
  poolTokens: GqlPoolTokenDetail[],
  poolTotalShares: string
): TokenAmountHumanReadable[] {
  const bptInAmountScaled = parseUnits(bptInHumanReadable, 18)
  return getProportionalExitAmountsFromScaledBptIn(bptInAmountScaled, poolTokens, poolTotalShares)
}

export function getProportionalExitAmountsFromScaledBptIn(
  bptIn: bigint,
  poolTokens: { balance: string; decimals: number; address: string }[],
  poolTotalShares: string
): TokenAmountHumanReadable[] {
  const bptTotalSupply = parseUnits(poolTotalShares, 18)

  return poolTokens.map(token => {
    const tokenBalance = parseUnits(token.balance, token.decimals)
    const tokenProportionalAmount = bptTotalSupply ? (bptIn * tokenBalance) / bptTotalSupply : 0n

    return {
      address: token.address,
      amount: formatUnits(tokenProportionalAmount, token.decimals),
    }
  })
}

/**
 *
 * @description Returns a map of pool by gauge id
 * @example getPoolsByGaugesMap(pools) => { '0x123': pool1, '0x456': pool2 }
 */
/** Frontier has no gauges — always empty. */
export function getPoolsByGaugesMap(_pools: ClaimablePool[]): Record<string, ClaimablePool> {
  return {}
}

export function calcPotentialYieldFor(pool: Pool, amountUsd: Numberish): string {
  const [, maxTotalApr] = getTotalApr(pool.dynamicData.aprItems)

  return bn(amountUsd).times(maxTotalApr).div(52).toString()
}

export function getXavePoolLink(chain: string, poolAddress: string) {
  return `https://app.xave.co/pool/${chain.toLowerCase()}/${poolAddress}`
}

export function shouldHideSwapFee(_poolType: GqlPoolType) {
  return false
}

export function shouldCallComputeDynamicSwapFee(pool: Pool) {
  return pool.hook && pool.hook.config?.shouldCallComputeDynamicSwapFee
}

/**
 * Removes hook data from pool if the hook address is the same as the pool address.
 * This is necessary for pools that have a hook with the same address as the pool, these can be ignored in the ui but not in the api
 */
export function removeHookDataFromPoolIfNecessary(pool: Pool | PoolListItem) {
  const clone = cloneDeep(pool)

  if (clone.hook && isSameAddress(clone.hook.address as Address, clone.address as Address)) {
    ;(clone as Record<string, unknown>).hook = undefined
  }

  return clone
}

export function hasMultipleNetworks(supportedNetworks: GqlChain[]) {
  return supportedNetworks.length > 1
}

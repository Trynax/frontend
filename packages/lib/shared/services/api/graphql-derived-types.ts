/** Derived type aliases for broad schema object types that Codegen 6 no longer emits.
 *  Codegen 5 generated standalone types like GqlToken, GqlPoolElement, etc.
 *  Codegen 6 only emits operation-specific result types and fragment types.
 *  These aliases restore the old names so consumers don't need refactoring. */

import type {
  GetTokensQuery,
  GetTokenPricesQuery,
  GetPoolQuery,
  GetPoolsQuery,
  GetPoolEventsQuery,
  PoolTokensFragment,
  HookFragment,
  Erc4626ReviewDataFragment,
} from './generated/graphql.ts'

// ── Token types ──

type _GqlTokenData = GetTokensQuery['tokens'][number]
// Note: coingeckoId and priceRateProviderData are made required here to match
// ApiToken = Omit<GetTokensQuery['tokens'][number], '__typename'> which has them as required.
// Test data that omits these fields uses `as GqlToken` assertions.
export type GqlToken = Omit<_GqlTokenData, 'coingeckoId' | 'priceRateProviderData'> & {
  coingeckoId: string | null
  priceRateProviderData: _GqlTokenData['priceRateProviderData']
}
export type GqlTokenPrice = GetTokenPricesQuery['tokenPrices'][number]

// ── Pool discriminated union members ──

/** Any concrete pool returned by GetPool (Weighted | Stable | Gyro). */
export type GqlPoolElement = GetPoolQuery['pool'] & {
  owner?: string
}
export type GqlPoolWeighted = Extract<GetPoolQuery['pool'], { __typename: 'GqlPoolWeighted' }>
export type GqlPoolGyro = Extract<GetPoolQuery['pool'], { __typename: 'GqlPoolGyro' }>
export type GqlPoolStable = Extract<GetPoolQuery['pool'], { __typename: 'GqlPoolStable' }>

// ── Common pool type: union of all pool __typename variants ──

export type GqlPoolBase = GetPoolQuery['pool']

// ── Pool list (minimal) types ──

export type GqlPoolMinimal = GetPoolsQuery['pools'][number]

// ── Token detail / nested pool types ──

export type GqlPoolTokenDetail = PoolTokensFragment
export type GqlNestedPool = NonNullable<PoolTokensFragment['nestedPool']>

// ── User balance types ──

export type GqlPoolUserBalance = NonNullable<GetPoolsQuery['pools'][number]['userBalance']>

// ── Pool event types ──

export type GqlPoolAddRemoveEventV3 = Extract<
  GetPoolEventsQuery['poolEvents'][number],
  { __typename: 'GqlPoolAddRemoveEventV3' }
>
export type GqlPoolSwapEventV3 = Extract<
  GetPoolEventsQuery['poolEvents'][number],
  { __typename: 'GqlPoolSwapEventV3' }
>

// ── APR item types ──

export type GqlPoolAprItem = NonNullable<
  NonNullable<
    GetPoolQuery['pool'] extends infer P
      ? P extends { dynamicData?: { aprItems?: Array<infer T> } }
        ? T
        : never
      : never
  >
>

// ── Price rate provider / review data types (inline objects) ──

export type GqlPriceRateProviderData = {
  __typename?: 'GqlPriceRateProviderData'
  address: string
  reviewed: boolean
  name: string | null
  warnings: Array<string> | null
  summary?: string | null
  reviewFile?: string | null
  factory?: string | null
  upgradeableComponents?: Array<{
    __typename?: 'GqlPriceRateProviderUpgradeableComponent'
    entryPoint: string
    implementationReviewed: string
  } | null> | null
}
export type GqlPriceRateProviderUpgradeableComponent = NonNullable<
  NonNullable<GqlPriceRateProviderData['upgradeableComponents']>
>[number]

/** Frontier hooks have no review data; shape kept structurally so review UI can short-circuit. */
export type GqlHookReviewData = {
  warnings?: string[] | null
  summary?: string | null
  reviewFile?: string | null
}
export type GqlHook = HookFragment & {
  reviewData?: GqlHookReviewData | null
}

export type Erc4626ReviewData = Erc4626ReviewDataFragment

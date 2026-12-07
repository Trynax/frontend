/** Runtime constants for GraphQL enum-like union types.
 *  Codegen 6 emits these as `type` unions only (no runtime object),
 *  so we mirror each literal set as a const object for runtime use.
 */

import type {
  GqlChain,
  GqlHookType,
  GqlPoolAprItemType,
  GqlPoolEventType,
  GqlPoolOrderBy,
  GqlPoolOrderDirection,
  GqlPoolSnapshotDataRange,
  GqlPoolType,
  GqlSorSwapType,
} from './generated/graphql.ts'

export const GqlChainValues = {
  Arbitrum: 'ARBITRUM',
  Avalanche: 'AVALANCHE',
  Base: 'BASE',
  Mainnet: 'MAINNET',
  Monad: 'MONAD',
  Sepolia: 'SEPOLIA',
} as const

/** App chain ids (network configs). Superset of the Frontier API `GqlChain` enum (adds Arbitrum & Avalanche). */
export type AppChain = GqlChain | 'ARBITRUM' | 'AVALANCHE'

export const GqlHookTypeValues = {
  Unknown: 'UNKNOWN',
} as const satisfies Record<string, GqlHookType>

export const GqlPoolAprItemTypeValues = {
  DynamicSwapFee24h: 'DYNAMIC_SWAP_FEE_24H',
  IbYield: 'IB_YIELD',
  Merkl: 'MERKL',
  Surplus: 'SURPLUS',
  Surplus7d: 'SURPLUS_7D',
  Surplus24h: 'SURPLUS_24H',
  Surplus30d: 'SURPLUS_30D',
  SwapFee: 'SWAP_FEE',
  SwapFee7d: 'SWAP_FEE_7D',
  SwapFee24h: 'SWAP_FEE_24H',
  SwapFee30d: 'SWAP_FEE_30D',
} as const satisfies Record<string, GqlPoolAprItemType>

export const GqlPoolEventTypeValues = {
  Add: 'ADD',
  Remove: 'REMOVE',
  Swap: 'SWAP',
} as const satisfies Record<string, GqlPoolEventType>

export const GqlPoolOrderByValues = {
  Apr: 'apr',
  Fees24h: 'fees24h',
  TotalLiquidity: 'totalLiquidity',
  TotalShares: 'totalShares',
  UserBalanceUsd: 'userbalanceUsd',
  Volume24h: 'volume24h',
} as const satisfies Record<string, GqlPoolOrderBy>

export const GqlPoolOrderDirectionValues = {
  Asc: 'asc',
  Desc: 'desc',
} as const satisfies Record<string, GqlPoolOrderDirection>

export const GqlPoolSnapshotDataRangeValues = {
  AllTime: 'ALL_TIME',
  NinetyDays: 'NINETY_DAYS',
  OneHundredEightyDays: 'ONE_HUNDRED_EIGHTY_DAYS',
  OneYear: 'ONE_YEAR',
  ThirtyDays: 'THIRTY_DAYS',
} as const satisfies Record<string, GqlPoolSnapshotDataRange>

export const GqlPoolTypeValues = {
  GyroE: 'GYROE',
  Stable: 'STABLE',
  Weighted: 'WEIGHTED',
} as const satisfies Record<string, GqlPoolType>

export const GqlSorSwapTypeValues = {
  ExactIn: 'EXACT_IN',
  ExactOut: 'EXACT_OUT',
} as const satisfies Record<string, GqlSorSwapType>

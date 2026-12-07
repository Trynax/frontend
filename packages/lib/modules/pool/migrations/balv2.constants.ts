import { ChainId } from '@frontier-fi/sdk'
import { Address, parseAbi } from 'viem'

export type BalV2SupportedChainId = typeof ChainId.MAINNET | typeof ChainId.BASE

export type BalV2ContractAddresses = {
  vault: Address
  balancerQueries: Address
}

/**
 * Verified external Balancer V2 contract addresses for supported migration chains.
 * Kept self-contained under `migrations/` so `@frontier-fi/sdk` remains V3-only.
 */
export const BALANCER_V2_CONTRACTS: Record<BalV2SupportedChainId, BalV2ContractAddresses> = {
  [ChainId.MAINNET]: {
    vault: '0xBA12222222228d8Ba445958a75a0704d566BF2C8',
    balancerQueries: '0xE39B5e3B6D74016b2F6A9673D7d7493B6DF549d5',
  },
  [ChainId.BASE]: {
    vault: '0xBA12222222228d8Ba445958a75a0704d566BF2C8',
    balancerQueries: '0x300ab2038eac391f26d9f895dc61f8f66a548833',
  },
}

/**
 * Balancer LiquidityGaugeFactory v2 on Ethereum Mainnet.
 * Used as a fallback during server hydration when `migration.json` omits explicit `gauges`.
 */
export const BALANCER_MAINNET_GAUGE_FACTORY_V2: Address =
  '0xf1665E19bc105BE4EDD3739F88315cC699cc5b65'

/**
 * Balancer V2 ExitKind values for proportional and recovery-mode exits.
 * - Weighted, GyroECLP, Stable, MetaStable: EXACT_BPT_IN_FOR_TOKENS_OUT = 1
 * - ComposableStable: EXACT_BPT_IN_FOR_ALL_TOKENS_OUT = 2
 * - Recovery Mode (all recovery-capable V2 pools): RECOVERY_MODE_EXIT_KIND = 255
 */
export const BALANCER_V2_EXIT_KIND = {
  STANDARD_PROPORTIONAL: 1n,
  COMPOSABLE_STABLE_PROPORTIONAL: 2n,
  RECOVERY_MODE: 255n,
} as const

export function isBalV2SupportedChain(chainId: number): chainId is BalV2SupportedChainId {
  return chainId === ChainId.MAINNET || chainId === ChainId.BASE
}

export const balancerV2VaultAbi = parseAbi([
  'function getPoolTokens(bytes32 poolId) view returns (address[] tokens, uint256[] balances, uint256 lastChangeBlock)',
  'function exitPool(bytes32 poolId, address sender, address recipient, (address[] assets, uint256[] minAmountsOut, bytes userData, bool toInternalBalance) request)',
])

export const balancerV2PoolReadAbi = parseAbi([
  'function name() view returns (string)',
  'function symbol() view returns (string)',
  'function getPoolId() view returns (bytes32)',
  'function totalSupply() view returns (uint256)',
  'function getActualSupply() view returns (uint256)',
  'function getPausedState() view returns (bool paused, uint256 pauseWindowEndTime, uint256 bufferPeriodDuration)',
  'function inRecoveryMode() view returns (bool)',
])

export const balancerV2QueriesAbi = parseAbi([
  'function queryExit(bytes32 poolId, address sender, address recipient, (address[] assets, uint256[] minAmountsOut, bytes userData, bool toInternalBalance) request) returns (uint256 bptIn, uint256[] amountsOut)',
])

export const balancerV2GaugeFactoryAbi = parseAbi([
  'function getPoolGauge(address pool) view returns (address)',
])

/**
 * Aave Safety Module StakeToken (e.g. stkABPTv2 at 0x9eDA81C21C273a82BE9Bbc19B6A6182212068101).
 * Note: `redeem(address to, uint256 amount)` casts `amount` to `uint104` internally — always pass
 * exact redeemable share balance, never `maxUint256`.
 */
export const aaveStakeTokenAbi = parseAbi([
  'function balanceOf(address account) view returns (uint256)',
  'function getCooldownSeconds() view returns (uint256)',
  'function UNSTAKE_WINDOW() view returns (uint256)',
  'function inPostSlashingPeriod() view returns (bool)',
  'function stakersCooldowns(address staker) view returns (uint40 timestamp, uint216 amount)',
  'function previewRedeem(uint256 shares) view returns (uint256)',
  'function cooldown()',
  'function redeem(address to, uint256 amount)',
])

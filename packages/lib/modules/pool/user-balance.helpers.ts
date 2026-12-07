import { bn, isBnParseable } from '@repo/lib/shared/utils/numbers'
import { Pool, PoolListItem } from './pool.types'
import { parseUnits } from 'viem'
import { BPT_DECIMALS } from './pool.constants'
import { HumanAmount } from '@frontier-fi/sdk'

export function getUserTotalBalance(pool: Pool | PoolListItem): HumanAmount {
  const userBalance = pool.userBalance
  if (!userBalance) return '0'

  return isBnParseable(userBalance.totalBalance)
    ? (bn(userBalance.totalBalance).toFixed(18) as HumanAmount)
    : '0'
}

export function getUserWalletBalance(pool: Pool): HumanAmount {
  const userBalance = pool.userBalance
  if (!userBalance) return '0'

  return userBalance.walletBalance as HumanAmount
}

export function getUserWalletBalanceUsd(pool: Pool): number {
  const userBalance = pool.userBalance
  if (!userBalance) return 0

  return userBalance.walletBalanceUsd
}

export function getUserWalletBalanceInt(pool: Pool): bigint {
  return parseUnits(bn(getUserWalletBalance(pool)).toFixed(), BPT_DECIMALS)
}

export function getUserTotalBalanceUsd(pool: Pool | PoolListItem): number {
  const userBalance = pool.userBalance
  if (!userBalance || !userBalance.totalBalanceUsd) return 0

  return userBalance.totalBalanceUsd
}

export function getUserTotalBalanceInt(pool: Pool): bigint {
  // toFixed(18) ensures the value cannot exceed 18 decimals when passed into parseUnits.
  const totalBalanceStr = getUserTotalBalance(pool)

  const totalBalance = isBnParseable(totalBalanceStr)
    ? bn(totalBalanceStr).toFixed(BPT_DECIMALS)
    : '0'

  return parseUnits(totalBalance, BPT_DECIMALS)
}

export function hasTotalBalance(pool: Pool) {
  const totalBalance = getUserTotalBalance(pool)
  return isBnParseable(totalBalance) && bn(totalBalance).gt(0)
}

export function hasTinyBalance(pool: Pool | PoolListItem, minUsdBalance = 0.01): boolean {
  const userBalance = pool.userBalance
  if (!userBalance) return false
  return bn(getUserTotalBalanceUsd(pool)).lt(minUsdBalance)
}

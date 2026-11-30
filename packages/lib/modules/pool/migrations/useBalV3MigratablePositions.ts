'use client'

import { vaultExtensionAbi_V3 } from '@frontier-fi/sdk'
import { getGqlChain } from '@repo/lib/config/app.config'
import { SupportedChainId } from '@repo/lib/config/config.types'
import { useTokens } from '@repo/lib/modules/tokens/TokensProvider'
import { balancerV2VaultAbi } from '@repo/lib/modules/web3/contracts/abi/generated'
import { useUserAccount } from '@repo/lib/modules/web3/UserAccountProvider'
import { isSameAddress } from '@repo/lib/shared/utils/addresses'
import { useMemo } from 'react'
import { Address, erc20Abi, formatUnits } from 'viem'
import { useReadContracts } from 'wagmi'
import {
  aaveStakeTokenAbi,
  BALANCER_V2_CONTRACTS,
  balancerV2PoolReadAbi,
  isBalV2SupportedChain,
} from './balv2.constants'
import { BALANCER_V3_CONTRACTS, isBalV3SupportedChain } from './balv3.constants'
import { getSourcePoolGaugeAddresses, isBalV2SourcePool, PoolMigration } from './getPoolMigrations'

const ONE_E18 = 10n ** 18n

export type GaugeStakedBalance = {
  gaugeAddress: Address
  balance: bigint
}

export type AaveStakePosition = {
  stakeTokenAddress: Address
  sharesBalance: bigint
  bptBalance: bigint
  cooldownSeconds: bigint
  unstakeWindow: bigint
  cooldownTimestamp: bigint
  cooldownAmount: bigint
  inPostSlashingPeriod: boolean
  canRedeemImmediately: boolean
}

export type MigratableBalV3Position = {
  migration: PoolMigration
  walletBptBalance: bigint
  stakedBptBalance: bigint
  gaugeBalances?: GaugeStakedBalance[]
  aaveStake?: AaveStakePosition
  totalBptBalance: bigint
  estimatedUsdValue: number
}

export type MigratablePosition = MigratableBalV3Position

type MulticallEntry = {
  migration: PoolMigration
  walletIndex: number
  gaugeEntries: Array<{ gaugeAddress: Address; index: number }>
  aaveStakeIndices?: {
    stakeTokenAddress: Address
    balanceIndex: number
    cooldownSecondsIndex: number
    unstakeWindowIndex: number
    inPostSlashingIndex: number
    stakersCooldownsIndex: number
    previewRedeemIndex: number
  }
  totalSupplyIndex: number
  actualSupplyIndex?: number
  poolTokensIndex: number
}

type NormalizedPoolBalances = {
  tokens: readonly Address[]
  balances: readonly bigint[]
}

export function isAaveCooldownWindowActive(
  stake: Pick<
    AaveStakePosition,
    | 'sharesBalance'
    | 'cooldownSeconds'
    | 'unstakeWindow'
    | 'cooldownTimestamp'
    | 'cooldownAmount'
    | 'inPostSlashingPeriod'
  >,
  nowSeconds: bigint = BigInt(Math.floor(Date.now() / 1000))
): boolean {
  if (stake.sharesBalance <= 0n) return false
  if (stake.inPostSlashingPeriod) return true
  if (stake.cooldownTimestamp <= 0n || stake.cooldownAmount < stake.sharesBalance) return false

  const windowStart = stake.cooldownTimestamp + stake.cooldownSeconds
  const windowEnd = windowStart + stake.unstakeWindow

  return nowSeconds >= windowStart && nowSeconds <= windowEnd
}

export function canRedeemAaveStakeWithoutWaiting(
  stake: Pick<
    AaveStakePosition,
    | 'sharesBalance'
    | 'cooldownSeconds'
    | 'unstakeWindow'
    | 'cooldownTimestamp'
    | 'cooldownAmount'
    | 'inPostSlashingPeriod'
  >,
  nowSeconds?: bigint
): boolean {
  if (stake.sharesBalance <= 0n) return false
  if (stake.cooldownSeconds === 0n) return true
  return isAaveCooldownWindowActive(stake, nowSeconds)
}

export function useBalV3MigratablePositions(poolMigrations: PoolMigration[]) {
  const { userAddress, isConnected } = useUserAccount()
  const { usdValueForTokenAddress } = useTokens()

  const supportedMigrations = useMemo(
    () =>
      poolMigrations.filter(
        migration =>
          (migration.old.protocol === 3 && isBalV3SupportedChain(migration.old.chainId)) ||
          (migration.old.protocol === 2 && isBalV2SupportedChain(migration.old.chainId))
      ),
    [poolMigrations]
  )

  const isEnabled = isConnected && Boolean(userAddress) && supportedMigrations.length > 0

  const { contracts, entries } = useMemo(() => {
    if (!isEnabled || !userAddress) {
      return { contracts: [] as any[], entries: [] as MulticallEntry[] }
    }

    const builtContracts: any[] = []
    const builtEntries: MulticallEntry[] = []

    for (const migration of supportedMigrations) {
      const chainId = migration.old.chainId

      if (migration.old.protocol === 3 && !isBalV3SupportedChain(chainId)) continue
      if (migration.old.protocol === 2 && !isBalV2SupportedChain(chainId)) continue

      const walletIndex = builtContracts.length

      builtContracts.push({
        chainId,
        abi: erc20Abi,
        address: migration.old.id,
        functionName: 'balanceOf',
        args: [userAddress],
      })

      const gaugeEntries: Array<{ gaugeAddress: Address; index: number }> = []

      for (const gaugeAddress of getSourcePoolGaugeAddresses(migration.old)) {
        const index = builtContracts.length

        builtContracts.push({
          chainId,
          abi: erc20Abi,
          address: gaugeAddress,
          functionName: 'balanceOf',
          args: [userAddress],
        })

        gaugeEntries.push({ gaugeAddress, index })
      }

      let aaveStakeIndices: MulticallEntry['aaveStakeIndices']

      if (isBalV2SourcePool(migration.old) && migration.old.aaveStakeToken) {
        const stakeTokenAddress = migration.old.aaveStakeToken

        const balanceIndex = builtContracts.length

        builtContracts.push({
          chainId,
          abi: aaveStakeTokenAbi,
          address: stakeTokenAddress,
          functionName: 'balanceOf',
          args: [userAddress],
        })

        const cooldownSecondsIndex = builtContracts.length

        builtContracts.push({
          chainId,
          abi: aaveStakeTokenAbi,
          address: stakeTokenAddress,
          functionName: 'getCooldownSeconds',
        })

        const unstakeWindowIndex = builtContracts.length

        builtContracts.push({
          chainId,
          abi: aaveStakeTokenAbi,
          address: stakeTokenAddress,
          functionName: 'UNSTAKE_WINDOW',
        })

        const inPostSlashingIndex = builtContracts.length

        builtContracts.push({
          chainId,
          abi: aaveStakeTokenAbi,
          address: stakeTokenAddress,
          functionName: 'inPostSlashingPeriod',
        })

        const stakersCooldownsIndex = builtContracts.length

        builtContracts.push({
          chainId,
          abi: aaveStakeTokenAbi,
          address: stakeTokenAddress,
          functionName: 'stakersCooldowns',
          args: [userAddress],
        })

        const previewRedeemIndex = builtContracts.length

        builtContracts.push({
          chainId,
          abi: aaveStakeTokenAbi,
          address: stakeTokenAddress,
          functionName: 'previewRedeem',
          args: [ONE_E18],
        })

        aaveStakeIndices = {
          stakeTokenAddress,
          balanceIndex,
          cooldownSecondsIndex,
          unstakeWindowIndex,
          inPostSlashingIndex,
          stakersCooldownsIndex,
          previewRedeemIndex,
        }
      }

      const totalSupplyIndex = builtContracts.length

      builtContracts.push({
        chainId,
        abi: erc20Abi,
        address: migration.old.id,
        functionName: 'totalSupply',
      })

      let actualSupplyIndex: number | undefined

      if (isBalV2SourcePool(migration.old) && migration.old.v2PoolKind === 'composableStable') {
        actualSupplyIndex = builtContracts.length

        builtContracts.push({
          chainId,
          abi: balancerV2PoolReadAbi,
          address: migration.old.id,
          functionName: 'getActualSupply',
        })
      }

      const poolTokensIndex = builtContracts.length

      if (isBalV2SourcePool(migration.old) && isBalV2SupportedChain(chainId)) {
        builtContracts.push({
          chainId,
          abi: balancerV2VaultAbi,
          address: BALANCER_V2_CONTRACTS[chainId].vault,
          functionName: 'getPoolTokens',
          args: [migration.old.poolId],
        })
      } else if (isBalV3SupportedChain(chainId)) {
        builtContracts.push({
          chainId,
          abi: vaultExtensionAbi_V3,
          address: BALANCER_V3_CONTRACTS[chainId].vault,
          functionName: 'getPoolTokenInfo',
          args: [migration.old.id],
        })
      }

      builtEntries.push({
        migration,
        walletIndex,
        gaugeEntries,
        aaveStakeIndices,
        totalSupplyIndex,
        actualSupplyIndex,
        poolTokensIndex,
      })
    }

    return { contracts: builtContracts, entries: builtEntries }
  }, [isEnabled, supportedMigrations, userAddress])

  const { data, isLoading, refetch } = useReadContracts({
    query: {
      enabled: isEnabled && contracts.length > 0,
    },
    allowFailure: true,
    contracts,
  })

  const migratablePositions = useMemo<MigratableBalV3Position[]>(() => {
    if (!isEnabled || !data || entries.length === 0) return []

    const positions: MigratableBalV3Position[] = []

    for (const entry of entries) {
      const walletBptBalance = readBigintResult(data[entry.walletIndex])

      const gaugeBalances: GaugeStakedBalance[] = []
      let gaugeTotalBalance = 0n

      for (const gaugeEntry of entry.gaugeEntries) {
        const balance = readBigintResult(data[gaugeEntry.index])

        if (balance > 0n) {
          gaugeBalances.push({ gaugeAddress: gaugeEntry.gaugeAddress, balance })
          gaugeTotalBalance += balance
        }
      }

      let aaveStake: AaveStakePosition | undefined
      let aaveRedeemableBptBalance = 0n

      if (entry.aaveStakeIndices) {
        const sharesBalance = readBigintResult(data[entry.aaveStakeIndices.balanceIndex])

        if (sharesBalance > 0n) {
          const cooldownSeconds = readBigintResult(
            data[entry.aaveStakeIndices.cooldownSecondsIndex]
          )

          const unstakeWindow = readBigintResult(data[entry.aaveStakeIndices.unstakeWindowIndex])

          const inPostSlashingPeriod = readBooleanResult(
            data[entry.aaveStakeIndices.inPostSlashingIndex]
          )

          const [cooldownTimestamp, cooldownAmount] = readCooldownTupleResult(
            data[entry.aaveStakeIndices.stakersCooldownsIndex]
          )

          const assetsPerShare = readBigintResult(data[entry.aaveStakeIndices.previewRedeemIndex])

          const bptBalance =
            assetsPerShare > 0n ? (sharesBalance * assetsPerShare) / ONE_E18 : sharesBalance

          const canRedeemImmediately = canRedeemAaveStakeWithoutWaiting({
            sharesBalance,
            cooldownSeconds,
            unstakeWindow,
            cooldownTimestamp,
            cooldownAmount,
            inPostSlashingPeriod,
          })

          aaveStake = {
            stakeTokenAddress: entry.aaveStakeIndices.stakeTokenAddress,
            sharesBalance,
            bptBalance,
            cooldownSeconds,
            unstakeWindow,
            cooldownTimestamp,
            cooldownAmount,
            inPostSlashingPeriod,
            canRedeemImmediately,
          }

          if (canRedeemImmediately) {
            aaveRedeemableBptBalance = bptBalance
          }
        }
      }

      const stakedBptBalance = gaugeTotalBalance + aaveRedeemableBptBalance
      const totalBptBalance = walletBptBalance + stakedBptBalance

      if (totalBptBalance <= 0n) continue

      const poolBalances = isBalV2SourcePool(entry.migration.old)
        ? readV2PoolTokensResult(data[entry.poolTokensIndex])
        : readV3TokenInfoResult(data[entry.poolTokensIndex])

      const rawTotalSupply = readBigintResult(data[entry.totalSupplyIndex])

      const actualSupply =
        entry.actualSupplyIndex !== undefined ? readBigintResult(data[entry.actualSupplyIndex]) : 0n

      let effectiveSupply = actualSupply > 0n ? actualSupply : rawTotalSupply

      // ComposableStable fallback if getActualSupply() was unavailable: totalSupply - vault BPT balance
      if (
        actualSupply === 0n &&
        isBalV2SourcePool(entry.migration.old) &&
        entry.migration.old.v2PoolKind === 'composableStable' &&
        entry.migration.old.bptIndex !== undefined &&
        poolBalances
      ) {
        const vaultBptBalance = poolBalances.balances[entry.migration.old.bptIndex] ?? 0n

        if (rawTotalSupply > vaultBptBalance) {
          effectiveSupply = rawTotalSupply - vaultBptBalance
        }
      }

      const estimatedUsdValue = estimatePositionUsdValue({
        migration: entry.migration,
        totalBptBalance,
        totalSupply: effectiveSupply,
        poolBalances,
        usdValueForTokenAddress,
      })

      positions.push({
        migration: entry.migration,
        walletBptBalance,
        stakedBptBalance,
        gaugeBalances,
        ...(aaveStake ? { aaveStake } : {}),
        totalBptBalance,
        estimatedUsdValue,
      })
    }

    return positions
  }, [data, entries, isEnabled, usdValueForTokenAddress])

  return {
    migratablePositions,
    hasMigratablePositions: migratablePositions.length > 0,
    isLoading: isEnabled ? isLoading : false,
    refetch,
  }
}

function readBigintResult(item: { status: string; result?: unknown } | undefined): bigint {
  if (item?.status !== 'success' || typeof item.result !== 'bigint') return 0n
  return item.result
}

function readBooleanResult(item: { status: string; result?: unknown } | undefined): boolean {
  return item?.status === 'success' && typeof item.result === 'boolean' ? item.result : false
}

function readCooldownTupleResult(
  item: { status: string; result?: unknown } | undefined
): [bigint, bigint] {
  if (item?.status !== 'success' || !Array.isArray(item.result)) return [0n, 0n]
  const rawTimestamp = item.result[0]
  const rawAmount = item.result[1]

  const timestamp =
    typeof rawTimestamp === 'bigint'
      ? rawTimestamp
      : typeof rawTimestamp === 'number'
        ? BigInt(rawTimestamp)
        : 0n

  const amount = typeof rawAmount === 'bigint' ? rawAmount : 0n
  return [timestamp, amount]
}

function readV3TokenInfoResult(
  item: { status: string; result?: unknown } | undefined
): NormalizedPoolBalances | undefined {
  if (item?.status !== 'success' || !Array.isArray(item.result)) return undefined
  const [tokens, , balancesRaw] = item.result

  if (!Array.isArray(tokens) || !Array.isArray(balancesRaw)) return undefined

  return {
    tokens: tokens as readonly Address[],
    balances: balancesRaw as readonly bigint[],
  }
}

function readV2PoolTokensResult(
  item: { status: string; result?: unknown } | undefined
): NormalizedPoolBalances | undefined {
  if (item?.status !== 'success' || !Array.isArray(item.result)) return undefined
  const [tokens, balances] = item.result

  if (!Array.isArray(tokens) || !Array.isArray(balances)) return undefined

  return {
    tokens: tokens as readonly Address[],
    balances: balances as readonly bigint[],
  }
}

function estimatePositionUsdValue({
  migration,
  totalBptBalance,
  totalSupply,
  poolBalances,
  usdValueForTokenAddress,
}: {
  migration: PoolMigration
  totalBptBalance: bigint
  totalSupply: bigint
  poolBalances: NormalizedPoolBalances | undefined
  usdValueForTokenAddress: ReturnType<typeof useTokens>['usdValueForTokenAddress']
}): number {
  if (!poolBalances || totalSupply <= 0n) return 0

  try {
    const gqlChain = getGqlChain(migration.old.chainId as SupportedChainId)
    const { tokens: onchainTokens, balances } = poolBalances
    let totalUsd = 0

    for (let i = 0; i < onchainTokens.length; i++) {
      const tokenAddress = onchainTokens[i]
      const poolBalance = balances[i]

      if (!tokenAddress || typeof poolBalance !== 'bigint' || poolBalance <= 0n) continue
      // Skip ComposableStable pool's own BPT token slot
      if (isSameAddress(tokenAddress, migration.old.id)) continue

      const tokenMeta = migration.old.tokens.find(token =>
        isSameAddress(token.address, tokenAddress)
      )

      const decimals = tokenMeta?.decimals ?? 18
      const proRataBalance = (totalBptBalance * poolBalance) / totalSupply

      if (proRataBalance <= 0n) continue

      const humanAmount = formatUnits(proRataBalance, decimals)
      const directUsd = parseUsdValue(usdValueForTokenAddress(tokenAddress, gqlChain, humanAmount))

      if (directUsd > 0) {
        totalUsd += directUsd
      } else if (tokenMeta?.underlyingToken?.address) {
        const underlyingUsd = parseUsdValue(
          usdValueForTokenAddress(tokenMeta.underlyingToken.address, gqlChain, humanAmount)
        )

        totalUsd += underlyingUsd
      }
    }

    return totalUsd
  } catch {
    // Valuation must never hide or drop a funded position
    return 0
  }
}

function parseUsdValue(value: string): number {
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0
}

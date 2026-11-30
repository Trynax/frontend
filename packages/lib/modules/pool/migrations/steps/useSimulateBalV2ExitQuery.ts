'use client'

import { HumanAmount } from '@frontier-fi/sdk'
import { HumanTokenAmountWithSymbol } from '@repo/lib/modules/tokens/token.types'
import { balancerV2VaultAbi } from '@repo/lib/modules/web3/contracts/abi/generated'
import { isSameAddress } from '@repo/lib/shared/utils/addresses'
import { onlyExplicitRefetch } from '@repo/lib/shared/utils/queries'
import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { Address, encodeAbiParameters, erc20Abi, formatUnits, Hex, zeroAddress } from 'viem'
import { usePublicClient } from 'wagmi'
import {
  BALANCER_V2_CONTRACTS,
  BALANCER_V2_EXIT_KIND,
  balancerV2PoolReadAbi,
  balancerV2QueriesAbi,
  isBalV2SupportedChain,
} from '../balv2.constants'
import { SourceBalV2PoolInfo } from '../getPoolMigrations'
import { applyBalV3ExitSlippage, BalV3OutputToken } from './useSimulateBalV3ExitQuery'

export type BalV2ExitMode =
  'recovery' | 'composableStableProportional' | 'standardProportional' | 'pausedBlocked'

export type UseSimulateBalV2ExitQueryParams = {
  oldPool: SourceBalV2PoolInfo | undefined
  exactBptAmountIn: bigint
  slippage: string | number
  enabled?: boolean
}

export type UseSimulateBalV2ExitQueryResult = {
  exitMode: BalV2ExitMode
  userData: Hex | undefined
  vaultAssets: Address[]
  vaultMinAmountsOut: bigint[]
  outputTokens: BalV3OutputToken[]
  rawAmountsOut: bigint[]
  minAmountsOut: bigint[]
  humanAmountsOut: HumanTokenAmountWithSymbol[]
  isLoading: boolean
  error: Error | null
  refetch: () => Promise<unknown>
}

export function resolveBalV2ExitMode(oldPool: SourceBalV2PoolInfo): BalV2ExitMode {
  if (oldPool.isInRecoveryMode) return 'recovery'
  if (oldPool.isPaused) return 'pausedBlocked'

  return oldPool.v2PoolKind === 'composableStable'
    ? 'composableStableProportional'
    : 'standardProportional'
}

export function buildBalV2ExitUserData(exitMode: BalV2ExitMode, exactBptAmountIn: bigint): Hex {
  const exitKind =
    exitMode === 'recovery'
      ? BALANCER_V2_EXIT_KIND.RECOVERY_MODE
      : exitMode === 'composableStableProportional'
        ? BALANCER_V2_EXIT_KIND.COMPOSABLE_STABLE_PROPORTIONAL
        : BALANCER_V2_EXIT_KIND.STANDARD_PROPORTIONAL

  return encodeAbiParameters(
    [{ type: 'uint256' }, { type: 'uint256' }],
    [exitKind, exactBptAmountIn]
  )
}

/**
 * Extracts non-BPT output token metadata aligned with the non-BPT entries in `vaultAssets`.
 */
export function getBalV2ExpectedOutputTokens(oldPool: SourceBalV2PoolInfo): BalV3OutputToken[] {
  const outputs: BalV3OutputToken[] = []

  for (const vaultAsset of oldPool.vaultAssets) {
    if (isSameAddress(vaultAsset, oldPool.id)) continue

    const tokenMeta = oldPool.tokens.find(token => isSameAddress(token.address, vaultAsset))

    outputs.push({
      address: vaultAsset,
      symbol: tokenMeta?.symbol ?? '',
      decimals: tokenMeta?.decimals ?? 18,
    })
  }

  return outputs
}

const ONE_E18 = 10n ** 18n

/**
 * Computes off-chain proportional recovery amounts matching Balancer V2's
 * `BasePoolMath.computeProportionalAmountsOut` (used by both `ComposableStablePool` and
 * `RecoveryMode` Weighted pools):
 * 1. `bptRatio = exactBptAmountIn.divDown(supply)` -> `(exactBptAmountIn * 1e18) / supply`
 * 2. `amountOut[i] = balance[i].mulDown(bptRatio)` -> `(balance[i] * bptRatio) / 1e18`
 * with `0n` at the pool BPT index (ComposableStable).
 */
export function computeBalV2RecoveryAmountsOut({
  vaultAssets,
  poolAddress,
  vaultBalances,
  supply,
  exactBptAmountIn,
}: {
  vaultAssets: readonly Address[]
  poolAddress: Address
  vaultBalances: readonly bigint[]
  supply: bigint
  exactBptAmountIn: bigint
}): bigint[] {
  if (supply <= 0n || exactBptAmountIn <= 0n) {
    return vaultAssets.map(() => 0n)
  }

  const bptRatio = (exactBptAmountIn * ONE_E18) / supply

  if (bptRatio <= 0n) {
    return vaultAssets.map(() => 0n)
  }

  return vaultAssets.map((asset, index) => {
    if (isSameAddress(asset, poolAddress)) return 0n
    const balance = vaultBalances[index] ?? 0n
    if (balance <= 0n) return 0n
    return (balance * bptRatio) / ONE_E18
  })
}

/**
 * Simulates a Balancer V2 proportional or recovery-mode exit:
 * - Unpaused pools: calls `BalancerQueries.queryExit` with `EXACT_BPT_IN_FOR_TOKENS_OUT` (1)
 *   or `EXACT_BPT_IN_FOR_ALL_TOKENS_OUT` (2, ComposableStable).
 * - Recovery-mode pools: computes pro-rata outputs directly from on-chain Vault balances and
 *   pool supply (`getActualSupply()` for ComposableStable, `totalSupply()` otherwise) because
 *   `BalancerQueries.queryExit` does not support V2 recovery exits.
 */
export function useSimulateBalV2ExitQuery({
  oldPool,
  exactBptAmountIn,
  slippage,
  enabled = true,
}: UseSimulateBalV2ExitQueryParams): UseSimulateBalV2ExitQueryResult {
  const supportedChainId =
    oldPool && isBalV2SupportedChain(oldPool.chainId) ? oldPool.chainId : undefined

  const publicClient = usePublicClient({ chainId: supportedChainId })

  const exitMode = useMemo<BalV2ExitMode>(
    () => (oldPool ? resolveBalV2ExitMode(oldPool) : 'standardProportional'),
    [oldPool]
  )

  const userData = useMemo<Hex | undefined>(() => {
    if (!oldPool || exitMode === 'pausedBlocked' || exactBptAmountIn <= 0n) return undefined
    return buildBalV2ExitUserData(exitMode, exactBptAmountIn)
  }, [oldPool, exitMode, exactBptAmountIn])

  const vaultAssets = useMemo<Address[]>(() => oldPool?.vaultAssets ?? [], [oldPool?.vaultAssets])

  const isQueryEnabled = Boolean(
    enabled &&
    oldPool &&
    supportedChainId &&
    publicClient &&
    exactBptAmountIn > 0n &&
    vaultAssets.length > 0
  )

  const query = useQuery<bigint[], Error>({
    queryKey: [
      'balv2-exit-simulation',
      oldPool?.chainId,
      oldPool?.id,
      oldPool?.poolId,
      exitMode,
      exactBptAmountIn.toString(),
    ],
    enabled: isQueryEnabled,
    gcTime: 0,
    ...onlyExplicitRefetch,
    queryFn: async () => {
      if (!oldPool || !supportedChainId) {
        throw new Error('Missing Balancer V2 source pool configuration')
      }

      if (!publicClient) {
        throw new Error(`Missing public client for Balancer V2 chain ${oldPool.chainId}`)
      }

      if (exitMode === 'pausedBlocked') {
        throw new Error(
          'This Balancer V2 pool is paused and not in recovery mode, so withdrawals are currently disabled.'
        )
      }

      const contracts = BALANCER_V2_CONTRACTS[supportedChainId]

      if (exitMode === 'recovery') {
        const multicallContracts: any[] = [
          {
            address: contracts.vault,
            abi: balancerV2VaultAbi,
            functionName: 'getPoolTokens',
            args: [oldPool.poolId],
          },
          {
            address: oldPool.id,
            abi: erc20Abi,
            functionName: 'totalSupply',
          },
        ]

        if (oldPool.v2PoolKind === 'composableStable') {
          multicallContracts.push({
            address: oldPool.id,
            abi: balancerV2PoolReadAbi,
            functionName: 'getActualSupply',
          })
        }

        const results = await publicClient.multicall({
          allowFailure: true,
          contracts: multicallContracts,
        })

        const poolTokensRes = results[0]

        if (
          poolTokensRes?.status !== 'success' ||
          !Array.isArray(poolTokensRes.result) ||
          !Array.isArray(poolTokensRes.result[1])
        ) {
          throw new Error('Unable to read Balancer V2 pool balances for recovery exit simulation')
        }

        const vaultBalances = poolTokensRes.result[1] as readonly bigint[]

        const rawTotalSupply =
          results[1]?.status === 'success' && typeof results[1].result === 'bigint'
            ? results[1].result
            : 0n

        const actualSupply =
          results[2]?.status === 'success' && typeof results[2].result === 'bigint'
            ? results[2].result
            : 0n

        let supply = actualSupply > 0n ? actualSupply : rawTotalSupply

        if (
          actualSupply === 0n &&
          oldPool.v2PoolKind === 'composableStable' &&
          oldPool.bptIndex !== undefined
        ) {
          const vaultBptBalance = vaultBalances[oldPool.bptIndex] ?? 0n

          if (rawTotalSupply > vaultBptBalance) {
            supply = rawTotalSupply - vaultBptBalance
          }
        }

        if (supply <= 0n) {
          throw new Error('Balancer V2 pool has zero total supply')
        }

        return computeBalV2RecoveryAmountsOut({
          vaultAssets: oldPool.vaultAssets,
          poolAddress: oldPool.id,
          vaultBalances,
          supply,
          exactBptAmountIn,
        })
      }

      if (!userData) {
        throw new Error('Missing Balancer V2 exit userData')
      }

      const { result } = await publicClient.simulateContract({
        address: contracts.balancerQueries,
        abi: balancerV2QueriesAbi,
        functionName: 'queryExit',
        args: [
          oldPool.poolId,
          zeroAddress,
          zeroAddress,
          {
            assets: oldPool.vaultAssets,
            minAmountsOut: oldPool.vaultAssets.map(() => 0n),
            userData,
            toInternalBalance: false,
          },
        ],
        account: zeroAddress,
      })

      const [, amountsOut] = result
      return [...amountsOut]
    },
  })

  const outputTokens = useMemo<BalV3OutputToken[]>(
    () => (oldPool ? getBalV2ExpectedOutputTokens(oldPool) : []),
    [oldPool]
  )

  const vaultRawAmountsOut = useMemo(() => query.data ?? [], [query.data])

  const vaultMinAmountsOut = useMemo<bigint[]>(() => {
    if (!oldPool || vaultRawAmountsOut.length !== vaultAssets.length) return []

    const rawWithSlippage = applyBalV3ExitSlippage(vaultRawAmountsOut, slippage)

    return vaultAssets.map((asset, index) =>
      isSameAddress(asset, oldPool.id) ? 0n : (rawWithSlippage[index] ?? 0n)
    )
  }, [oldPool, vaultAssets, vaultRawAmountsOut, slippage])

  const { rawAmountsOut, minAmountsOut } = useMemo(() => {
    if (!oldPool || vaultRawAmountsOut.length !== vaultAssets.length) {
      return { rawAmountsOut: [] as bigint[], minAmountsOut: [] as bigint[] }
    }

    const nonBptRaw: bigint[] = []
    const nonBptMin: bigint[] = []

    vaultAssets.forEach((asset, index) => {
      if (isSameAddress(asset, oldPool.id)) return
      nonBptRaw.push(vaultRawAmountsOut[index] ?? 0n)
      nonBptMin.push(vaultMinAmountsOut[index] ?? 0n)
    })

    return { rawAmountsOut: nonBptRaw, minAmountsOut: nonBptMin }
  }, [oldPool, vaultAssets, vaultRawAmountsOut, vaultMinAmountsOut])

  const humanAmountsOut = useMemo<HumanTokenAmountWithSymbol[]>(() => {
    if (rawAmountsOut.length === 0) return []

    return outputTokens.map((token, index) => {
      const amount = rawAmountsOut[index] ?? 0n
      return {
        tokenAddress: token.address,
        humanAmount: formatUnits(amount, token.decimals) as HumanAmount,
        symbol: token.symbol,
        decimals: token.decimals,
      }
    })
  }, [outputTokens, rawAmountsOut])

  return {
    exitMode,
    userData,
    vaultAssets,
    vaultMinAmountsOut,
    outputTokens,
    rawAmountsOut,
    minAmountsOut,
    humanAmountsOut,
    isLoading: isQueryEnabled ? query.isLoading : false,
    error: query.error ?? null,
    refetch: query.refetch,
  }
}

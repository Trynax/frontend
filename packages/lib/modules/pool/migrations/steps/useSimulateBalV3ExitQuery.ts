'use client'

import {
  compositeLiquidityRouterAbi_V3,
  HumanAmount,
  routerAbi_V3,
  Slippage,
  vaultAdminAbi_V3,
  vaultExtensionAbi_V3,
} from '@frontier-fi/sdk'
import { HumanTokenAmountWithSymbol } from '@repo/lib/modules/tokens/token.types'
import { isSameAddress } from '@repo/lib/shared/utils/addresses'
import { onlyExplicitRefetch } from '@repo/lib/shared/utils/queries'
import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { Address, formatUnits, zeroAddress } from 'viem'
import { usePublicClient } from 'wagmi'
import { BALANCER_V3_CONTRACTS, isBalV3SupportedChain } from '../balv3.constants'
import { BalV3MigrationToken, isBalV3RecoveryOnly, SourceBalV3PoolInfo } from '../getPoolMigrations'

export type BalV3ExitMode = 'recovery' | 'erc4626Unwrap' | 'proportional'

export type BalV3OutputToken = {
  address: Address
  symbol: string
  decimals: number
}

export type UseSimulateBalV3ExitQueryParams = {
  oldPool: SourceBalV3PoolInfo | undefined
  exactBptAmountIn: bigint
  slippage: string | number
  enabled?: boolean
}

export type UseSimulateBalV3ExitQueryResult = {
  exitMode: BalV3ExitMode
  targetRouter: Address | undefined
  unwrapWrapped: boolean[]
  outputTokens: BalV3OutputToken[]
  rawAmountsOut: bigint[]
  minAmountsOut: bigint[]
  humanAmountsOut: HumanTokenAmountWithSymbol[]
  isLoading: boolean
  error: Error | null
  refetch: () => Promise<unknown>
}

type SimulateExitData = {
  exitMode: BalV3ExitMode
  rawAmountsOut: bigint[]
  tokensOut?: Address[]
}

/**
 * Returns source pool tokens sorted by their Balancer V3 Vault registration index.
 */
export function getSortedBalV3Tokens(oldPool: SourceBalV3PoolInfo): BalV3MigrationToken[] {
  return [...oldPool.tokens].sort((a, b) => a.index - b.index)
}

/**
 * Builds the `unwrapWrapped` boolean array strictly from `Boolean(t.isErc4626 && t.unwrapOnExit)`
 * in Vault token registration order.
 */
export function getBalV3UnwrapWrapped(oldPool: SourceBalV3PoolInfo): boolean[] {
  return getSortedBalV3Tokens(oldPool).map(token => Boolean(token.isErc4626 && token.unwrapOnExit))
}

/**
 * Resolves the Balancer V3 exit mode for a source pool:
 * 1. `recovery` when `isPaused`, `isInRecoveryMode`, or `isVaultPaused` is true
 * 2. `erc4626Unwrap` when unpaused/non-recovery and any ERC-4626 token has `unwrapOnExit === true`
 * 3. `proportional` otherwise (including wrapper-matched ERC-4626 fast-path)
 */
export function resolveBalV3ExitMode(
  oldPool: SourceBalV3PoolInfo,
  isVaultPaused?: boolean
): BalV3ExitMode {
  if (isBalV3RecoveryOnly(oldPool, isVaultPaused)) return 'recovery'

  const unwrapWrapped = getBalV3UnwrapWrapped(oldPool)
  if (unwrapWrapped.some(Boolean)) return 'erc4626Unwrap'

  return 'proportional'
}

/**
 * Resolves the external Balancer V3 router address (`Router` or `CompositeLiquidityRouter`)
 * for the given chain and exit mode.
 */
export function getBalV3ExitTargetRouter(
  chainId: number,
  exitMode: BalV3ExitMode
): Address | undefined {
  if (!isBalV3SupportedChain(chainId)) return undefined

  return exitMode === 'erc4626Unwrap'
    ? BALANCER_V3_CONTRACTS[chainId].compositeLiquidityRouter
    : BALANCER_V3_CONTRACTS[chainId].router
}

/**
 * Derives expected output token metadata aligned with Vault token registration order.
 */
export function getBalV3ExpectedOutputTokens(
  oldPool: SourceBalV3PoolInfo,
  exitMode: BalV3ExitMode,
  simulatedTokensOut?: readonly Address[]
): BalV3OutputToken[] {
  const sortedTokens = getSortedBalV3Tokens(oldPool)

  return sortedTokens.map((token, index) => {
    const shouldUnwrap =
      exitMode === 'erc4626Unwrap' && Boolean(token.isErc4626 && token.unwrapOnExit)

    const simulatedAddress = simulatedTokensOut?.[index]

    if (shouldUnwrap && token.underlyingToken) {
      return {
        address: simulatedAddress ?? token.underlyingToken.address,
        symbol: token.underlyingToken.symbol,
        decimals: token.underlyingToken.decimals,
      }
    }

    if (simulatedAddress && !isSameAddress(simulatedAddress, token.address)) {
      if (token.underlyingToken && isSameAddress(simulatedAddress, token.underlyingToken.address)) {
        return {
          address: simulatedAddress,
          symbol: token.underlyingToken.symbol,
          decimals: token.underlyingToken.decimals,
        }
      }

      return {
        address: simulatedAddress,
        symbol: token.symbol,
        decimals: token.decimals,
      }
    }

    return {
      address: token.address,
      symbol: token.symbol,
      decimals: token.decimals,
    }
  })
}

/**
 * Applies downward slippage (`applyTo(amount, -1)`) to simulated raw output amounts using `@frontier-fi/sdk`'s `Slippage`.
 */
export function applyBalV3ExitSlippage(
  rawAmountsOut: readonly bigint[],
  slippage: string | number
): bigint[] {
  const parsedSlippage = Number(slippage)
  const safeSlippage = Number.isFinite(parsedSlippage) && parsedSlippage >= 0 ? parsedSlippage : 0.5
  const slippageHelper = Slippage.fromPercentage(`${safeSlippage}`)

  return rawAmountsOut.map(amount => slippageHelper.applyTo(amount, -1))
}

/**
 * Simulates a Balancer V3 proportional/recovery/ERC-4626 exit against the external Balancer V3
 * `Router` or `CompositeLiquidityRouter` and returns slippage-adjusted `minAmountsOut` and token metadata.
 */
export function useSimulateBalV3ExitQuery({
  oldPool,
  exactBptAmountIn,
  slippage,
  enabled = true,
}: UseSimulateBalV3ExitQueryParams): UseSimulateBalV3ExitQueryResult {
  const supportedChainId =
    oldPool && isBalV3SupportedChain(oldPool.chainId) ? oldPool.chainId : undefined

  const publicClient = usePublicClient({ chainId: supportedChainId })

  const staticExitMode = useMemo<BalV3ExitMode>(
    () => (oldPool ? resolveBalV3ExitMode(oldPool) : 'proportional'),
    [oldPool]
  )

  const staticUnwrapWrapped = useMemo(
    () => (oldPool ? getBalV3UnwrapWrapped(oldPool) : []),
    [oldPool]
  )

  const isQueryEnabled = Boolean(
    enabled &&
    oldPool &&
    publicClient &&
    supportedChainId &&
    exactBptAmountIn > 0n &&
    oldPool.tokens.length > 0
  )

  const query = useQuery<SimulateExitData, Error>({
    queryKey: [
      'balv3-exit-simulation',
      oldPool?.chainId,
      oldPool?.id,
      staticExitMode,
      exactBptAmountIn.toString(),
      staticUnwrapWrapped,
    ],
    enabled: isQueryEnabled,
    gcTime: 0,
    ...onlyExplicitRefetch,
    queryFn: async () => {
      if (!oldPool) {
        throw new Error('Missing Balancer V3 source pool configuration')
      }

      if (!publicClient) {
        throw new Error(`Missing public client for Balancer V3 chain ${oldPool.chainId}`)
      }

      if (!isBalV3SupportedChain(oldPool.chainId)) {
        throw new Error(`Unsupported Balancer V3 chainId: ${oldPool.chainId}`)
      }

      const vaultAddress = BALANCER_V3_CONTRACTS[oldPool.chainId].vault

      let liveIsVaultPaused = Boolean(oldPool.isVaultPaused)
      let liveIsPoolPaused = Boolean(oldPool.isPaused)
      let liveIsInRecoveryMode = Boolean(oldPool.isInRecoveryMode)

      if (!isBalV3RecoveryOnly(oldPool) && typeof publicClient.readContract === 'function') {
        const [vaultPausedRes, poolPausedRes, poolRecoveryRes] = await Promise.allSettled([
          publicClient.readContract({
            address: vaultAddress,
            abi: vaultAdminAbi_V3,
            functionName: 'isVaultPaused',
          }),
          publicClient.readContract({
            address: vaultAddress,
            abi: vaultExtensionAbi_V3,
            functionName: 'isPoolPaused',
            args: [oldPool.id],
          }),
          publicClient.readContract({
            address: vaultAddress,
            abi: vaultExtensionAbi_V3,
            functionName: 'isPoolInRecoveryMode',
            args: [oldPool.id],
          }),
        ])

        if (vaultPausedRes.status === 'fulfilled') {
          liveIsVaultPaused = Boolean(vaultPausedRes.value)
        }

        if (poolPausedRes.status === 'fulfilled') {
          liveIsPoolPaused = Boolean(poolPausedRes.value)
        }

        if (poolRecoveryRes.status === 'fulfilled') {
          liveIsInRecoveryMode = Boolean(poolRecoveryRes.value)
        }
      }

      const resolvedExitMode = resolveBalV3ExitMode(
        {
          ...oldPool,
          isPaused: liveIsPoolPaused,
          isInRecoveryMode: liveIsInRecoveryMode,
          isVaultPaused: liveIsVaultPaused,
        },
        liveIsVaultPaused
      )

      const resolvedTargetRouter = getBalV3ExitTargetRouter(oldPool.chainId, resolvedExitMode)

      if (!resolvedTargetRouter) {
        throw new Error(`Unsupported Balancer V3 chainId: ${oldPool.chainId}`)
      }

      if (resolvedExitMode === 'recovery') {
        const { result } = await publicClient.simulateContract({
          address: resolvedTargetRouter,
          abi: routerAbi_V3,
          functionName: 'queryRemoveLiquidityRecovery',
          args: [oldPool.id, exactBptAmountIn],
          account: zeroAddress,
        })

        return { exitMode: resolvedExitMode, rawAmountsOut: [...result] }
      }

      if (resolvedExitMode === 'erc4626Unwrap') {
        const { result } = await publicClient.simulateContract({
          address: resolvedTargetRouter,
          abi: compositeLiquidityRouterAbi_V3,
          functionName: 'queryRemoveLiquidityProportionalFromERC4626Pool',
          args: [oldPool.id, staticUnwrapWrapped, exactBptAmountIn, zeroAddress, '0x'],
          account: zeroAddress,
        })

        const [tokensOut, amountsOut] = result
        return {
          exitMode: resolvedExitMode,
          tokensOut: [...tokensOut],
          rawAmountsOut: [...amountsOut],
        }
      }

      const { result } = await publicClient.simulateContract({
        address: resolvedTargetRouter,
        abi: routerAbi_V3,
        functionName: 'queryRemoveLiquidityProportional',
        args: [oldPool.id, exactBptAmountIn, zeroAddress, '0x'],
        account: zeroAddress,
      })

      return { exitMode: resolvedExitMode, rawAmountsOut: [...result] }
    },
  })

  const exitMode = query.data?.exitMode ?? staticExitMode

  const unwrapWrapped = useMemo(
    () =>
      exitMode === 'erc4626Unwrap' ? staticUnwrapWrapped : staticUnwrapWrapped.map(() => false),
    [exitMode, staticUnwrapWrapped]
  )

  const targetRouter = useMemo(
    () => (oldPool ? getBalV3ExitTargetRouter(oldPool.chainId, exitMode) : undefined),
    [oldPool, exitMode]
  )

  const outputTokens = useMemo(
    () => (oldPool ? getBalV3ExpectedOutputTokens(oldPool, exitMode, query.data?.tokensOut) : []),
    [oldPool, exitMode, query.data?.tokensOut]
  )

  const rawAmountsOut = useMemo(() => query.data?.rawAmountsOut ?? [], [query.data?.rawAmountsOut])

  const minAmountsOut = useMemo(
    () => applyBalV3ExitSlippage(rawAmountsOut, slippage),
    [rawAmountsOut, slippage]
  )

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
    targetRouter,
    unwrapWrapped,
    outputTokens,
    rawAmountsOut,
    minAmountsOut,
    humanAmountsOut,
    isLoading: isQueryEnabled ? query.isLoading : false,
    error: query.error ?? null,
    refetch: query.refetch,
  }
}

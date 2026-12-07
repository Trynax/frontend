'use client'

import { Button } from '@chakra-ui/react'
import { SupportedChainId } from '@repo/lib/config/config.types'
import { ManagedSendTransactionButton } from '@repo/lib/modules/transactions/transaction-steps/TransactionButton'
import { DisabledTransactionButton } from '@repo/lib/modules/transactions/transaction-steps/TransactionStepButton'
import {
  ManagedResult,
  TransactionLabels,
  TransactionStep,
} from '@repo/lib/modules/transactions/transaction-steps/lib'
import { isTransactionSuccess } from '@repo/lib/modules/transactions/transaction-steps/transaction.helper'
import { useUserAccount } from '@repo/lib/modules/web3/UserAccountProvider'
import { TransactionConfig } from '@repo/lib/modules/web3/contracts/contract.types'
import { createElement, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Address, encodeFunctionData } from 'viem'
import { aaveStakeTokenAbi, isBalV2SupportedChain } from '../balv2.constants'
import { SourceBalV2PoolInfo } from '../getPoolMigrations'
import { AaveStakePosition, isAaveCooldownWindowActive } from '../useBalV3MigratablePositions'

export const COOLDOWN_AAVE_STAKE_STEP_ID = 'cooldown-aave-stake'
export const REDEEM_AAVE_STAKE_STEP_ID = 'redeem-aave-stake'

const MAX_SET_TIMEOUT_MS = 2_147_483_647

export type UseUnstakeAaveStakeTokenStepsParams = {
  oldPool: SourceBalV2PoolInfo | undefined
  aaveStake: AaveStakePosition | undefined
  refetchBalances: () => Promise<unknown> | void
  enabled?: boolean
}

export type UseUnstakeAaveStakeTokenStepsResult = {
  steps: TransactionStep[]
  hadAaveStake: boolean
  isComplete: boolean
}

type LatchedAaveStakeState = {
  scopeKey: string
  hadAaveStake: boolean
  neededCooldown: boolean
  stakeTokenAddress: Address | undefined
  sharesBalance: bigint
}

type CooldownConfirmation = {
  scopeKey: string
  txKey: string
  confirmedAtSeconds: bigint
  prevCooldownTimestamp: bigint
}

function getCurrentUnixSeconds(): bigint {
  return BigInt(Math.floor(Date.now() / 1000))
}

function getOnChainWindowEndSeconds(stake: AaveStakePosition): bigint | undefined {
  if (
    stake.sharesBalance <= 0n ||
    stake.inPostSlashingPeriod ||
    stake.cooldownTimestamp <= 0n ||
    stake.cooldownAmount < stake.sharesBalance
  ) {
    return undefined
  }

  return stake.cooldownTimestamp + stake.cooldownSeconds + stake.unstakeWindow
}

function buildInitialLatchedState(
  scopeKey: string,
  aaveStake: AaveStakePosition | undefined,
  nowSeconds: bigint
): LatchedAaveStakeState {
  const hasInstantStake = Boolean(
    aaveStake && aaveStake.sharesBalance > 0n && aaveStake.canRedeemImmediately
  )

  return {
    scopeKey,
    hadAaveStake: hasInstantStake,
    neededCooldown:
      hasInstantStake && Boolean(aaveStake && !isAaveCooldownWindowActive(aaveStake, nowSeconds)),
    stakeTokenAddress: hasInstantStake ? aaveStake?.stakeTokenAddress : undefined,
    sharesBalance: hasInstantStake ? (aaveStake?.sharesBalance ?? 0n) : 0n,
  }
}

/**
 * Conditional unstake steps for Aave Safety Module StakeToken wrappers (e.g. `stkABPTv2`).
 * When `getCooldownSeconds() === 0`, unstaking takes at most 2 immediate back-to-back transactions:
 * 1. `cooldown()` (skipped if the wallet already has an active unstake window for its balance, and
 *    automatically restored if an active window expires before redemption)
 * 2. `redeem(userAddress, sharesBalance)` (passes exact share balance because StakeToken casts to uint104)
 *
 * Latches initial state so step indices stay stable after `cooldown()` and `redeem()` confirm.
 */
export function useUnstakeAaveStakeTokenSteps({
  oldPool,
  aaveStake,
  refetchBalances,
  enabled = true,
}: UseUnstakeAaveStakeTokenStepsParams): UseUnstakeAaveStakeTokenStepsResult {
  const { userAddress } = useUserAccount()

  const scopeKey = `${oldPool?.chainId ?? 0}:${oldPool?.id ?? ''}:${oldPool?.aaveStakeToken ?? ''}:${userAddress ?? ''}`

  const [scopedCooldownTx, setScopedCooldownTx] = useState<{
    scopeKey: string
    tx: ManagedResult | undefined
  }>({ scopeKey, tx: undefined })

  const [cooldownConfirmation, setCooldownConfirmation] = useState<
    CooldownConfirmation | undefined
  >()

  const [scopedRedeemTx, setScopedRedeemTx] = useState<{
    scopeKey: string
    tx: ManagedResult | undefined
  }>({ scopeKey, tx: undefined })

  const [cooldownResetCount, setCooldownResetCount] = useState(0)
  const [isCooldownActivated, setIsCooldownActivated] = useState(false)
  const [isRedeemActivated, setIsRedeemActivated] = useState(false)
  const [nowSeconds, setNowSeconds] = useState<bigint>(() => getCurrentUnixSeconds())

  const [latched, setLatched] = useState<LatchedAaveStakeState>(() =>
    buildInitialLatchedState(scopeKey, aaveStake, nowSeconds)
  )

  const handledCooldownTxRef = useRef<string | undefined>(undefined)
  const handledRedeemTxRef = useRef<string | undefined>(undefined)

  const cooldownTx = scopedCooldownTx.scopeKey === scopeKey ? scopedCooldownTx.tx : undefined
  const redeemTx = scopedRedeemTx.scopeKey === scopeKey ? scopedRedeemTx.tx : undefined
  const isCooldownTxSuccess = isTransactionSuccess(cooldownTx)
  const isRedeemTxSuccess = isTransactionSuccess(redeemTx)
  const cooldownTxHash = cooldownTx?.result.data?.transactionHash ?? cooldownTx?.execution.data
  const redeemTxHash = redeemTx?.result.data?.transactionHash ?? redeemTx?.execution.data

  const triggerCooldownRefetchOnce = useCallback(
    (keySuffix?: string) => {
      const txKey = `${scopeKey}:${keySuffix ?? 'confirmed'}`
      if (handledCooldownTxRef.current === txKey) return

      handledCooldownTxRef.current = txKey
      return refetchBalances()
    },
    [scopeKey, refetchBalances]
  )

  const triggerRedeemRefetchOnce = useCallback(
    (keySuffix?: string) => {
      const txKey = `${scopeKey}:${keySuffix ?? 'confirmed'}`
      if (handledRedeemTxRef.current === txKey) return

      handledRedeemTxRef.current = txKey
      return refetchBalances()
    },
    [scopeKey, refetchBalances]
  )

  // Refresh clock whenever fresh on-chain stake state arrives
  useEffect(() => {
    setNowSeconds(getCurrentUnixSeconds())
  }, [
    scopeKey,
    aaveStake?.sharesBalance,
    aaveStake?.cooldownTimestamp,
    aaveStake?.cooldownAmount,
    aaveStake?.cooldownSeconds,
    aaveStake?.unstakeWindow,
    aaveStake?.inPostSlashingPeriod,
  ])

  useEffect(() => {
    handledCooldownTxRef.current = undefined
    handledRedeemTxRef.current = undefined
    setScopedCooldownTx(prev => (prev.scopeKey === scopeKey ? prev : { scopeKey, tx: undefined }))
    setScopedRedeemTx(prev => (prev.scopeKey === scopeKey ? prev : { scopeKey, tx: undefined }))
    setCooldownConfirmation(prev => (prev?.scopeKey === scopeKey ? prev : undefined))
    setCooldownResetCount(0)
  }, [scopeKey])

  useEffect(() => {
    setLatched(prev => {
      if (prev.scopeKey !== scopeKey) {
        return buildInitialLatchedState(scopeKey, aaveStake, getCurrentUnixSeconds())
      }

      if (
        !prev.hadAaveStake &&
        aaveStake &&
        aaveStake.sharesBalance > 0n &&
        aaveStake.canRedeemImmediately
      ) {
        return buildInitialLatchedState(scopeKey, aaveStake, getCurrentUnixSeconds())
      }

      if (
        prev.hadAaveStake &&
        !isRedeemTxSuccess &&
        aaveStake &&
        aaveStake.sharesBalance > 0n &&
        aaveStake.canRedeemImmediately &&
        aaveStake.sharesBalance !== prev.sharesBalance
      ) {
        return {
          ...prev,
          sharesBalance: aaveStake.sharesBalance,
        }
      }

      return prev
    })
  }, [scopeKey, aaveStake, isRedeemTxSuccess])

  useEffect(() => {
    if (latched.scopeKey !== scopeKey || !isCooldownTxSuccess) return
    void triggerCooldownRefetchOnce(cooldownTxHash)
  }, [latched.scopeKey, scopeKey, isCooldownTxSuccess, cooldownTxHash, triggerCooldownRefetchOnce])

  useEffect(() => {
    if (latched.scopeKey !== scopeKey || !isRedeemTxSuccess) return
    void triggerRedeemRefetchOnce(redeemTxHash)
  }, [latched.scopeKey, scopeKey, isRedeemTxSuccess, redeemTxHash, triggerRedeemRefetchOnce])

  const effectiveLatched =
    latched.scopeKey === scopeKey
      ? latched
      : buildInitialLatchedState(scopeKey, aaveStake, nowSeconds)

  const currentSharesBalance = aaveStake?.sharesBalance ?? 0n

  const isRedeemComplete =
    !effectiveLatched.hadAaveStake || isRedeemTxSuccess || currentSharesBalance === 0n

  const isCurrentlyInCooldownWindow = Boolean(
    aaveStake && isAaveCooldownWindowActive(aaveStake, nowSeconds)
  )

  const activeCooldownConfirmation =
    cooldownConfirmation?.scopeKey === scopeKey ? cooldownConfirmation : undefined

  const hasRefreshedAfterCooldown = Boolean(
    activeCooldownConfirmation &&
    aaveStake &&
    aaveStake.cooldownTimestamp !== activeCooldownConfirmation.prevCooldownTimestamp
  )

  const inSessionWindowEndSeconds =
    activeCooldownConfirmation && aaveStake
      ? activeCooldownConfirmation.confirmedAtSeconds +
        aaveStake.cooldownSeconds +
        aaveStake.unstakeWindow
      : undefined

  const isInSessionCooldownValid = Boolean(
    isCooldownTxSuccess &&
    activeCooldownConfirmation &&
    (hasRefreshedAfterCooldown
      ? isCurrentlyInCooldownWindow
      : inSessionWindowEndSeconds !== undefined
        ? nowSeconds <= inSessionWindowEndSeconds
        : true)
  )

  const hasUsableWindowForRedeem = isCurrentlyInCooldownWindow || isInSessionCooldownValid

  // Schedule a single wakeup right after the active unstake window ends so expiry is caught before redeem()
  const activeWindowEndSeconds = useMemo<bigint | undefined>(() => {
    if (isRedeemComplete || currentSharesBalance <= 0n || !aaveStake) return undefined
    if (aaveStake.inPostSlashingPeriod) return undefined

    if (activeCooldownConfirmation && !hasRefreshedAfterCooldown) {
      return inSessionWindowEndSeconds
    }

    return getOnChainWindowEndSeconds(aaveStake)
  }, [
    isRedeemComplete,
    currentSharesBalance,
    aaveStake,
    activeCooldownConfirmation,
    hasRefreshedAfterCooldown,
    inSessionWindowEndSeconds,
  ])

  useEffect(() => {
    if (activeWindowEndSeconds === undefined) return

    const currentNow = getCurrentUnixSeconds()

    if (currentNow > activeWindowEndSeconds) {
      if (nowSeconds <= activeWindowEndSeconds) {
        setNowSeconds(currentNow)
      }

      return
    }

    const secondsRemaining = activeWindowEndSeconds + 1n - currentNow

    const delayMs = Number(
      secondsRemaining > BigInt(Math.floor(MAX_SET_TIMEOUT_MS / 1000))
        ? BigInt(MAX_SET_TIMEOUT_MS)
        : secondsRemaining * 1000n
    )

    const timer = setTimeout(
      () => {
        setNowSeconds(getCurrentUnixSeconds())
      },
      Math.max(0, delayMs)
    )

    return () => clearTimeout(timer)
  }, [activeWindowEndSeconds, nowSeconds])

  const canReactivateImmediately = Boolean(aaveStake && aaveStake.cooldownSeconds === 0n)

  const needsCooldownReactivation = Boolean(
    effectiveLatched.hadAaveStake &&
    !isRedeemComplete &&
    currentSharesBalance > 0n &&
    !hasUsableWindowForRedeem &&
    canReactivateImmediately
  )

  const isExpiredInSessionCooldown = Boolean(
    !isRedeemComplete &&
    currentSharesBalance > 0n &&
    isCooldownTxSuccess &&
    !isInSessionCooldownValid
  )

  // If the unstake window expires before redemption, restore cooldown() when cooldownSeconds === 0
  useEffect(() => {
    if (latched.scopeKey !== scopeKey) return

    if (needsCooldownReactivation && !latched.neededCooldown) {
      setLatched(prev => (prev.scopeKey === scopeKey ? { ...prev, neededCooldown: true } : prev))
    }

    if (isExpiredInSessionCooldown) {
      handledCooldownTxRef.current = undefined
      setScopedCooldownTx({ scopeKey, tx: undefined })
      setCooldownConfirmation(undefined)
      setCooldownResetCount(count => count + 1)
    }
  }, [
    latched.scopeKey,
    latched.neededCooldown,
    scopeKey,
    needsCooldownReactivation,
    isExpiredInSessionCooldown,
  ])

  const shouldIncludeCooldownStep = effectiveLatched.neededCooldown || needsCooldownReactivation

  const isCooldownComplete =
    !effectiveLatched.hadAaveStake ||
    isRedeemComplete ||
    currentSharesBalance === 0n ||
    hasUsableWindowForRedeem

  const isSupportedChain = Boolean(oldPool && isBalV2SupportedChain(oldPool.chainId))

  const cooldownTxConfig = useMemo<TransactionConfig | undefined>(() => {
    if (
      !oldPool ||
      !isSupportedChain ||
      !userAddress ||
      !effectiveLatched.stakeTokenAddress ||
      !shouldIncludeCooldownStep
    ) {
      return undefined
    }

    return {
      account: userAddress,
      chainId: oldPool.chainId as SupportedChainId,
      to: effectiveLatched.stakeTokenAddress,
      data: encodeFunctionData({
        abi: aaveStakeTokenAbi,
        functionName: 'cooldown',
      }),
    }
  }, [
    oldPool,
    isSupportedChain,
    userAddress,
    effectiveLatched.stakeTokenAddress,
    shouldIncludeCooldownStep,
  ])

  const redeemTxConfig = useMemo<TransactionConfig | undefined>(() => {
    if (
      !oldPool ||
      !isSupportedChain ||
      !userAddress ||
      !effectiveLatched.stakeTokenAddress ||
      effectiveLatched.sharesBalance <= 0n
    ) {
      return undefined
    }

    return {
      account: userAddress,
      chainId: oldPool.chainId as SupportedChainId,
      to: effectiveLatched.stakeTokenAddress,
      data: encodeFunctionData({
        abi: aaveStakeTokenAbi,
        functionName: 'redeem',
        args: [userAddress, effectiveLatched.sharesBalance],
      }),
    }
  }, [
    oldPool,
    isSupportedChain,
    userAddress,
    effectiveLatched.stakeTokenAddress,
    effectiveLatched.sharesBalance,
  ])

  const cooldownLabels = useMemo<TransactionLabels>(
    () => ({
      init: 'Activate Aave unstake',
      title: 'Activate Aave unstake',
      description: `Start the 0-second Aave Safety Module cooldown for ${oldPool?.symbol ?? 'BPT'}.`,
      confirming: 'Activating unstake...',
      confirmed: 'Unstake activated!',
      tooltip: `Activates the Aave Safety Module unstake window for ${oldPool?.symbol ?? 'BPT'} (0-second cooldown).`,
      poolId: oldPool?.id,
    }),
    [oldPool?.id, oldPool?.symbol]
  )

  const redeemLabels = useMemo<TransactionLabels>(
    () => ({
      init: `Unstake ${oldPool?.symbol ?? 'BPT'} from Aave`,
      title: `Unstake ${oldPool?.symbol ?? 'BPT'} from Aave`,
      description: `Redeem ${oldPool?.symbol ?? 'BPT'} from the Aave Safety Module.`,
      confirming: 'Confirming Aave unstake...',
      confirmed: 'Unstaked from Aave!',
      tooltip: `Redeem ${oldPool?.symbol ?? 'BPT'} LP tokens from the Aave Safety Module before migrating.`,
      poolId: oldPool?.id,
    }),
    [oldPool?.id, oldPool?.symbol]
  )

  const handleCooldownTxChange = useCallback(
    (tx: ManagedResult) => {
      setScopedCooldownTx({ scopeKey, tx })

      if (isTransactionSuccess(tx)) {
        const txKey = tx.result.data?.transactionHash ?? tx.execution.data ?? 'confirmed'
        const confirmedNow = getCurrentUnixSeconds()

        setNowSeconds(confirmedNow)

        setCooldownConfirmation(prev =>
          prev?.scopeKey === scopeKey && prev.txKey === txKey
            ? prev
            : {
                scopeKey,
                txKey,
                confirmedAtSeconds: confirmedNow,
                prevCooldownTimestamp: aaveStake?.cooldownTimestamp ?? 0n,
              }
        )
      }
    },
    [scopeKey, aaveStake?.cooldownTimestamp]
  )

  const handleRedeemTxChange = useCallback(
    (tx: ManagedResult) => {
      setScopedRedeemTx({ scopeKey, tx })
    },
    [scopeKey]
  )

  const effectiveCooldownTx = isExpiredInSessionCooldown ? undefined : cooldownTx

  const effectiveCooldownTxHash =
    effectiveCooldownTx?.result.data?.transactionHash ?? effectiveCooldownTx?.execution.data

  const handleCooldownSuccess = useCallback(
    () => triggerCooldownRefetchOnce(effectiveCooldownTxHash),
    [triggerCooldownRefetchOnce, effectiveCooldownTxHash]
  )

  const handleRedeemSuccess = useCallback(
    () => triggerRedeemRefetchOnce(redeemTxHash),
    [triggerRedeemRefetchOnce, redeemTxHash]
  )

  const isCooldownSendEnabled = Boolean(
    enabled && isCooldownActivated && !isCooldownComplete && cooldownTxConfig
  )

  // Only enable gas estimation and sending for redeem() while an active unstake window exists
  const isRedeemSendEnabled = Boolean(
    enabled &&
    isRedeemActivated &&
    isCooldownComplete &&
    hasUsableWindowForRedeem &&
    !isRedeemComplete &&
    redeemTxConfig
  )

  const cooldownStep = useMemo<TransactionStep>(
    () => ({
      id: COOLDOWN_AAVE_STAKE_STEP_ID,
      stepType: 'unstake',
      labels: cooldownLabels,
      details: {
        gasless: false,
        type: 'Gas transaction',
      },
      transaction: effectiveCooldownTx,
      isComplete: () => isCooldownComplete,
      onActivated: () => setIsCooldownActivated(true),
      onDeactivated: () => setIsCooldownActivated(false),
      onSuccess: handleCooldownSuccess,
      renderAction: () => {
        if (!enabled && !isCooldownComplete) {
          return createElement(
            Button,
            {
              isDisabled: true,
              size: 'lg',
              variant: 'primary',
              w: 'full',
              width: 'full',
            },
            cooldownLabels.init
          )
        }

        if (!cooldownTxConfig) {
          return createElement(DisabledTransactionButton)
        }

        return createElement(ManagedSendTransactionButton, {
          key: `${COOLDOWN_AAVE_STAKE_STEP_ID}:${scopeKey}:${cooldownResetCount}`,
          id: COOLDOWN_AAVE_STAKE_STEP_ID,
          labels: cooldownLabels,
          txConfig: cooldownTxConfig,
          enabled: isCooldownSendEnabled,
          onTransactionChange: handleCooldownTxChange,
        })
      },
    }),
    [
      cooldownLabels,
      effectiveCooldownTx,
      isCooldownComplete,
      handleCooldownSuccess,
      enabled,
      cooldownTxConfig,
      isCooldownSendEnabled,
      handleCooldownTxChange,
      scopeKey,
      cooldownResetCount,
    ]
  )

  const redeemStep = useMemo<TransactionStep>(
    () => ({
      id: REDEEM_AAVE_STAKE_STEP_ID,
      stepType: 'unstake',
      labels: redeemLabels,
      details: {
        gasless: false,
        type: 'Gas transaction',
      },
      transaction: redeemTx,
      isComplete: () => isRedeemComplete,
      onActivated: () => setIsRedeemActivated(true),
      onDeactivated: () => setIsRedeemActivated(false),
      onSuccess: handleRedeemSuccess,
      renderAction: () => {
        if (
          (!enabled || (!hasUsableWindowForRedeem && !canReactivateImmediately)) &&
          !isRedeemComplete
        ) {
          return createElement(
            Button,
            {
              isDisabled: true,
              size: 'lg',
              variant: 'primary',
              w: 'full',
              width: 'full',
            },
            redeemLabels.init
          )
        }

        if (!redeemTxConfig) {
          return createElement(DisabledTransactionButton)
        }

        return createElement(ManagedSendTransactionButton, {
          key: `${REDEEM_AAVE_STAKE_STEP_ID}:${scopeKey}`,
          id: REDEEM_AAVE_STAKE_STEP_ID,
          labels: redeemLabels,
          txConfig: redeemTxConfig,
          enabled: isRedeemSendEnabled,
          onTransactionChange: handleRedeemTxChange,
        })
      },
    }),
    [
      redeemLabels,
      redeemTx,
      isRedeemComplete,
      hasUsableWindowForRedeem,
      canReactivateImmediately,
      handleRedeemSuccess,
      enabled,
      redeemTxConfig,
      isRedeemSendEnabled,
      scopeKey,
      handleRedeemTxChange,
    ]
  )

  const steps = useMemo<TransactionStep[]>(() => {
    if (!effectiveLatched.hadAaveStake) return []
    return shouldIncludeCooldownStep ? [cooldownStep, redeemStep] : [redeemStep]
  }, [effectiveLatched.hadAaveStake, shouldIncludeCooldownStep, cooldownStep, redeemStep])

  return {
    steps,
    hadAaveStake: effectiveLatched.hadAaveStake,
    isComplete: !effectiveLatched.hadAaveStake || (isCooldownComplete && isRedeemComplete),
  }
}

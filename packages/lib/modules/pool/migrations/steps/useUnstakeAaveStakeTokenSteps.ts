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
  neededCooldownInitially: boolean
  stakeTokenAddress: Address | undefined
  sharesBalance: bigint
}

function buildInitialLatchedState(
  scopeKey: string,
  aaveStake: AaveStakePosition | undefined
): LatchedAaveStakeState {
  const hasInstantStake = Boolean(
    aaveStake && aaveStake.sharesBalance > 0n && aaveStake.canRedeemImmediately
  )

  return {
    scopeKey,
    hadAaveStake: hasInstantStake,
    neededCooldownInitially:
      hasInstantStake && Boolean(aaveStake && !isAaveCooldownWindowActive(aaveStake)),
    stakeTokenAddress: hasInstantStake ? aaveStake?.stakeTokenAddress : undefined,
    sharesBalance: hasInstantStake ? (aaveStake?.sharesBalance ?? 0n) : 0n,
  }
}

/**
 * Conditional unstake steps for Aave Safety Module StakeToken wrappers (e.g. `stkABPTv2`).
 * When `getCooldownSeconds() === 0`, unstaking takes at most 2 immediate back-to-back transactions:
 * 1. `cooldown()` (skipped if the wallet already has an active unstake window for its balance)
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
  const [cooldownTx, setCooldownTx] = useState<ManagedResult | undefined>()
  const [redeemTx, setRedeemTx] = useState<ManagedResult | undefined>()
  const [isCooldownActivated, setIsCooldownActivated] = useState(false)
  const [isRedeemActivated, setIsRedeemActivated] = useState(false)

  const scopeKey = `${oldPool?.chainId ?? 0}:${oldPool?.id ?? ''}:${oldPool?.aaveStakeToken ?? ''}:${userAddress ?? ''}`

  const [latched, setLatched] = useState<LatchedAaveStakeState>(() =>
    buildInitialLatchedState(scopeKey, aaveStake)
  )

  const handledCooldownTxRef = useRef<string | undefined>(undefined)
  const handledRedeemTxRef = useRef<string | undefined>(undefined)

  const isCooldownTxSuccess = isTransactionSuccess(cooldownTx)
  const isRedeemTxSuccess = isTransactionSuccess(redeemTx)

  useEffect(() => {
    setLatched(prev => {
      if (prev.scopeKey !== scopeKey) {
        handledCooldownTxRef.current = undefined
        handledRedeemTxRef.current = undefined
        return buildInitialLatchedState(scopeKey, aaveStake)
      }

      if (
        !prev.hadAaveStake &&
        aaveStake &&
        aaveStake.sharesBalance > 0n &&
        aaveStake.canRedeemImmediately
      ) {
        return buildInitialLatchedState(scopeKey, aaveStake)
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

    const txKey =
      cooldownTx?.result.data?.transactionHash ?? cooldownTx?.execution.data ?? 'confirmed'

    if (handledCooldownTxRef.current === txKey) return

    handledCooldownTxRef.current = txKey
    void refetchBalances()
  }, [
    latched.scopeKey,
    scopeKey,
    isCooldownTxSuccess,
    cooldownTx?.result.data?.transactionHash,
    cooldownTx?.execution.data,
    refetchBalances,
  ])

  useEffect(() => {
    if (latched.scopeKey !== scopeKey || !isRedeemTxSuccess) return

    const txKey = redeemTx?.result.data?.transactionHash ?? redeemTx?.execution.data ?? 'confirmed'
    if (handledRedeemTxRef.current === txKey) return

    handledRedeemTxRef.current = txKey
    void refetchBalances()
  }, [
    latched.scopeKey,
    scopeKey,
    isRedeemTxSuccess,
    redeemTx?.result.data?.transactionHash,
    redeemTx?.execution.data,
    refetchBalances,
  ])

  const effectiveLatched =
    latched.scopeKey === scopeKey ? latched : buildInitialLatchedState(scopeKey, aaveStake)

  const currentSharesBalance = aaveStake?.sharesBalance ?? 0n
  const isCurrentlyInCooldownWindow = Boolean(aaveStake && isAaveCooldownWindowActive(aaveStake))

  const isCooldownComplete =
    !effectiveLatched.neededCooldownInitially ||
    isCooldownTxSuccess ||
    isCurrentlyInCooldownWindow ||
    currentSharesBalance === 0n

  const isRedeemComplete =
    !effectiveLatched.hadAaveStake || isRedeemTxSuccess || currentSharesBalance === 0n

  const isSupportedChain = Boolean(oldPool && isBalV2SupportedChain(oldPool.chainId))

  const cooldownTxConfig = useMemo<TransactionConfig | undefined>(() => {
    if (
      !oldPool ||
      !isSupportedChain ||
      !userAddress ||
      !effectiveLatched.stakeTokenAddress ||
      !effectiveLatched.neededCooldownInitially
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
    effectiveLatched.neededCooldownInitially,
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

  const handleSuccess = useCallback(() => refetchBalances(), [refetchBalances])

  const isCooldownSendEnabled = Boolean(
    enabled && isCooldownActivated && !isCooldownComplete && cooldownTxConfig
  )

  // Only enable gas estimation for redeem() after cooldown() is active on-chain
  const isRedeemSendEnabled = Boolean(
    enabled && isRedeemActivated && isCooldownComplete && !isRedeemComplete && redeemTxConfig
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
      transaction: cooldownTx,
      isComplete: () => isCooldownComplete,
      onActivated: () => setIsCooldownActivated(true),
      onDeactivated: () => setIsCooldownActivated(false),
      onSuccess: handleSuccess,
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
          id: COOLDOWN_AAVE_STAKE_STEP_ID,
          labels: cooldownLabels,
          txConfig: cooldownTxConfig,
          enabled: isCooldownSendEnabled,
          onTransactionChange: setCooldownTx,
        })
      },
    }),
    [
      cooldownLabels,
      cooldownTx,
      isCooldownComplete,
      handleSuccess,
      enabled,
      cooldownTxConfig,
      isCooldownSendEnabled,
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
      onSuccess: handleSuccess,
      renderAction: () => {
        if (!enabled && !isRedeemComplete) {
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
          id: REDEEM_AAVE_STAKE_STEP_ID,
          labels: redeemLabels,
          txConfig: redeemTxConfig,
          enabled: isRedeemSendEnabled,
          onTransactionChange: setRedeemTx,
        })
      },
    }),
    [
      redeemLabels,
      redeemTx,
      isRedeemComplete,
      handleSuccess,
      enabled,
      redeemTxConfig,
      isRedeemSendEnabled,
    ]
  )

  const steps = useMemo<TransactionStep[]>(() => {
    if (!effectiveLatched.hadAaveStake) return []
    return effectiveLatched.neededCooldownInitially ? [cooldownStep, redeemStep] : [redeemStep]
  }, [
    effectiveLatched.hadAaveStake,
    effectiveLatched.neededCooldownInitially,
    cooldownStep,
    redeemStep,
  ])

  return {
    steps,
    hadAaveStake: effectiveLatched.hadAaveStake,
    isComplete: !effectiveLatched.hadAaveStake || (isCooldownComplete && isRedeemComplete),
  }
}

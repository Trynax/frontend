'use client'

import { useUserSettings } from '@repo/lib/modules/user/settings/UserSettingsProvider'
import { useIsSafeApp } from '@repo/lib/modules/web3/safe.hooks'
import { useEip5792AtomicCapability } from '@repo/lib/modules/web3/useEip5792Capabilities'
import { useUserAccount } from '@repo/lib/modules/web3/UserAccountProvider'

/**
 * Resolves whether the connected wallet can execute an atomic EIP-5792 / Safe Zap.
 * Non-batching EOAs are strictly blocked from execution (teaser-only preview).
 */
export function useZapWalletCapability() {
  const { isConnected } = useUserAccount()
  const isSafeApp = useIsSafeApp()
  const { atomicStatus, isLoading: isLoadingCapabilities } = useEip5792AtomicCapability()
  const { shouldUseTxBundling, setEnableTxBundling } = useUserSettings()

  const isEip5792Capable = atomicStatus === 'supported' || atomicStatus === 'ready'
  const walletSupportsAtomicBatching = isSafeApp || isEip5792Capable

  const canExecuteAtomicZap = isConnected && walletSupportsAtomicBatching && shouldUseTxBundling

  const isBundlingDisabledByUser =
    isConnected && walletSupportsAtomicBatching && !shouldUseTxBundling

  const isUnsupportedWallet = isConnected && !isLoadingCapabilities && !walletSupportsAtomicBatching

  return {
    isConnected,
    isSafeApp,
    isEip5792Capable,
    isLoadingCapabilities,
    walletSupportsAtomicBatching,
    shouldUseTxBundling,
    canExecuteAtomicZap,
    isBundlingDisabledByUser,
    isUnsupportedWallet,
    enableTxBundling: () => setEnableTxBundling('yes'),
  }
}

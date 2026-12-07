import { renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AtomicCapabilityStatus } from '@repo/lib/modules/web3/useEip5792Capabilities'
import { useZapWalletCapability } from './useZapWalletCapability'

const mockState = {
  isConnected: false,
  isSafeApp: false,
  atomicStatus: undefined as AtomicCapabilityStatus,
  isLoadingCapabilities: false,
  shouldUseTxBundling: true,
  setEnableTxBundling: vi.fn(),
}

vi.mock('@repo/lib/modules/web3/UserAccountProvider', () => ({
  useUserAccount: () => ({ isConnected: mockState.isConnected }),
}))

vi.mock('@repo/lib/modules/web3/safe.hooks', () => ({
  useIsSafeApp: () => mockState.isSafeApp,
}))

vi.mock('@repo/lib/modules/web3/useEip5792Capabilities', () => ({
  useEip5792AtomicCapability: () => ({
    atomicStatus: mockState.atomicStatus,
    isLoading: mockState.isLoadingCapabilities,
  }),
}))

vi.mock('@repo/lib/modules/user/settings/UserSettingsProvider', () => ({
  useUserSettings: () => ({
    shouldUseTxBundling: mockState.shouldUseTxBundling,
    setEnableTxBundling: mockState.setEnableTxBundling,
  }),
}))

describe('useZapWalletCapability', () => {
  beforeEach(() => {
    mockState.isConnected = false
    mockState.isSafeApp = false
    mockState.atomicStatus = undefined
    mockState.isLoadingCapabilities = false
    mockState.shouldUseTxBundling = true
    mockState.setEnableTxBundling = vi.fn()
  })

  it('blocks execution when disconnected without flagging unsupported wallet', () => {
    const { result } = renderHook(() => useZapWalletCapability())

    expect(result.current.canExecuteAtomicZap).toBe(false)
    expect(result.current.isUnsupportedWallet).toBe(false)
    expect(result.current.isBundlingDisabledByUser).toBe(false)
  })

  it('enables atomic Zap for EIP-5792 supported and ready wallets when bundling is enabled', () => {
    mockState.isConnected = true
    mockState.atomicStatus = 'ready'

    const { result } = renderHook(() => useZapWalletCapability())

    expect(result.current.canExecuteAtomicZap).toBe(true)
    expect(result.current.isUnsupportedWallet).toBe(false)
  })

  it('enables atomic Zap for Safe smart accounts', () => {
    mockState.isConnected = true
    mockState.isSafeApp = true

    const { result } = renderHook(() => useZapWalletCapability())

    expect(result.current.canExecuteAtomicZap).toBe(true)
    expect(result.current.isUnsupportedWallet).toBe(false)
  })

  it('flags bundling disabled by user and exposes enableTxBundling helper', () => {
    mockState.isConnected = true
    mockState.atomicStatus = 'supported'
    mockState.shouldUseTxBundling = false

    const { result } = renderHook(() => useZapWalletCapability())

    expect(result.current.canExecuteAtomicZap).toBe(false)
    expect(result.current.isBundlingDisabledByUser).toBe(true)
    expect(result.current.isUnsupportedWallet).toBe(false)

    result.current.enableTxBundling()
    expect(mockState.setEnableTxBundling).toHaveBeenCalledWith('yes')
  })

  it('flags non-batching EOA as unsupported and blocks execution', () => {
    mockState.isConnected = true
    mockState.atomicStatus = 'unsupported'

    const { result } = renderHook(() => useZapWalletCapability())

    expect(result.current.canExecuteAtomicZap).toBe(false)
    expect(result.current.isUnsupportedWallet).toBe(true)
  })
})

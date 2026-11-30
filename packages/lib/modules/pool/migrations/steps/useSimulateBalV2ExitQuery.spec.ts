import { balancerV2VaultAbi } from '@repo/lib/modules/web3/contracts/abi/generated'
import { ManagedResult } from '@repo/lib/modules/transactions/transaction-steps/lib'
import { testHook } from '@repo/lib/test/utils/custom-renderers'
import { act, render, waitFor } from '@testing-library/react'
import { createElement } from 'react'
import {
  Address,
  decodeAbiParameters,
  decodeFunctionData,
  encodeAbiParameters,
  encodeEventTopics,
  erc20Abi,
  getAddress,
  Log,
  maxUint256,
  zeroAddress,
} from 'viem'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  aaveStakeTokenAbi,
  BALANCER_V2_CONTRACTS,
  BALANCER_V2_EXIT_KIND,
  balancerV2QueriesAbi,
} from '../balv2.constants'
import { SourceBalV2PoolInfo } from '../getPoolMigrations'
import { AaveStakePosition } from '../useBalV3MigratablePositions'
import {
  buildBalV2RemoveCallData,
  REMOVE_BALV2_LIQUIDITY_STEP_ID,
  useBalV2RemoveStep,
} from './useBalV2RemoveStep'
import {
  buildBalV2ExitUserData,
  computeBalV2RecoveryAmountsOut,
  getBalV2ExpectedOutputTokens,
  resolveBalV2ExitMode,
  useSimulateBalV2ExitQuery,
} from './useSimulateBalV2ExitQuery'
import {
  COOLDOWN_AAVE_STAKE_STEP_ID,
  REDEEM_AAVE_STAKE_STEP_ID,
  useUnstakeAaveStakeTokenSteps,
} from './useUnstakeAaveStakeTokenSteps'

const { usePublicClientMock, useUserAccountMock, managedSendPropsById } = vi.hoisted(() => ({
  usePublicClientMock: vi.fn(),
  useUserAccountMock: vi.fn(),
  managedSendPropsById: new Map<
    string,
    {
      id: string
      enabled: boolean
      txConfig?: { to: Address; data: `0x${string}`; chainId: number; account: Address }
      onTransactionChange: (tx: ManagedResult) => void
    }
  >(),
}))

vi.mock('wagmi', async importOriginal => {
  const actual = await importOriginal<typeof import('wagmi')>()
  return {
    ...actual,
    usePublicClient: usePublicClientMock,
  }
})

vi.mock('@repo/lib/modules/web3/UserAccountProvider', async importOriginal => {
  const actual = await importOriginal<typeof import('@repo/lib/modules/web3/UserAccountProvider')>()
  return {
    ...actual,
    useUserAccount: useUserAccountMock,
  }
})

vi.mock(
  '@repo/lib/modules/transactions/transaction-steps/TransactionButton',
  async importOriginal => {
    const actual =
      await importOriginal<
        typeof import('@repo/lib/modules/transactions/transaction-steps/TransactionButton')
      >()

    return {
      ...actual,
      ManagedSendTransactionButton: (props: {
        id: string
        enabled: boolean
        txConfig?: { to: Address; data: `0x${string}`; chainId: number; account: Address }
        onTransactionChange: (tx: ManagedResult) => void
      }) => {
        managedSendPropsById.set(props.id, props)
        return createElement('button', { type: 'button', 'data-testid': props.id }, props.id)
      },
    }
  }
)

const USER_ADDRESS: Address = '0x1234567890123456789012345678901234567890'
const USDC: Address = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48'
const WETH: Address = '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2'
const GHO: Address = '0x40d16fc0246ad3160ccc09b8d0d3a2cd28ae6c2f'
const USDT: Address = '0xdac17f958d2ee523a2206206994597c13d831ec7'
const AAVE: Address = '0x7fc66500c84a76ad7e9c93437bfc5ac33e2ddae9'
const WSTETH: Address = '0x7f39c581f595b53c5cb19bd0b3f8da6c935e2ca0'
const STK_ABPT_V2: Address = '0x9eda81c21c273a82be9bbc19b6a6182212068101'

const V2_WEIGHTED_POOL: SourceBalV2PoolInfo = {
  protocol: 2,
  chainId: 1,
  id: '0x96646936b91d6b9d7d0c47c496afbf3d6ec7b6f8',
  poolId: '0x96646936b91d6b9d7d0c47c496afbf3d6ec7b6f8000200000000000000000019',
  name: 'Balancer 50 USDC 50 WETH',
  symbol: 'B-50USDC-50WETH',
  type: 'WEIGHTED',
  v2PoolKind: 'standard',
  vaultAssets: [USDC, WETH],
  gaugeAddress: '0x9ab7b0c720b4c14e94a4b38896c79a416b793888',
  isPaused: false,
  isInRecoveryMode: false,
  tokens: [
    { index: 0, address: USDC, symbol: 'USDC', decimals: 6 },
    { index: 1, address: WETH, symbol: 'WETH', decimals: 18 },
  ],
}

const V2_COMPOSABLE_RECOVERY_POOL: SourceBalV2PoolInfo = {
  protocol: 2,
  chainId: 1,
  id: '0x8353157092ed8be69a9df8f95af097bbf33cb2af',
  poolId: '0x8353157092ed8be69a9df8f95af097bbf33cb2af0000000000000000000005d9',
  name: 'Balancer GHO/USDT/USDC',
  symbol: 'GHO/USDT/USDC',
  type: 'COMPOSABLE_STABLE',
  v2PoolKind: 'composableStable',
  bptIndex: 1,
  vaultAssets: [GHO, '0x8353157092ed8be69a9df8f95af097bbf33cb2af', USDC, USDT],
  isPaused: false,
  isInRecoveryMode: true,
  tokens: [
    { index: 0, address: GHO, symbol: 'GHO', decimals: 18 },
    { index: 2, address: USDC, symbol: 'USDC', decimals: 6 },
    { index: 3, address: USDT, symbol: 'USDT', decimals: 6 },
  ],
}

const V2_AAVE_POOL: SourceBalV2PoolInfo = {
  protocol: 2,
  chainId: 1,
  id: '0x3de27efa2f1aa663ae5d458857e731c129069f29',
  poolId: '0x3de27efa2f1aa663ae5d458857e731c129069f29000200000000000000000588',
  name: 'Balancer 20wstETH-80AAVE',
  symbol: '20wstETH-80AAVE',
  type: 'WEIGHTED',
  v2PoolKind: 'standard',
  vaultAssets: [AAVE, WSTETH],
  aaveStakeToken: STK_ABPT_V2,
  isPaused: false,
  isInRecoveryMode: true,
  tokens: [
    { index: 0, address: AAVE, symbol: 'AAVE', decimals: 18 },
    { index: 1, address: WSTETH, symbol: 'wstETH', decimals: 18 },
  ],
}

function makeTransferLog(tokenAddress: Address, from: Address, to: Address, value: bigint): Log {
  return {
    address: tokenAddress,
    topics: encodeEventTopics({
      abi: erc20Abi,
      eventName: 'Transfer',
      args: { from, to },
    }),
    data: encodeAbiParameters([{ type: 'uint256' }], [value]),
  } as unknown as Log
}

describe('Balancer V2 exit helpers', () => {
  it('resolves exit modes correctly for standard, composableStable, recovery, and paused-blocked pools', () => {
    expect(resolveBalV2ExitMode(V2_WEIGHTED_POOL)).toBe('standardProportional')
    expect(resolveBalV2ExitMode(V2_COMPOSABLE_RECOVERY_POOL)).toBe('recovery')

    expect(
      resolveBalV2ExitMode({
        ...V2_COMPOSABLE_RECOVERY_POOL,
        isInRecoveryMode: false,
        isPaused: false,
      })
    ).toBe('composableStableProportional')

    expect(
      resolveBalV2ExitMode({
        ...V2_WEIGHTED_POOL,
        isPaused: true,
        isInRecoveryMode: false,
      })
    ).toBe('pausedBlocked')

    expect(
      resolveBalV2ExitMode({
        ...V2_COMPOSABLE_RECOVERY_POOL,
        isPaused: true,
        isInRecoveryMode: true,
      })
    ).toBe('recovery')
  })

  it('encodes exact exitKind + bptAmountIn in userData for each V2 exit mode', () => {
    const bptIn = 5_000_000_000_000_000_000n

    expect(
      decodeAbiParameters(
        [{ type: 'uint256' }, { type: 'uint256' }],
        buildBalV2ExitUserData('standardProportional', bptIn)
      )
    ).toEqual([BALANCER_V2_EXIT_KIND.STANDARD_PROPORTIONAL, bptIn])

    expect(
      decodeAbiParameters(
        [{ type: 'uint256' }, { type: 'uint256' }],
        buildBalV2ExitUserData('composableStableProportional', bptIn)
      )
    ).toEqual([BALANCER_V2_EXIT_KIND.COMPOSABLE_STABLE_PROPORTIONAL, bptIn])

    expect(
      decodeAbiParameters(
        [{ type: 'uint256' }, { type: 'uint256' }],
        buildBalV2ExitUserData('recovery', bptIn)
      )
    ).toEqual([BALANCER_V2_EXIT_KIND.RECOVERY_MODE, bptIn])
  })

  it('strips pool BPT from getBalV2ExpectedOutputTokens and zeroes BPT slot in computeBalV2RecoveryAmountsOut', () => {
    expect(getBalV2ExpectedOutputTokens(V2_COMPOSABLE_RECOVERY_POOL)).toEqual([
      { address: GHO, symbol: 'GHO', decimals: 18 },
      { address: USDC, symbol: 'USDC', decimals: 6 },
      { address: USDT, symbol: 'USDT', decimals: 6 },
    ])

    const amounts = computeBalV2RecoveryAmountsOut({
      vaultAssets: V2_COMPOSABLE_RECOVERY_POOL.vaultAssets,
      poolAddress: V2_COMPOSABLE_RECOVERY_POOL.id,
      vaultBalances: [
        1_000_000_000_000_000_000_000n, // 1000 GHO
        999_999_999_999_999_999_999_999n, // preminted BPT in vault
        500_000_000n, // 500 USDC
        250_000_000n, // 250 USDT
      ],
      supply: 1_000_000_000_000_000_000_000n,
      exactBptAmountIn: 100_000_000_000_000_000_000n, // 10%
    })

    expect(amounts).toEqual([
      100_000_000_000_000_000_000n,
      0n, // BPT slot must always be 0n
      50_000_000n,
      25_000_000n,
    ])
  })

  it('mirrors Balancer V2 two-step divDown/mulDown recovery rounding for small and non-divisible exits', () => {
    // Real Mainnet ComposableStable GHO/USDT/USDC values: single-division gives 42923984818642855084n,
    // whereas Balancer V2's BasePoolMath.computeProportionalAmountsOut pays exact 42923984818642812160n.
    const actualSupply = 117_124_975_120_552_957_817_739n
    const exactBptIn = actualSupply / 1000n // 117124975120552957817n -> bptRatio = 999999999999999n
    const ghoBalance = 42_923_984_818_642_855_084_000n

    const exactComposableAmounts = computeBalV2RecoveryAmountsOut({
      vaultAssets: V2_COMPOSABLE_RECOVERY_POOL.vaultAssets,
      poolAddress: V2_COMPOSABLE_RECOVERY_POOL.id,
      vaultBalances: [
        ghoBalance,
        999_999_999_999_999_999_999_999n,
        33_465_507_000n,
        44_219_434_000n,
      ],
      supply: actualSupply,
      exactBptAmountIn: exactBptIn,
    })

    expect(exactComposableAmounts).toEqual([
      42_923_984_818_642_812_160n,
      0n,
      33_465_506n,
      44_219_433n,
    ])

    // Small exit where single-division (100_999_999n) minus 0.5% slippage (100_494_999n)
    // would exceed actual contract payout (100_000_000n) and revert with BAL#507.
    const smallExitAmounts = computeBalV2RecoveryAmountsOut({
      vaultAssets: V2_WEIGHTED_POOL.vaultAssets,
      poolAddress: V2_WEIGHTED_POOL.id,
      vaultBalances: [10n ** 24n, 10n ** 24n],
      supply: 10n ** 24n,
      exactBptAmountIn: 100_999_999n,
    })

    expect(smallExitAmounts).toEqual([100_000_000n, 100_000_000n])

    // Dust exit where bptRatio truncates to 0n returns all 0n
    expect(
      computeBalV2RecoveryAmountsOut({
        vaultAssets: V2_WEIGHTED_POOL.vaultAssets,
        poolAddress: V2_WEIGHTED_POOL.id,
        vaultBalances: [10n ** 24n, 10n ** 24n],
        supply: 10n ** 24n,
        exactBptAmountIn: 999_999n,
      })
    ).toEqual([0n, 0n])
  })
})

describe('useSimulateBalV2ExitQuery', () => {
  const simulateContractMock = vi.fn()
  const multicallMock = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    managedSendPropsById.clear()

    usePublicClientMock.mockReturnValue({
      simulateContract: simulateContractMock,
      multicall: multicallMock,
    })

    useUserAccountMock.mockReturnValue({
      userAddress: USER_ADDRESS,
      isConnected: true,
    })
  })

  it('simulates standard proportional exit via BalancerQueries.queryExit (exitKind=1)', async () => {
    const exactBptAmountIn = 2_000_000_000_000_000_000n

    simulateContractMock.mockResolvedValueOnce({
      result: [exactBptAmountIn, [1_000_000_000n, 500_000_000_000_000_000n]],
    })

    const { result } = testHook(() =>
      useSimulateBalV2ExitQuery({
        oldPool: V2_WEIGHTED_POOL,
        exactBptAmountIn,
        slippage: '0.5',
        enabled: true,
      })
    )

    await waitFor(() =>
      expect(result.current.rawAmountsOut).toEqual([1_000_000_000n, 500_000_000_000_000_000n])
    )

    expect(simulateContractMock).toHaveBeenCalledWith({
      address: BALANCER_V2_CONTRACTS[1].balancerQueries,
      abi: balancerV2QueriesAbi,
      functionName: 'queryExit',
      args: [
        V2_WEIGHTED_POOL.poolId,
        zeroAddress,
        zeroAddress,
        {
          assets: V2_WEIGHTED_POOL.vaultAssets,
          minAmountsOut: [0n, 0n],
          userData: buildBalV2ExitUserData('standardProportional', exactBptAmountIn),
          toInternalBalance: false,
        },
      ],
      account: zeroAddress,
    })

    expect(result.current.exitMode).toBe('standardProportional')
    expect(result.current.vaultMinAmountsOut).toEqual([995_000_000n, 497_500_000_000_000_000n])
    expect(result.current.minAmountsOut).toEqual([995_000_000n, 497_500_000_000_000_000n])
  })

  it('simulates ComposableStable proportional exit (exitKind=2), zeroes BPT minAmountOut, and strips BPT from outputTokens', async () => {
    const activeComposable: SourceBalV2PoolInfo = {
      ...V2_COMPOSABLE_RECOVERY_POOL,
      isInRecoveryMode: false,
    }

    const exactBptAmountIn = 100_000_000_000_000_000_000n

    simulateContractMock.mockResolvedValueOnce({
      result: [exactBptAmountIn, [100_000_000_000_000_000_000n, 12345n, 50_000_000n, 25_000_000n]],
    })

    const { result } = testHook(() =>
      useSimulateBalV2ExitQuery({
        oldPool: activeComposable,
        exactBptAmountIn,
        slippage: '1',
        enabled: true,
      })
    )

    await waitFor(() => expect(result.current.rawAmountsOut).toHaveLength(3))

    expect(result.current.exitMode).toBe('composableStableProportional')

    expect(result.current.vaultMinAmountsOut).toEqual([
      99_000_000_000_000_000_000n,
      0n, // BPT slot explicitly zeroed even if query returned non-zero
      49_500_000n,
      24_750_000n,
    ])

    expect(result.current.rawAmountsOut).toEqual([
      100_000_000_000_000_000_000n,
      50_000_000n,
      25_000_000n,
    ])

    expect(result.current.outputTokens.map(t => t.symbol)).toEqual(['GHO', 'USDC', 'USDT'])
  })

  it('simulates ComposableStable recovery exit off-chain via VaultV2 multicall and getActualSupply', async () => {
    const exactBptAmountIn = 100_000_000_000_000_000_000n

    multicallMock.mockResolvedValueOnce([
      {
        status: 'success',
        result: [
          V2_COMPOSABLE_RECOVERY_POOL.vaultAssets,
          [
            400_000_000_000_000_000_000n,
            999_999_000_000_000_000_000_000_000n,
            300_000_000n,
            300_000_000n,
          ],
          1n,
        ],
      },
      { status: 'success', result: 1_000_000_000_000_000_000_000_000_000n }, // totalSupply
      { status: 'success', result: 1_000_000_000_000_000_000_000n }, // getActualSupply
    ])

    const { result } = testHook(() =>
      useSimulateBalV2ExitQuery({
        oldPool: V2_COMPOSABLE_RECOVERY_POOL,
        exactBptAmountIn,
        slippage: '0.5',
        enabled: true,
      })
    )

    await waitFor(() =>
      expect(result.current.rawAmountsOut).toEqual([
        40_000_000_000_000_000_000n,
        30_000_000n,
        30_000_000n,
      ])
    )

    expect(simulateContractMock).not.toHaveBeenCalled()
    expect(multicallMock).toHaveBeenCalledTimes(1)
    expect(result.current.exitMode).toBe('recovery')
    expect(result.current.vaultMinAmountsOut[1]).toBe(0n)

    expect(result.current.humanAmountsOut.map(t => `${t.humanAmount} ${t.symbol}`)).toEqual([
      '40 GHO',
      '30 USDC',
      '30 USDT',
    ])
  })

  it('surfaces an error for paused V2 pools not in recovery mode without calling queryExit', async () => {
    const pausedOnly: SourceBalV2PoolInfo = {
      ...V2_WEIGHTED_POOL,
      isPaused: true,
      isInRecoveryMode: false,
    }

    const { result } = testHook(() =>
      useSimulateBalV2ExitQuery({
        oldPool: pausedOnly,
        exactBptAmountIn: 1_000_000_000_000_000_000n,
        slippage: '0.5',
        enabled: true,
      })
    )

    await waitFor(() => expect(result.current.error).not.toBeNull())
    expect(result.current.exitMode).toBe('pausedBlocked')
    expect(result.current.error?.message).toMatch(/paused and not in recovery mode/i)
    expect(simulateContractMock).not.toHaveBeenCalled()
  })
})

describe('buildBalV2RemoveCallData & useBalV2RemoveStep', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    managedSendPropsById.clear()

    useUserAccountMock.mockReturnValue({
      userAddress: USER_ADDRESS,
      isConnected: true,
    })
  })

  it('encodes VaultV2.exitPool(poolId, user, user, request) without requiring BPT approval', () => {
    const userData = buildBalV2ExitUserData('recovery', 5_000_000_000_000_000_000n)

    const calldata = buildBalV2RemoveCallData({
      poolId: V2_COMPOSABLE_RECOVERY_POOL.poolId,
      userAddress: USER_ADDRESS,
      vaultAssets: V2_COMPOSABLE_RECOVERY_POOL.vaultAssets,
      vaultMinAmountsOut: [100n, 0n, 50n, 25n],
      userData,
    })

    const decoded = decodeFunctionData({
      abi: balancerV2VaultAbi,
      data: calldata,
    })

    expect(decoded.functionName).toBe('exitPool')

    expect(decoded.args).toEqual([
      V2_COMPOSABLE_RECOVERY_POOL.poolId,
      getAddress(USER_ADDRESS),
      getAddress(USER_ADDRESS),
      {
        assets: V2_COMPOSABLE_RECOVERY_POOL.vaultAssets.map(addr => getAddress(addr)),
        minAmountsOut: [100n, 0n, 50n, 25n],
        userData,
        toInternalBalance: false,
      },
    ])
  })

  it('parses VaultV2 exit Transfer logs to userAddress and latches completion', async () => {
    const refetchBalances = vi.fn()
    const userData = buildBalV2ExitUserData('standardProportional', 1_000_000_000_000_000_000n)
    const outputTokens = getBalV2ExpectedOutputTokens(V2_WEIGHTED_POOL)

    const { result } = testHook(() =>
      useBalV2RemoveStep({
        oldPool: V2_WEIGHTED_POOL,
        vaultAssets: V2_WEIGHTED_POOL.vaultAssets,
        vaultMinAmountsOut: [900_000_000n, 450_000_000_000_000_000n],
        userData,
        outputTokens,
        exactBptAmountIn: 1_000_000_000_000_000_000n,
        refetchBalances,
        enabled: true,
      })
    )

    expect(result.current.step.id).toBe(REMOVE_BALV2_LIQUIDITY_STEP_ID)
    expect(result.current.isComplete).toBe(false)

    render(createElement('div', null, result.current.step.renderAction()))
    const btnProps = managedSendPropsById.get(REMOVE_BALV2_LIQUIDITY_STEP_ID)
    expect(btnProps?.txConfig?.to).toBe(BALANCER_V2_CONTRACTS[1].vault)

    const txHash = ('0x' + '33'.repeat(32)) as `0x${string}`
    const vault = BALANCER_V2_CONTRACTS[1].vault

    act(() => {
      btnProps?.onTransactionChange({
        chainId: 1,
        simulation: { isLoading: false, isPending: false, isError: false },
        execution: { isPending: false, isError: false, data: txHash },
        result: {
          isLoading: false,
          isError: false,
          isSuccess: true,
          data: {
            transactionHash: txHash,
            logs: [
              makeTransferLog(USDC, vault, USER_ADDRESS, 1_000_000_000n),
              makeTransferLog(WETH, vault, USER_ADDRESS, 500_000_000_000_000_000n),
            ],
          },
        },
        isSafeTxLoading: false,
      } as unknown as ManagedResult)
    })

    await waitFor(() => expect(result.current.isComplete).toBe(true))

    expect(result.current.receivedTokens).toEqual([
      {
        tokenAddress: USDC,
        symbol: 'USDC',
        decimals: 6,
        rawAmount: 1_000_000_000n,
        humanAmount: '1000',
      },
      {
        tokenAddress: WETH,
        symbol: 'WETH',
        decimals: 18,
        rawAmount: 500_000_000_000_000_000n,
        humanAmount: '0.5',
      },
    ])

    expect(refetchBalances).toHaveBeenCalledTimes(1)

    // Calling step.onSuccess (as useTransactionSteps does) must not trigger a duplicate refetch
    await act(async () => {
      await result.current.step.onSuccess?.()
    })

    expect(refetchBalances).toHaveBeenCalledTimes(1)
  })

  it('resets completion, receipt tokens, and txHash immediately when switching wallets', async () => {
    const walletB = '0x2222222222222222222222222222222222222222' as Address
    const refetchBalances = vi.fn()
    const userData = buildBalV2ExitUserData('standardProportional', 1_000_000_000_000_000_000n)
    const outputTokens = getBalV2ExpectedOutputTokens(V2_WEIGHTED_POOL)

    const { result, rerender } = testHook(() =>
      useBalV2RemoveStep({
        oldPool: V2_WEIGHTED_POOL,
        vaultAssets: V2_WEIGHTED_POOL.vaultAssets,
        vaultMinAmountsOut: [900_000_000n, 450_000_000_000_000_000n],
        userData,
        outputTokens,
        exactBptAmountIn: 1_000_000_000_000_000_000n,
        refetchBalances,
        enabled: true,
      })
    )

    render(createElement('div', null, result.current.step.renderAction()))
    const btnProps = managedSendPropsById.get(REMOVE_BALV2_LIQUIDITY_STEP_ID)
    const txHash = ('0x' + '77'.repeat(32)) as `0x${string}`
    const vault = BALANCER_V2_CONTRACTS[1].vault

    act(() => {
      btnProps?.onTransactionChange({
        chainId: 1,
        simulation: { isLoading: false, isPending: false, isError: false },
        execution: { isPending: false, isError: false, data: txHash },
        result: {
          isLoading: false,
          isError: false,
          isSuccess: true,
          data: {
            transactionHash: txHash,
            logs: [
              makeTransferLog(USDC, vault, USER_ADDRESS, 1_000_000_000n),
              makeTransferLog(WETH, vault, USER_ADDRESS, 500_000_000_000_000_000n),
            ],
          },
        },
        isSafeTxLoading: false,
      } as unknown as ManagedResult)
    })

    await waitFor(() => expect(result.current.isComplete).toBe(true))
    expect(result.current.txHash).toBe(txHash)
    expect(result.current.receivedTokens).toHaveLength(2)

    // Switch active wallet to Wallet B -> step must not stay complete from Wallet A's tx
    useUserAccountMock.mockReturnValue({
      userAddress: walletB,
      isConnected: true,
    })

    rerender()

    expect(result.current.isComplete).toBe(false)
    expect(result.current.step.isComplete()).toBe(false)
    expect(result.current.receivedTokens).toEqual([])
    expect(result.current.txHash).toBeUndefined()
  })
})

describe('useUnstakeAaveStakeTokenSteps', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    managedSendPropsById.clear()

    useUserAccountMock.mockReturnValue({
      userAddress: USER_ADDRESS,
      isConnected: true,
    })
  })

  it('builds [cooldown, redeem] steps with exact sharesBalance (never maxUint256) and gates redeem until cooldown confirms', async () => {
    const refetchBalances = vi.fn()
    const sharesBalance = 12_345_678_900_000_000_000n

    const aaveStake: AaveStakePosition = {
      stakeTokenAddress: STK_ABPT_V2,
      sharesBalance,
      bptBalance: sharesBalance,
      cooldownSeconds: 0n,
      unstakeWindow: 172_800n,
      cooldownTimestamp: 0n,
      cooldownAmount: 0n,
      inPostSlashingPeriod: false,
      canRedeemImmediately: true,
    }

    const { result, rerender } = testHook(
      (props: { stake: AaveStakePosition | undefined }) =>
        useUnstakeAaveStakeTokenSteps({
          oldPool: V2_AAVE_POOL,
          aaveStake: props.stake,
          refetchBalances,
          enabled: true,
        }),
      { initialProps: { stake: aaveStake as AaveStakePosition | undefined } }
    )

    expect(result.current.hadAaveStake).toBe(true)
    expect(result.current.isComplete).toBe(false)

    expect(result.current.steps.map(s => s.id)).toEqual([
      COOLDOWN_AAVE_STAKE_STEP_ID,
      REDEEM_AAVE_STAKE_STEP_ID,
    ])

    act(() => {
      result.current.steps[0]?.onActivated?.()
      result.current.steps[1]?.onActivated?.()
    })

    const { rerender: rerenderButtons } = render(
      createElement(
        'div',
        null,
        result.current.steps[0]!.renderAction(),
        result.current.steps[1]!.renderAction()
      )
    )

    const cooldownBtn = managedSendPropsById.get(COOLDOWN_AAVE_STAKE_STEP_ID)!
    const redeemBtnBefore = managedSendPropsById.get(REDEEM_AAVE_STAKE_STEP_ID)!

    expect(cooldownBtn.enabled).toBe(true)
    expect(redeemBtnBefore.enabled).toBe(false)

    const decodedCooldown = decodeFunctionData({
      abi: aaveStakeTokenAbi,
      data: cooldownBtn.txConfig!.data,
    })

    expect(decodedCooldown.functionName).toBe('cooldown')

    const decodedRedeem = decodeFunctionData({
      abi: aaveStakeTokenAbi,
      data: redeemBtnBefore.txConfig!.data,
    })

    expect(decodedRedeem.functionName).toBe('redeem')
    expect(decodedRedeem.args).toEqual([USER_ADDRESS, sharesBalance])
    expect(decodedRedeem.args?.[1]).not.toBe(maxUint256)

    // Confirm cooldown() -> redeem becomes enabled while step list stays latched
    const cooldownTxHash = ('0x' + '44'.repeat(32)) as `0x${string}`

    act(() => {
      cooldownBtn.onTransactionChange({
        chainId: 1,
        simulation: { isLoading: false, isPending: false, isError: false },
        execution: { isPending: false, isError: false, data: cooldownTxHash },
        result: {
          isLoading: false,
          isError: false,
          isSuccess: true,
          data: { transactionHash: cooldownTxHash },
        },
        isSafeTxLoading: false,
      } as unknown as ManagedResult)
    })

    await waitFor(() => expect(result.current.steps[0]?.isComplete()).toBe(true))

    rerenderButtons(
      createElement(
        'div',
        null,
        result.current.steps[0]!.renderAction(),
        result.current.steps[1]!.renderAction()
      )
    )

    const redeemBtnAfter = managedSendPropsById.get(REDEEM_AAVE_STAKE_STEP_ID)!
    expect(redeemBtnAfter.enabled).toBe(true)

    // Confirm redeem() and drop aaveStake to undefined -> steps stay latched and complete
    const redeemTxHash = ('0x' + '55'.repeat(32)) as `0x${string}`

    act(() => {
      redeemBtnAfter.onTransactionChange({
        chainId: 1,
        simulation: { isLoading: false, isPending: false, isError: false },
        execution: { isPending: false, isError: false, data: redeemTxHash },
        result: {
          isLoading: false,
          isError: false,
          isSuccess: true,
          data: { transactionHash: redeemTxHash },
        },
        isSafeTxLoading: false,
      } as unknown as ManagedResult)
    })

    rerender({ stake: undefined })

    await waitFor(() => expect(result.current.isComplete).toBe(true))

    expect(result.current.steps.map(s => s.id)).toEqual([
      COOLDOWN_AAVE_STAKE_STEP_ID,
      REDEEM_AAVE_STAKE_STEP_ID,
    ])

    expect(result.current.steps[0]?.isComplete()).toBe(true)
    expect(result.current.steps[1]?.isComplete()).toBe(true)

    // Calling step.onSuccess on both steps (as useTransactionSteps does) must not double-refetch
    await act(async () => {
      await result.current.steps[0]?.onSuccess?.()
      await result.current.steps[1]?.onSuccess?.()
    })

    expect(refetchBalances).toHaveBeenCalledTimes(2)

    // Switching wallets must immediately clear Wallet A's cooldown & redeem completion
    const walletB = '0x2222222222222222222222222222222222222222' as Address

    useUserAccountMock.mockReturnValue({
      userAddress: walletB,
      isConnected: true,
    })

    rerender({ stake: aaveStake })

    expect(result.current.isComplete).toBe(false)
    expect(result.current.steps[0]?.isComplete()).toBe(false)
    expect(result.current.steps[1]?.isComplete()).toBe(false)
  })

  it('omits cooldown step when wallet already has an active cooldown window', () => {
    const nowSeconds = BigInt(Math.floor(Date.now() / 1000))
    const sharesBalance = 5_000_000_000_000_000_000n

    const activeWindowStake: AaveStakePosition = {
      stakeTokenAddress: STK_ABPT_V2,
      sharesBalance,
      bptBalance: sharesBalance,
      cooldownSeconds: 0n,
      unstakeWindow: 172_800n,
      cooldownTimestamp: nowSeconds - 60n,
      cooldownAmount: sharesBalance,
      inPostSlashingPeriod: false,
      canRedeemImmediately: true,
    }

    const { result } = testHook(() =>
      useUnstakeAaveStakeTokenSteps({
        oldPool: V2_AAVE_POOL,
        aaveStake: activeWindowStake,
        refetchBalances: vi.fn(),
        enabled: true,
      })
    )

    expect(result.current.hadAaveStake).toBe(true)
    expect(result.current.steps.map(s => s.id)).toEqual([REDEEM_AAVE_STAKE_STEP_ID])
  })

  it('restores cooldown step when an initially active unstake window expires before redemption (cooldownSeconds === 0)', () => {
    vi.useFakeTimers()

    try {
      const baseNowMs = 1_700_000_000_000
      vi.setSystemTime(baseNowMs)

      const nowSeconds = BigInt(Math.floor(baseNowMs / 1000))
      const sharesBalance = 5_000_000_000_000_000_000n
      const unstakeWindow = 172_800n

      // Window expires in 30 seconds
      const expiringStake: AaveStakePosition = {
        stakeTokenAddress: STK_ABPT_V2,
        sharesBalance,
        bptBalance: sharesBalance,
        cooldownSeconds: 0n,
        unstakeWindow,
        cooldownTimestamp: nowSeconds - unstakeWindow + 30n,
        cooldownAmount: sharesBalance,
        inPostSlashingPeriod: false,
        canRedeemImmediately: true,
      }

      const { result } = testHook(() =>
        useUnstakeAaveStakeTokenSteps({
          oldPool: V2_AAVE_POOL,
          aaveStake: expiringStake,
          refetchBalances: vi.fn(),
          enabled: true,
        })
      )

      // Initially active window: cooldown step omitted, redeem enabled
      expect(result.current.steps.map(s => s.id)).toEqual([REDEEM_AAVE_STAKE_STEP_ID])

      act(() => {
        result.current.steps[0]?.onActivated?.()
      })

      const { rerender } = render(
        createElement('div', null, result.current.steps[0]!.renderAction())
      )

      expect(managedSendPropsById.get(REDEEM_AAVE_STAKE_STEP_ID)?.enabled).toBe(true)

      // Advance past window expiry (31s) before redeeming
      act(() => {
        vi.advanceTimersByTime(31_000)
      })

      // Cooldown step must be restored, incomplete, and redeem disabled until reactivated
      expect(result.current.steps.map(s => s.id)).toEqual([
        COOLDOWN_AAVE_STAKE_STEP_ID,
        REDEEM_AAVE_STAKE_STEP_ID,
      ])

      expect(result.current.steps[0]?.isComplete()).toBe(false)

      act(() => {
        result.current.steps[0]?.onActivated?.()
      })

      rerender(
        createElement(
          'div',
          null,
          result.current.steps[0]!.renderAction(),
          result.current.steps[1]!.renderAction()
        )
      )

      const cooldownBtn = managedSendPropsById.get(COOLDOWN_AAVE_STAKE_STEP_ID)!
      const redeemBtnAfterExpiry = managedSendPropsById.get(REDEEM_AAVE_STAKE_STEP_ID)!
      expect(cooldownBtn.enabled).toBe(true)
      expect(redeemBtnAfterExpiry.enabled).toBe(false)

      // Reactivating cooldown() re-enables redeem()
      const txHash = ('0x' + '66'.repeat(32)) as `0x${string}`

      act(() => {
        cooldownBtn.onTransactionChange({
          chainId: 1,
          simulation: { isLoading: false, isPending: false, isError: false },
          execution: { isPending: false, isError: false, data: txHash },
          result: {
            isLoading: false,
            isError: false,
            isSuccess: true,
            data: { transactionHash: txHash },
          },
          isSafeTxLoading: false,
        } as unknown as ManagedResult)
      })

      expect(result.current.steps[0]?.isComplete()).toBe(true)

      rerender(
        createElement(
          'div',
          null,
          result.current.steps[0]!.renderAction(),
          result.current.steps[1]!.renderAction()
        )
      )

      expect(managedSendPropsById.get(REDEEM_AAVE_STAKE_STEP_ID)?.enabled).toBe(true)

      // If the newly activated 48h window ALSO expires before redeem, cooldown becomes incomplete again
      act(() => {
        vi.advanceTimersByTime(Number(unstakeWindow + 2n) * 1000)
      })

      expect(result.current.steps[0]?.isComplete()).toBe(false)

      rerender(
        createElement(
          'div',
          null,
          result.current.steps[0]!.renderAction(),
          result.current.steps[1]!.renderAction()
        )
      )

      expect(managedSendPropsById.get(REDEEM_AAVE_STAKE_STEP_ID)?.enabled).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('disables redeem without offering cooldown reactivation if an active window expires when cooldownSeconds > 0', () => {
    vi.useFakeTimers()

    try {
      const baseNowMs = 1_700_000_000_000
      vi.setSystemTime(baseNowMs)

      const nowSeconds = BigInt(Math.floor(baseNowMs / 1000))
      const sharesBalance = 5_000_000_000_000_000_000n
      const cooldownSeconds = 1_728_000n
      const unstakeWindow = 172_800n

      const expiringNonZeroCooldownStake: AaveStakePosition = {
        stakeTokenAddress: STK_ABPT_V2,
        sharesBalance,
        bptBalance: sharesBalance,
        cooldownSeconds,
        unstakeWindow,
        cooldownTimestamp: nowSeconds - cooldownSeconds - unstakeWindow + 20n,
        cooldownAmount: sharesBalance,
        inPostSlashingPeriod: false,
        canRedeemImmediately: true,
      }

      const { result } = testHook(() =>
        useUnstakeAaveStakeTokenSteps({
          oldPool: V2_AAVE_POOL,
          aaveStake: expiringNonZeroCooldownStake,
          refetchBalances: vi.fn(),
          enabled: true,
        })
      )

      expect(result.current.steps.map(s => s.id)).toEqual([REDEEM_AAVE_STAKE_STEP_ID])

      act(() => {
        result.current.steps[0]?.onActivated?.()
        vi.advanceTimersByTime(25_000)
      })

      // Must NOT restore 0-second cooldown step, and must disable redeem
      expect(result.current.steps.map(s => s.id)).toEqual([REDEEM_AAVE_STAKE_STEP_ID])
      expect(result.current.isComplete).toBe(false)

      const { container } = render(
        createElement('div', null, result.current.steps[0]!.renderAction())
      )

      const button = container.querySelector('button')
      expect(button).toBeDisabled()
    } finally {
      vi.useRealTimers()
    }
  })
})

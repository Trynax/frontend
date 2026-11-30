import {
  ChainId,
  getBoostedPoolStateWithBalancesV3,
  getPoolStateWithBalancesV3,
  Permit2Helper,
  PublicWalletClient,
} from '@frontier-fi/sdk'
import { HumanTokenAmountWithSymbol } from '@repo/lib/modules/tokens/token.types'
import { balancerV2VaultAbi } from '@repo/lib/modules/web3/contracts/abi/generated'
import { GqlChainValues } from '@repo/lib/shared/services/api/graphql-enums'
import { isSameAddress } from '@repo/lib/shared/utils/addresses'
import {
  approveToken,
  getTokenUserBalance,
  setNativeUserBalance,
} from '@repo/lib/test/integration/sdk-utils'
import {
  defaultAnvilTestPrivateKey,
  defaultTestUserAccount,
  getTestRpcSetup,
  isChainSupported,
} from '@repo/test/anvil/anvil-setup'
import { mainnetTestPublicClient } from '@repo/test/utils/wagmi/wagmi-test-clients'
import {
  Address,
  encodeAbiParameters,
  encodeFunctionData,
  erc20Abi,
  Hex,
  keccak256,
  maxUint256,
  pad,
  parseAbi,
  parseAbiParameters,
  toHex,
  zeroAddress,
} from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { mainnet } from 'viem/chains'
import { fetchPoolMock, minimalPoolQuery } from '../__mocks__/fetchPoolMock'
import { LiquidityActionHelpers } from '../actions/LiquidityActionHelpers'
import { SdkQueryAddLiquidityOutput } from '../actions/add-liquidity/add-liquidity.types'
import { constructBaseBuildCallInput } from '../actions/add-liquidity/handlers/add-liquidity.utils'
import { selectAddLiquidityHandler } from '../actions/add-liquidity/handlers/selectAddLiquidityHandler'
import { isBoosted } from '../pool.helpers'
import {
  aaveStakeTokenAbi,
  BALANCER_V2_CONTRACTS,
  balancerV2PoolReadAbi,
  balancerV2QueriesAbi,
} from './balv2.constants'
import { BALANCER_V3_CONTRACTS } from './balv3.constants'
import { SourceBalV2PoolInfo } from './getPoolMigrations'
import { deriveTargetMigrationAmounts } from './MigrateLiquidityProvider'
import { buildBalV2RemoveCallData } from './steps/useBalV2RemoveStep'
import { BalV3ReceivedToken, parseBalV3RemoveReceipt } from './steps/useBalV3RemoveStep'
import {
  buildBalV2ExitUserData,
  computeBalV2RecoveryAmountsOut,
  getBalV2ExpectedOutputTokens,
  resolveBalV2ExitMode,
} from './steps/useSimulateBalV2ExitQuery'
import { applyBalV3ExitSlippage } from './steps/useSimulateBalV3ExitQuery'

const ANVIL_TEST_TIMEOUT_MS = 120_000
const ANVIL_TX_GAS_LIMIT = 2_000_000n
const SLIPPAGE_PERCENT = '0.5'
const BPT_PROBE_VALUE = 1337_1337_1337_1337_1337_1337n

const AAVE: Address = '0x7fc66500c84a76ad7e9c93437bfc5ac33e2ddae9'
const WSTETH: Address = '0x7f39c581f595b53c5cb19bd0b3f8da6c935e2ca0'
const USDC: Address = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48'
const WETH: Address = '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2'
const GHO: Address = '0x40d16fc0246ad3160ccc09b8d0d3a2cd28ae6c2f'
const USDT: Address = '0xdac17f958d2ee523a2206206994597c13d831ec7'

const STK_ABPT_V2: Address = '0x9eda81c21c273a82be9bbc19b6a6182212068101'

// Frontier V3 pools already live at pinned Mainnet forkBlockNumber (26488000)
const FRONTIER_WETH_USDC_GYROE_ID: Address = '0xf9fb50e22b6ab11a3ce278317bd58348c46398f3'
const FRONTIER_WAETH_USDC_USDT_ID: Address = '0x0a22eae1008c218d22c27a00b6f712483e32229a'

const V2_20WSTETH_80AAVE: SourceBalV2PoolInfo = {
  protocol: 2,
  chainId: ChainId.MAINNET,
  id: '0x3de27efa2f1aa663ae5d458857e731c129069f29',
  poolId: '0x3de27efa2f1aa663ae5d458857e731c129069f29000200000000000000000588',
  name: 'Balancer 20wstETH-80AAVE',
  symbol: '20wstETH-80AAVE',
  type: 'WEIGHTED',
  v2PoolKind: 'standard',
  vaultAssets: [WSTETH, AAVE],
  aaveStakeToken: STK_ABPT_V2,
  isPaused: false,
  isInRecoveryMode: true,
  tokens: [
    { index: 0, address: WSTETH, symbol: 'wstETH', decimals: 18 },
    { index: 1, address: AAVE, symbol: 'AAVE', decimals: 18 },
  ],
}

const V2_B_50USDC_50WETH: SourceBalV2PoolInfo = {
  protocol: 2,
  chainId: ChainId.MAINNET,
  id: '0x96646936b91d6b9d7d0c47c496afbf3d6ec7b6f8',
  poolId: '0x96646936b91d6b9d7d0c47c496afbf3d6ec7b6f8000200000000000000000019',
  name: 'Balancer 50 USDC 50 WETH',
  symbol: 'B-50USDC-50WETH',
  type: 'WEIGHTED',
  v2PoolKind: 'standard',
  vaultAssets: [USDC, WETH],
  gaugeAddress: '0x9ab7b0c7b154f626451c9e8a68dc04f58fb6e5ce',
  gaugeAddresses: ['0x9ab7b0c7b154f626451c9e8a68dc04f58fb6e5ce'],
  isPaused: false,
  isInRecoveryMode: false,
  tokens: [
    { index: 0, address: USDC, symbol: 'USDC', decimals: 6 },
    { index: 1, address: WETH, symbol: 'WETH', decimals: 18 },
  ],
}

const V2_GHO_USDT_USDC: SourceBalV2PoolInfo = {
  protocol: 2,
  chainId: ChainId.MAINNET,
  id: '0x8353157092ed8be69a9df8f95af097bbf33cb2af',
  poolId: '0x8353157092ed8be69a9df8f95af097bbf33cb2af0000000000000000000005d9',
  name: 'Balancer GHO/USDT/USDC',
  symbol: 'GHO/USDT/USDC',
  type: 'COMPOSABLE_STABLE',
  v2PoolKind: 'composableStable',
  bptIndex: 1,
  vaultAssets: [GHO, '0x8353157092ed8be69a9df8f95af097bbf33cb2af', USDC, USDT],
  gaugeAddress: '0xf720e9137baa9c7612e6ca59149a5057ab320cfa',
  gaugeAddresses: ['0xf720e9137baa9c7612e6ca59149a5057ab320cfa'],
  isPaused: false,
  isInRecoveryMode: true,
  tokens: [
    { index: 0, address: GHO, symbol: 'GHO', decimals: 18 },
    { index: 2, address: USDC, symbol: 'USDC', decimals: 6 },
    { index: 3, address: USDT, symbol: 'USDT', decimals: 6 },
  ],
}

const balV2GaugeAbi = parseAbi([
  'function deposit(uint256 value) external',
  'function withdraw(uint256 value) external',
])

const aaveStakeWriteAbi = parseAbi(['function stake(address to, uint256 amount) external'])

// Void-return approve ABI works for both standard ERC-20 and Mainnet USDT
const safeApproveAbi = parseAbi(['function approve(address spender, uint256 amount) external'])

const defaultAnvilAccount = privateKeyToAccount(defaultAnvilTestPrivateKey as Hex)

function computeTestBptAmount(supply: bigint): bigint {
  return supply > 1000n ? supply / 1000n : supply / 10n
}

async function prepareMainnetTestUser(): Promise<void> {
  await setNativeUserBalance({
    client: mainnetTestPublicClient,
    account: defaultTestUserAccount,
    humanAmount: '10',
  })

  await mainnetTestPublicClient.impersonateAccount({
    address: defaultTestUserAccount,
  })
}

async function setBalV2BptBalance({
  poolAddress,
  account,
  balance,
}: {
  poolAddress: Address
  account: Address
  balance: bigint
}): Promise<void> {
  const probeHex = toHex(BPT_PROBE_VALUE, { size: 32 })
  const targetHex = toHex(balance, { size: 32 })

  for (let slot = 0n; slot <= 80n; slot++) {
    const candidateSlot = keccak256(
      encodeAbiParameters(parseAbiParameters('address, uint256'), [account, slot])
    )

    const prevValue = await mainnetTestPublicClient.getStorageAt({
      address: poolAddress,
      slot: candidateSlot,
    })

    await mainnetTestPublicClient.setStorageAt({
      address: poolAddress,
      index: candidateSlot,
      value: probeHex,
    })

    const observed = await mainnetTestPublicClient.readContract({
      address: poolAddress,
      abi: erc20Abi,
      functionName: 'balanceOf',
      args: [account],
    })

    if (observed === BPT_PROBE_VALUE) {
      await mainnetTestPublicClient.setStorageAt({
        address: poolAddress,
        index: candidateSlot,
        value: targetHex,
      })

      return
    }

    await mainnetTestPublicClient.setStorageAt({
      address: poolAddress,
      index: candidateSlot,
      value: prevValue ?? pad('0x0', { size: 32 }),
    })
  }

  throw new Error(`Unable to locate Balancer V2 BPT balance slot for pool ${poolAddress}`)
}

async function approveTokenForPermit2(tokenAddress: Address, spender: Address): Promise<void> {
  const allowance = await mainnetTestPublicClient.readContract({
    address: tokenAddress,
    abi: erc20Abi,
    functionName: 'allowance',
    args: [defaultTestUserAccount, spender],
  })

  if (allowance > 0n) {
    const resetHash = await mainnetTestPublicClient.sendTransaction({
      account: defaultTestUserAccount,
      chain: mainnetTestPublicClient.chain,
      to: tokenAddress,
      data: encodeFunctionData({
        abi: safeApproveAbi,
        functionName: 'approve',
        args: [spender, 0n],
      }),
      gas: ANVIL_TX_GAS_LIMIT,
    })

    const resetReceipt = await mainnetTestPublicClient.waitForTransactionReceipt({
      hash: resetHash,
    })

    expect(resetReceipt.status).toBe('success')
  }

  const approveHash = await mainnetTestPublicClient.sendTransaction({
    account: defaultTestUserAccount,
    chain: mainnetTestPublicClient.chain,
    to: tokenAddress,
    data: encodeFunctionData({
      abi: safeApproveAbi,
      functionName: 'approve',
      args: [spender, maxUint256],
    }),
    gas: ANVIL_TX_GAS_LIMIT,
  })

  const approveReceipt = await mainnetTestPublicClient.waitForTransactionReceipt({
    hash: approveHash,
  })

  expect(approveReceipt.status).toBe('success')
}

async function executeBalV2Exit({
  oldPool,
  exactBptAmountIn,
}: {
  oldPool: SourceBalV2PoolInfo
  exactBptAmountIn: bigint
}): Promise<{
  receivedTokens: BalV3ReceivedToken[]
  expectedNonBptAmountsOut: bigint[]
}> {
  const exitMode = resolveBalV2ExitMode(oldPool)
  expect(exitMode).not.toBe('pausedBlocked')

  const contracts = BALANCER_V2_CONTRACTS[ChainId.MAINNET]
  const userData = buildBalV2ExitUserData(exitMode, exactBptAmountIn)
  const outputTokens = getBalV2ExpectedOutputTokens(oldPool)

  let vaultRawAmountsOut: bigint[]

  if (exitMode === 'recovery') {
    const [, vaultBalances] = await mainnetTestPublicClient.readContract({
      address: contracts.vault,
      abi: balancerV2VaultAbi,
      functionName: 'getPoolTokens',
      args: [oldPool.poolId],
    })

    const supply =
      oldPool.v2PoolKind === 'composableStable'
        ? await mainnetTestPublicClient.readContract({
            address: oldPool.id,
            abi: balancerV2PoolReadAbi,
            functionName: 'getActualSupply',
          })
        : await mainnetTestPublicClient.readContract({
            address: oldPool.id,
            abi: erc20Abi,
            functionName: 'totalSupply',
          })

    vaultRawAmountsOut = computeBalV2RecoveryAmountsOut({
      vaultAssets: oldPool.vaultAssets,
      poolAddress: oldPool.id,
      vaultBalances,
      supply,
      exactBptAmountIn,
    })
  } else {
    const { result } = await mainnetTestPublicClient.simulateContract({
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

    vaultRawAmountsOut = [...result[1]]
  }

  const rawWithSlippage = applyBalV3ExitSlippage(vaultRawAmountsOut, SLIPPAGE_PERCENT)

  const vaultMinAmountsOut = oldPool.vaultAssets.map((asset, index) =>
    isSameAddress(asset, oldPool.id) ? 0n : (rawWithSlippage[index] ?? 0n)
  )

  const expectedNonBptAmountsOut = oldPool.vaultAssets.reduce<bigint[]>((acc, asset, index) => {
    if (!isSameAddress(asset, oldPool.id)) {
      acc.push(vaultRawAmountsOut[index] ?? 0n)
    }

    return acc
  }, [])

  const calldata = buildBalV2RemoveCallData({
    poolId: oldPool.poolId,
    userAddress: defaultTestUserAccount,
    vaultAssets: oldPool.vaultAssets,
    vaultMinAmountsOut,
    userData,
  })

  const exitHash = await mainnetTestPublicClient.sendTransaction({
    account: defaultTestUserAccount,
    chain: mainnetTestPublicClient.chain,
    to: contracts.vault,
    data: calldata,
    gas: ANVIL_TX_GAS_LIMIT,
  })

  const exitReceipt = await mainnetTestPublicClient.waitForTransactionReceipt({
    hash: exitHash,
  })

  expect(exitReceipt.status).toBe('success')

  return {
    receivedTokens: parseBalV3RemoveReceipt(exitReceipt.logs, defaultTestUserAccount, outputTokens),
    expectedNonBptAmountsOut,
  }
}

async function depositExitTokensIntoFrontierV3({
  targetPoolId,
  receivedTokens,
  initialWrapUnderlying,
}: {
  targetPoolId: Address
  receivedTokens: BalV3ReceivedToken[]
  initialWrapUnderlying: boolean[]
}) {
  const frontierPool = await fetchPoolMock({
    poolId: targetPoolId,
    chain: GqlChainValues.Mainnet,
    query: minimalPoolQuery,
  })

  const frontierBptBefore = await getTokenUserBalance({
    client: mainnetTestPublicClient,
    account: defaultTestUserAccount,
    tokenAddress: targetPoolId,
  })

  const helpers = new LiquidityActionHelpers(frontierPool)
  const rpcUrl = getTestRpcSetup(mainnet.id).rpcUrl

  const poolStateWithBalances = isBoosted(frontierPool)
    ? await getBoostedPoolStateWithBalancesV3(helpers.boostedPoolState, ChainId.MAINNET, rpcUrl)
    : await getPoolStateWithBalancesV3(helpers.poolState, ChainId.MAINNET, rpcUrl)

  const { migratedAmounts, desiredWrapUpdates, referenceAmountAddress } =
    deriveTargetMigrationAmounts({
      newPool: frontierPool,
      exitTokens: receivedTokens,
      currentWrapUnderlying: initialWrapUnderlying,
      poolStateWithBalances,
    })

  expect(migratedAmounts.length).toBeGreaterThan(0)
  expect(referenceAmountAddress).toBeDefined()

  const wrapUnderlying = frontierPool.poolTokens.map((_, index) => {
    const update = desiredWrapUpdates.find(item => item.index === index)
    return update ? update.value : (initialWrapUnderlying[index] ?? false)
  })

  const humanAmountsIn: HumanTokenAmountWithSymbol[] = migratedAmounts
  const permit2Address = BALANCER_V3_CONTRACTS[ChainId.MAINNET].permit2

  for (const token of humanAmountsIn) {
    await approveTokenForPermit2(token.tokenAddress, permit2Address)
  }

  const handler = selectAddLiquidityHandler(frontierPool, true, wrapUnderlying)

  const queryOutput = (await handler.simulate(
    humanAmountsIn,
    defaultTestUserAccount,
    referenceAmountAddress,
    Number(SLIPPAGE_PERCENT)
  )) as SdkQueryAddLiquidityOutput

  expect(queryOutput.bptOut.amount).toBeGreaterThan(0n)

  const baseBuildInput = constructBaseBuildCallInput({
    humanAmountsIn,
    slippagePercent: SLIPPAGE_PERCENT,
    sdkQueryOutput: queryOutput.sdkQueryOutput,
    pool: frontierPool,
  })

  const sdkClient = mainnetTestPublicClient as unknown as PublicWalletClient

  const sdkOwner = defaultAnvilAccount as unknown as Parameters<
    typeof Permit2Helper.signAddLiquidityApproval
  >[0]['owner']

  const permit2 = isBoosted(frontierPool)
    ? await Permit2Helper.signAddLiquidityBoostedApproval({
        ...baseBuildInput,
        client: sdkClient,
        owner: sdkOwner,
      })
    : await Permit2Helper.signAddLiquidityApproval({
        ...baseBuildInput,
        client: sdkClient,
        owner: sdkOwner,
      })

  const addTxConfig = await handler.buildCallData({
    humanAmountsIn,
    account: defaultTestUserAccount,
    slippagePercent: SLIPPAGE_PERCENT,
    queryOutput,
    permit2,
  })

  const addHash = await mainnetTestPublicClient.sendTransaction({
    account: defaultTestUserAccount,
    chain: mainnetTestPublicClient.chain,
    to: addTxConfig.to,
    data: addTxConfig.data,
    value: addTxConfig.value,
    gas: ANVIL_TX_GAS_LIMIT,
  })

  const addReceipt = await mainnetTestPublicClient.waitForTransactionReceipt({
    hash: addHash,
  })

  expect(addReceipt.status).toBe('success')

  const frontierBptAfter = await getTokenUserBalance({
    client: mainnetTestPublicClient,
    account: defaultTestUserAccount,
    tokenAddress: targetPoolId,
  })

  expect(frontierBptAfter).toBeGreaterThan(frontierBptBefore)

  return { wrapUnderlying, frontierBptDelta: frontierBptAfter - frontierBptBefore }
}

describe.runIf(isChainSupported(GqlChainValues.Mainnet))(
  'Balancer V2 to Frontier Mainnet Anvil migration integration tests',
  () => {
    it(
      'unstakes 20wstETH-80AAVE from Aave stkABPTv2 (cooldown -> redeem) and exits via Balancer V2 recovery mode',
      async () => {
        await prepareMainnetTestUser()

        const totalSupply = await mainnetTestPublicClient.readContract({
          address: V2_20WSTETH_80AAVE.id,
          abi: erc20Abi,
          functionName: 'totalSupply',
        })

        const bptAmount = computeTestBptAmount(totalSupply)

        await setBalV2BptBalance({
          poolAddress: V2_20WSTETH_80AAVE.id,
          account: defaultTestUserAccount,
          balance: bptAmount,
        })

        const approved = await approveToken({
          client: mainnetTestPublicClient,
          account: defaultTestUserAccount,
          token: V2_20WSTETH_80AAVE.id,
          spender: STK_ABPT_V2,
          amount: bptAmount,
        })

        expect(approved).toBe(true)

        const stakeHash = await mainnetTestPublicClient.writeContract({
          account: defaultTestUserAccount,
          chain: mainnetTestPublicClient.chain,
          address: STK_ABPT_V2,
          abi: aaveStakeWriteAbi,
          functionName: 'stake',
          args: [defaultTestUserAccount, bptAmount],
          gas: ANVIL_TX_GAS_LIMIT,
        })

        expect(
          (await mainnetTestPublicClient.waitForTransactionReceipt({ hash: stakeHash })).status
        ).toBe('success')

        const [sharesBalance, cooldownSeconds] = await Promise.all([
          mainnetTestPublicClient.readContract({
            address: STK_ABPT_V2,
            abi: aaveStakeTokenAbi,
            functionName: 'balanceOf',
            args: [defaultTestUserAccount],
          }),
          mainnetTestPublicClient.readContract({
            address: STK_ABPT_V2,
            abi: aaveStakeTokenAbi,
            functionName: 'getCooldownSeconds',
          }),
        ])

        expect(sharesBalance).toBeGreaterThan(0n)
        expect(cooldownSeconds).toBe(0n)

        const cooldownHash = await mainnetTestPublicClient.writeContract({
          account: defaultTestUserAccount,
          chain: mainnetTestPublicClient.chain,
          address: STK_ABPT_V2,
          abi: aaveStakeTokenAbi,
          functionName: 'cooldown',
          gas: ANVIL_TX_GAS_LIMIT,
        })

        expect(
          (await mainnetTestPublicClient.waitForTransactionReceipt({ hash: cooldownHash })).status
        ).toBe('success')

        const redeemHash = await mainnetTestPublicClient.writeContract({
          account: defaultTestUserAccount,
          chain: mainnetTestPublicClient.chain,
          address: STK_ABPT_V2,
          abi: aaveStakeTokenAbi,
          functionName: 'redeem',
          args: [defaultTestUserAccount, sharesBalance],
          gas: ANVIL_TX_GAS_LIMIT,
        })

        expect(
          (await mainnetTestPublicClient.waitForTransactionReceipt({ hash: redeemHash })).status
        ).toBe('success')

        const unstakedBpt = await getTokenUserBalance({
          client: mainnetTestPublicClient,
          account: defaultTestUserAccount,
          tokenAddress: V2_20WSTETH_80AAVE.id,
        })

        expect(unstakedBpt).toBe(bptAmount)

        const { receivedTokens, expectedNonBptAmountsOut } = await executeBalV2Exit({
          oldPool: V2_20WSTETH_80AAVE,
          exactBptAmountIn: unstakedBpt,
        })

        const receivedWstEth = receivedTokens.find(token =>
          isSameAddress(token.tokenAddress, WSTETH)
        )

        const receivedAave = receivedTokens.find(token => isSameAddress(token.tokenAddress, AAVE))

        expect(receivedWstEth?.rawAmount).toBeGreaterThan(0n)
        expect(receivedAave?.rawAmount).toBeGreaterThan(0n)
        expect(receivedTokens.map(token => token.rawAmount)).toEqual(expectedNonBptAmountsOut)

        const bptAfter = await getTokenUserBalance({
          client: mainnetTestPublicClient,
          account: defaultTestUserAccount,
          tokenAddress: V2_20WSTETH_80AAVE.id,
        })

        expect(bptAfter).toBe(0n)
      },
      ANVIL_TEST_TIMEOUT_MS
    )

    it(
      'unstakes B-50USDC-50WETH from V2 gauge, exits proportionally without BPT approval, and deposits into Frontier V3 GYROE',
      async () => {
        await prepareMainnetTestUser()

        const gaugeAddress = V2_B_50USDC_50WETH.gaugeAddress!

        const totalSupply = await mainnetTestPublicClient.readContract({
          address: V2_B_50USDC_50WETH.id,
          abi: erc20Abi,
          functionName: 'totalSupply',
        })

        const bptAmount = computeTestBptAmount(totalSupply)

        await setBalV2BptBalance({
          poolAddress: V2_B_50USDC_50WETH.id,
          account: defaultTestUserAccount,
          balance: bptAmount,
        })

        const approved = await approveToken({
          client: mainnetTestPublicClient,
          account: defaultTestUserAccount,
          token: V2_B_50USDC_50WETH.id,
          spender: gaugeAddress,
          amount: bptAmount,
        })

        expect(approved).toBe(true)

        const depositHash = await mainnetTestPublicClient.writeContract({
          account: defaultTestUserAccount,
          chain: mainnetTestPublicClient.chain,
          address: gaugeAddress,
          abi: balV2GaugeAbi,
          functionName: 'deposit',
          args: [bptAmount],
          gas: ANVIL_TX_GAS_LIMIT,
        })

        expect(
          (await mainnetTestPublicClient.waitForTransactionReceipt({ hash: depositHash })).status
        ).toBe('success')

        const withdrawHash = await mainnetTestPublicClient.writeContract({
          account: defaultTestUserAccount,
          chain: mainnetTestPublicClient.chain,
          address: gaugeAddress,
          abi: balV2GaugeAbi,
          functionName: 'withdraw',
          args: [bptAmount],
          gas: ANVIL_TX_GAS_LIMIT,
        })

        expect(
          (await mainnetTestPublicClient.waitForTransactionReceipt({ hash: withdrawHash })).status
        ).toBe('success')

        const { receivedTokens } = await executeBalV2Exit({
          oldPool: V2_B_50USDC_50WETH,
          exactBptAmountIn: bptAmount,
        })

        const receivedUsdc = receivedTokens.find(token => isSameAddress(token.tokenAddress, USDC))
        const receivedWeth = receivedTokens.find(token => isSameAddress(token.tokenAddress, WETH))

        expect(receivedUsdc?.rawAmount).toBeGreaterThan(0n)
        expect(receivedWeth?.rawAmount).toBeGreaterThan(0n)

        const { frontierBptDelta } = await depositExitTokensIntoFrontierV3({
          targetPoolId: FRONTIER_WETH_USDC_GYROE_ID,
          receivedTokens,
          initialWrapUnderlying: [false, false],
        })

        expect(frontierBptDelta).toBeGreaterThan(0n)
      },
      ANVIL_TEST_TIMEOUT_MS
    )

    it(
      'exits V2 ComposableStable GHO/USDT/USDC in recovery mode (handling bptIndex) and wraps USDC + USDT into Frontier V3 boosted pool',
      async () => {
        await prepareMainnetTestUser()

        const actualSupply = await mainnetTestPublicClient.readContract({
          address: V2_GHO_USDT_USDC.id,
          abi: balancerV2PoolReadAbi,
          functionName: 'getActualSupply',
        })

        const bptAmount = computeTestBptAmount(actualSupply)

        await setBalV2BptBalance({
          poolAddress: V2_GHO_USDT_USDC.id,
          account: defaultTestUserAccount,
          balance: bptAmount,
        })

        const { receivedTokens, expectedNonBptAmountsOut } = await executeBalV2Exit({
          oldPool: V2_GHO_USDT_USDC,
          exactBptAmountIn: bptAmount,
        })

        const receivedGho = receivedTokens.find(token => isSameAddress(token.tokenAddress, GHO))
        const receivedUsdc = receivedTokens.find(token => isSameAddress(token.tokenAddress, USDC))
        const receivedUsdt = receivedTokens.find(token => isSameAddress(token.tokenAddress, USDT))

        expect(receivedGho?.rawAmount).toBeGreaterThan(0n)
        expect(receivedUsdc?.rawAmount).toBeGreaterThan(0n)
        expect(receivedUsdt?.rawAmount).toBeGreaterThan(0n)
        expect(receivedTokens.map(token => token.rawAmount)).toEqual(expectedNonBptAmountsOut)

        // BPT slot must never appear in receivedTokens
        expect(
          receivedTokens.some(token => isSameAddress(token.tokenAddress, V2_GHO_USDT_USDC.id))
        ).toBe(false)

        const { wrapUnderlying, frontierBptDelta } = await depositExitTokensIntoFrontierV3({
          targetPoolId: FRONTIER_WAETH_USDC_USDT_ID,
          receivedTokens,
          initialWrapUnderlying: [false, false],
        })

        expect(wrapUnderlying).toEqual([true, true])
        expect(frontierBptDelta).toBeGreaterThan(0n)

        const ghoBalanceAfter = await getTokenUserBalance({
          client: mainnetTestPublicClient,
          account: defaultTestUserAccount,
          tokenAddress: GHO,
        })

        expect(ghoBalanceAfter).toBeGreaterThanOrEqual(receivedGho!.rawAmount)
      },
      ANVIL_TEST_TIMEOUT_MS
    )
  }
)

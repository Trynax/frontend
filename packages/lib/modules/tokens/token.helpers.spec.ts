import { GqlChainValues } from '@repo/lib/shared/services/api/graphql-enums'
import { MAX_RPC_BODY_BYTES } from '@repo/lib/shared/utils/internal-api/rpc'
import { Address, encodeFunctionData, erc20Abi, multicall3Abi } from 'viem'
import {
  ERC20_BALANCE_MULTICALL_BATCH_SIZE,
  getLeafTokens,
  isWrappedNativeAsset,
  resolveTokenLogoUri,
  swapNativeWithWrapped,
  swapWrappedWithNative,
} from './token.helpers'
import { ApiToken, HumanTokenAmountWithSymbol } from './token.types'
import { ethAddress, wETHAddress } from '@repo/lib/debug-helpers'
import { InputAmount } from '@frontier-fi/sdk'
import { v3SepoliaNestedBoostedMock } from '../pool/__mocks__/api-mocks/v3SepoliaNestedBoostedMock'
import { PoolToken } from '../pool/pool.types'

test('isWrappedNativeAsset', () => {
  expect(isWrappedNativeAsset(wETHAddress, GqlChainValues.Mainnet)).toBeTruthy()
})

test('swapWrappedWithNative', () => {
  const inputAmounts: HumanTokenAmountWithSymbol[] = [
    {
      humanAmount: '1',
      tokenAddress: wETHAddress,
      symbol: 'WETH',
    },
  ]

  const result = swapWrappedWithNative(inputAmounts, GqlChainValues.Mainnet)
  expect(result).toEqual([{ humanAmount: '1', tokenAddress: ethAddress, symbol: 'WETH' }])
})

test('swapNativeWithWrapped', () => {
  const wethAddress = '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2'

  const inputAmounts: InputAmount[] = [
    {
      address: ethAddress,
      rawAmount: 1000000000000000000n,
      decimals: 18,
    },
  ]

  const result = swapNativeWithWrapped(inputAmounts, GqlChainValues.Mainnet)

  expect(result).toEqual([
    {
      address: wethAddress,
      rawAmount: 1000000000000000000n,
      decimals: 18,
    },
  ])
})

describe('When adding nested liquidity for a weighted pool', () => {
  test('has zero price impact', async () => {
    const leafTokens = getLeafTokens(v3SepoliaNestedBoostedMock.poolTokens as PoolToken[])

    const wethAddress = '0x7b79995e5f793a07bc00c21412e50ecae098e7f9' // root token
    const stataEthUSDCAddress = '0x8a88124522dbbf1e56352ba3de1d9f78c143751e' // Wrapping token with useUnderlyingForAddRemove == false
    const usdtSepoliaAddress = '0xaa8e23fb1079ea71e0a56f48a2aa51851d8433d0' // underlying token

    expect(leafTokens).toMatchObject([
      {
        address: stataEthUSDCAddress,
        decimals: 6,
        symbol: 'stataEthUSDC',
      },
      {
        address: usdtSepoliaAddress,
        decimals: 6,
        name: 'USDT (AAVE Faucet)',
        symbol: 'usdt-aave',
      },
      {
        address: wethAddress,
        decimals: 18,
        hasNestedPool: false,
        name: 'Wrapped Ether',
        symbol: 'WETH',
      },
    ])
  })
})

describe('resolveTokenLogoUri', () => {
  const underlying = {
    address: '0x754704bc059f8c67012fed69bc8a327a5aafb603',
    logoURI: 'https://assets.coingecko.com/coins/images/6319/large/usdc.png',
    isErc4626: false,
    underlyingTokenAddress: null,
  } as ApiToken

  const getToken = (address: string) =>
    address.toLowerCase() === underlying.address ? underlying : undefined

  test('returns explicit logoURI when present', () => {
    expect(
      resolveTokenLogoUri(
        {
          logoURI: 'https://example.com/custom.png',
          isErc4626: true,
          underlyingTokenAddress: underlying.address,
        },
        getToken,
        GqlChainValues.Monad
      )
    ).toBe('https://example.com/custom.png')
  })

  test('falls back to underlying token logoURI for ERC4626 tokens without a logoURI', () => {
    expect(
      resolveTokenLogoUri(
        {
          logoURI: null,
          isErc4626: true,
          underlyingTokenAddress: underlying.address,
        },
        getToken,
        GqlChainValues.Monad
      )
    ).toBe(underlying.logoURI)
  })

  test('returns undefined for non-ERC4626 tokens without a logoURI', () => {
    expect(
      resolveTokenLogoUri(
        {
          logoURI: null,
          isErc4626: false,
          underlyingTokenAddress: underlying.address,
        },
        getToken,
        GqlChainValues.Monad
      )
    ).toBeUndefined()
  })
})

describe('ERC20_BALANCE_MULTICALL_BATCH_SIZE', () => {
  const user = '0x1111111111111111111111111111111111111111' as Address
  const multicall3 = '0xcA11bde05977b3631167028862bE2a173976CA11' as Address

  function buildBalanceMulticallRpcBodyBytes(tokenCount: number): number {
    const callData = encodeFunctionData({
      abi: erc20Abi,
      functionName: 'balanceOf',
      args: [user],
    })

    const calls = Array.from({ length: tokenCount }, (_, i) => ({
      target: `0x${(i + 1).toString(16).padStart(40, '0')}` as Address,
      allowFailure: true,
      callData,
    }))

    const aggregate3Data = encodeFunctionData({
      abi: multicall3Abi,
      functionName: 'aggregate3',
      args: [calls],
    })

    const body = JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'eth_call',
      params: [{ to: multicall3, data: aggregate3Data }, 'latest'],
    })

    return new TextEncoder().encode(body).byteLength
  }

  test('chunks balanceOf multicalls well below MAX_RPC_BODY_BYTES (64 KiB)', () => {
    const singleCallData = encodeFunctionData({
      abi: erc20Abi,
      functionName: 'balanceOf',
      args: [user],
    })

    const singleCallBytes = (singleCallData.length - 2) / 2
    const maxCallsPerChunk = Math.floor(ERC20_BALANCE_MULTICALL_BATCH_SIZE / singleCallBytes)

    expect(singleCallBytes).toBe(36)
    expect(maxCallsPerChunk).toBe(80)

    const chunkBodyBytes = buildBalanceMulticallRpcBodyBytes(maxCallsPerChunk)
    expect(chunkBodyBytes).toBeLessThan(MAX_RPC_BODY_BYTES * 0.6)

    // Regression guard: an unchunked 154-token Mainnet Zap multicall exceeds the 64 KiB proxy cap
    expect(buildBalanceMulticallRpcBodyBytes(154)).toBeGreaterThan(MAX_RPC_BODY_BYTES)
  })
})

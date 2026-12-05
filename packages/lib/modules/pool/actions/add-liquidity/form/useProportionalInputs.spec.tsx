import {
  HumanAmount,
  PoolStateWithBalances,
  PoolStateWithUnderlyingBalances,
} from '@frontier-fi/sdk'
import { ApiToken } from '@repo/lib/modules/tokens/token.types'
import { bn } from '@repo/lib/shared/utils/numbers'
import { Address } from 'viem'
import { getApiPoolMock } from '../../../__mocks__/api-mocks/api-mocks'
import { partialBoosted } from '../../../__mocks__/pool-examples/boosted'
import { isBoosted } from '../../../pool.helpers'
import { Pool } from '../../../pool.types'
import { LiquidityActionHelpers } from '../../LiquidityActionHelpers'
import {
  AddLiquidityContext,
  useAddLiquidity,
  UseAddLiquidityResponse,
} from '../AddLiquidityProvider'
import {
  _calculateProportionalHumanAmountsIn,
  useProportionalInputs,
} from './useProportionalInputs'
import { act, renderHook } from '@testing-library/react'
import { PropsWithChildren, useState } from 'react'
import { HumanTokenAmountWithSymbol } from '@repo/lib/modules/tokens/token.types'

const pool = getApiPoolMock(partialBoosted)
const helpers = new LiquidityActionHelpers(pool)

function apiToken(address: string): ApiToken {
  return { address } as ApiToken
}

const gnoTokenAddress = '0x9c58bacc331c9aa871afd802db6379a98e80cedb' // underlying
const waGnoGNOTokenAddress = '0x7c16f0185a26db0ae7a9377f23bc18ea7ce5d644' // wrapped

const sDaiAddress = '0xaf204776c7245bf4147c2612bf6e5972ee483701' // non boosted token

let poolStateWithBalances: PoolStateWithBalances | undefined

vi.mock('../../../PoolProvider', () => ({
  usePool: () => ({ pool, isLoading: false }),
}))

vi.mock('../queries/usePoolStateWithBalancesQuery', () => ({
  usePoolStateWithBalancesQuery: () => ({
    data: poolStateWithBalances,
    isLoading: !poolStateWithBalances,
  }),
}))

vi.mock('@repo/lib/modules/tokens/TokenBalancesProvider', () => ({
  useTokenBalances: () => ({
    balances: [],
    balanceFor: () => undefined,
    isBalancesLoading: false,
  }),
}))

vi.mock('@repo/lib/modules/web3/UserAccountProvider', () => ({
  useUserAccount: () => ({ isConnected: false }),
}))

describe('_calculateProportionalHumanAmountsIn', () => {
  it('when reference is first token: underlying GNO', () => {
    const humanAmountsIn = _calculateProportionalHumanAmountsIn({
      token: apiToken(gnoTokenAddress),
      humanAmount: '5',
      helpers,
      wethIsEth: false,
      poolStateWithBalances: mockPoolStateWithBalances(helpers.pool),
      wrapUnderlying: [true, false],
    })

    expect(humanAmountsIn).toMatchObject([
      {
        tokenAddress: gnoTokenAddress,
        humanAmount: '5',
      },
      {
        tokenAddress: sDaiAddress,
        humanAmount: '681.631126139661118619',
      },
    ])
  })

  it('when reference is first token: wrapped waGnoGNO', () => {
    const humanAmountsIn = _calculateProportionalHumanAmountsIn({
      token: apiToken(waGnoGNOTokenAddress),
      humanAmount: '5',
      helpers,
      wethIsEth: false,
      poolStateWithBalances: mockPoolStateWithBalances(helpers.pool),
      wrapUnderlying: [false, false],
    })

    expect(humanAmountsIn).toMatchObject([
      {
        tokenAddress: waGnoGNOTokenAddress,
        humanAmount: '5',
      },
      {
        tokenAddress: sDaiAddress,
        humanAmount: '681.631126139661118619',
      },
    ])
  })

  it('when reference is second token (no boosted sDAI) and the first token is in "underlying mode"', () => {
    const humanAmountsIn = _calculateProportionalHumanAmountsIn({
      token: apiToken(sDaiAddress),
      humanAmount: '50',
      helpers,
      wethIsEth: false,
      poolStateWithBalances: mockPoolStateWithBalances(helpers.pool),
      wrapUnderlying: [true, false],
    })

    // Sorts the results moving sDAI human amount to the first position
    expect(humanAmountsIn).toMatchObject([
      {
        tokenAddress: sDaiAddress,
        humanAmount: '50',
      },
      {
        tokenAddress: gnoTokenAddress,
        humanAmount: '0.366767288659253153',
      },
    ])
  })

  it('when reference is second token (no boosted sDAI) and the first token is in "wrapped mode"', () => {
    const humanAmountsIn = _calculateProportionalHumanAmountsIn({
      token: apiToken(sDaiAddress),
      humanAmount: '50',
      helpers,
      wethIsEth: false,
      poolStateWithBalances: mockPoolStateWithBalances(helpers.pool),
      wrapUnderlying: [false, false],
    })

    // Sorts the results moving sDAI human amount to the first position
    expect(humanAmountsIn).toMatchObject([
      {
        tokenAddress: sDaiAddress,
        humanAmount: '50',
      },
      {
        tokenAddress: waGnoGNOTokenAddress,
        humanAmount: '0.366767288659253153',
      },
    ])
  })
})

describe('useProportionalInputs with delayed pool state', () => {
  const gno = { address: gnoTokenAddress, symbol: 'GNO' } as ApiToken
  const sDai = { address: sDaiAddress, symbol: 'sDAI' } as ApiToken

  beforeEach(() => {
    poolStateWithBalances = undefined
  })

  function renderInputs() {
    function Provider({ children }: PropsWithChildren) {
      const [humanAmountsIn, setHumanAmountsIn] = useState<HumanTokenAmountWithSymbol[]>([
        { tokenAddress: gnoTokenAddress, humanAmount: '', symbol: gno.symbol },
        { tokenAddress: sDaiAddress, humanAmount: '', symbol: sDai.symbol },
      ])

      const [referenceAmountAddress, setReferenceAmountAddress] = useState<Address>()

      const context = {
        helpers,
        tokens: [gno, sDai],
        humanAmountsIn,
        referenceAmountAddress,
        wantsProportional: true,
        setHumanAmountsIn,
        clearAmountsIn: (changedAmount?: HumanTokenAmountWithSymbol) =>
          setHumanAmountsIn(current =>
            current.map(amount =>
              amount.tokenAddress === changedAmount?.tokenAddress
                ? changedAmount
                : { ...amount, humanAmount: '' }
            )
          ),
        setReferenceAmountAddress,
        wethIsEth: false,
        wrapUnderlying: [true, false],
      } as unknown as UseAddLiquidityResponse

      return <AddLiquidityContext.Provider value={context}>{children}</AddLiquidityContext.Provider>
    }

    return renderHook(() => ({ ...useProportionalInputs(), ...useAddLiquidity() }), {
      wrapper: Provider,
    })
  }

  it('fills the missing token when pool state arrives after typing', () => {
    const { result, rerender } = renderInputs()

    act(() => result.current.handleProportionalHumanInputChange(gno, '5'))

    expect(result.current.humanAmountsIn).toMatchObject([
      { tokenAddress: gnoTokenAddress, humanAmount: '5' },
    ])

    poolStateWithBalances = mockPoolStateWithBalances(pool)
    rerender()

    expect(result.current.humanAmountsIn).toMatchObject([
      { tokenAddress: gnoTokenAddress, humanAmount: '5' },
      { tokenAddress: sDaiAddress, humanAmount: '681.631126139661118619' },
    ])
  })

  it('keeps the ready-before-typing path working', () => {
    poolStateWithBalances = mockPoolStateWithBalances(pool)
    const { result } = renderInputs()

    act(() => result.current.handleProportionalHumanInputChange(gno, '5'))

    expect(result.current.humanAmountsIn).toMatchObject([
      { tokenAddress: gnoTokenAddress, humanAmount: '5' },
      { tokenAddress: sDaiAddress, humanAmount: '681.631126139661118619' },
    ])
  })

  it('uses the latest edit made while pool state is pending', () => {
    const { result, rerender } = renderInputs()

    act(() => result.current.handleProportionalHumanInputChange(gno, '5'))
    act(() => result.current.handleProportionalHumanInputChange(gno, '6'))
    poolStateWithBalances = mockPoolStateWithBalances(pool)
    rerender()

    const expected = _calculateProportionalHumanAmountsIn({
      token: gno,
      humanAmount: '6',
      helpers,
      wethIsEth: false,
      wrapUnderlying: [true, false],
      poolStateWithBalances,
    })

    expect(result.current.humanAmountsIn).toMatchObject(expected)
  })

  it('uses the newly selected reference token while pool state is pending', () => {
    const { result, rerender } = renderInputs()

    act(() => result.current.handleProportionalHumanInputChange(gno, '5'))
    act(() => result.current.handleProportionalHumanInputChange(sDai, '50'))
    poolStateWithBalances = mockPoolStateWithBalances(pool)
    rerender()

    expect(result.current.referenceAmountAddress).toBe(sDaiAddress)

    expect(result.current.humanAmountsIn).toMatchObject([
      { tokenAddress: sDaiAddress, humanAmount: '50' },
      { tokenAddress: gnoTokenAddress, humanAmount: '0.366767288659253153' },
    ])
  })

  it('does not restore a cleared input after pool state arrives', () => {
    const { result, rerender } = renderInputs()

    act(() => result.current.handleProportionalHumanInputChange(gno, '5'))
    act(() => result.current.handleProportionalHumanInputChange(gno, '' as HumanAmount))
    poolStateWithBalances = mockPoolStateWithBalances(pool)
    rerender()

    expect(result.current.humanAmountsIn).toMatchObject([
      { tokenAddress: gnoTokenAddress, humanAmount: '' },
    ])
  })
})

// Mocks the pool state with balances that we get from usePoolStateWithBalancesQuery
function mockPoolStateWithBalances(pool: Pool): PoolStateWithBalances {
  return isBoosted(pool)
    ? getMockedBoostedPoolStateWithBalancesV3(pool)
    : getMockedPoolStateWithBalances(pool) // TODO: add tests cases for non boosted pools and fix this helper based on SDK implementation
}

function getMockedPoolStateWithBalances(pool: Pool): PoolStateWithBalances {
  return {
    id: pool.id as Address,
    address: pool.address as Address,
    type: pool.type,
    tokens: pool.poolTokens.map(t => ({
      index: t.index,
      address: t.address as Address,
      balance: t.balance as HumanAmount,
      decimals: t.decimals,
    })),
    totalShares: pool.dynamicData.totalShares as HumanAmount,
    protocolVersion: 3,
  }
}

function getMockedBoostedPoolStateWithBalancesV3(pool: Pool): PoolStateWithUnderlyingBalances {
  const sortedTokens = [...pool.poolTokens].sort((a, b) => a.index - b.index)
  return {
    ...helpers.poolState,
    tokens: sortedTokens.map(token => ({
      ...token,
      /* For the mock, we simply use the wrapped token balance for the underlying token balance
          but when using usePoolStateWithBalancesQuery, the SDK would calculate proper underlying balance
          by using previewRedeem to get the erc4626 unwrapRate
          Context:
          https://github.com/balancer/b-sdk/blob/3554d0cb2dee7450c29f014269778c750ddcdd26/src/entities/utils/getPoolStateWithBalancesV3.ts#L111
      */
      balance: bn(token.balance).toFixed() as HumanAmount,
      underlyingToken:
        token.underlyingToken === null
          ? null
          : {
              ...token.underlyingToken,
              // We use the same balance for the wrapped token balance above
              balance: bn(token.balance).toFixed() as HumanAmount,
            },
    })),
    totalShares: pool.dynamicData.totalShares as HumanAmount,
  } as PoolStateWithUnderlyingBalances
}

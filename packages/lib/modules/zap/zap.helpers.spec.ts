import { Address, encodeAbiParameters, erc20Abi, encodeEventTopics, Log, parseUnits } from 'viem'
import {
  addMinAmountsOut,
  computeSplit,
  getReceivedAmounts,
  subtractSlippage,
  toBatchRouterPath,
  toProportionalHumanAmountsIn,
} from './zap.helpers'

const user = '0x1111111111111111111111111111111111111111' as Address
const other = '0x2222222222222222222222222222222222222222' as Address
const tokenA = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' as Address
const tokenB = '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' as Address
const native = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee' as Address
const wrappedNative = '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2' as Address

describe('computeSplit', () => {
  it('splits by value when rates reflect prices (50/50 pool)', () => {
    // pool needs 1 A per 2000 B; 1 token in buys 0.0005 A or 1 B
    const split = computeSplit(parseUnits('1000', 6), [
      { proportionalAmount: 1, rate: 0.0005 },
      { proportionalAmount: 2000, rate: 1 },
    ])

    expect(split).toEqual([parseUnits('500', 6), parseUnits('500', 6)])
  })

  it('always sums to the full amount', () => {
    const amount = 1_000_000_000_000_000_007n

    const split = computeSplit(amount, [
      { proportionalAmount: 1, rate: 3 },
      { proportionalAmount: 1, rate: 7 },
      { proportionalAmount: 1, rate: 11 },
    ])

    expect(split.reduce((a, b) => a + b, 0n)).toBe(amount)
  })

  it('gives more token in to legs with worse rates', () => {
    const [cheap, expensive] = computeSplit(1000n, [
      { proportionalAmount: 1, rate: 1 },
      { proportionalAmount: 1, rate: 0.5 },
    ])

    expect(expensive! > cheap!).toBe(true)
  })

  it('throws when no leg has a valid weight', () => {
    expect(() => computeSplit(1000n, [{ proportionalAmount: 0, rate: 1 }])).toThrow()
  })
})

describe('toBatchRouterPath', () => {
  it('maps SOR path tokens/pools into batch router steps and replaces native token in', () => {
    const path = toBatchRouterPath(
      {
        inputAmountRaw: '1000',
        outputAmountRaw: '990',
        pools: [other, user],
        isBuffer: [false, true],
        protocolVersion: 3,
        tokens: [
          { address: native, decimals: 18 },
          { address: tokenA, decimals: 18 },
          { address: tokenB, decimals: 6 },
        ],
      },
      native,
      wrappedNative
    )

    expect(path).toEqual({
      tokenIn: wrappedNative,
      steps: [
        { pool: other, tokenOut: tokenA, isBuffer: false },
        { pool: user, tokenOut: tokenB, isBuffer: true },
      ],
      exactAmountIn: 1000n,
    })
  })

  it('rejects non v3 paths', () => {
    expect(() =>
      toBatchRouterPath(
        {
          inputAmountRaw: '1',
          outputAmountRaw: '1',
          pools: [other],
          isBuffer: [false],
          protocolVersion: 2,
          tokens: [
            { address: tokenA, decimals: 18 },
            { address: tokenB, decimals: 18 },
          ],
        },
        native,
        wrappedNative
      )
    ).toThrow()
  })
})

describe('slippage', () => {
  it('subtracts slippage percentage', () => {
    expect(subtractSlippage(10_000n, '0.5')).toBe(9_950n)
    expect(subtractSlippage(10_000n, 1)).toBe(9_900n)
  })

  it('adds min amounts out per path', () => {
    const paths = addMinAmountsOut(
      [{ tokenIn: tokenA, steps: [], exactAmountIn: 1n }],
      [1_000n],
      '1'
    )

    expect(paths[0]!.minAmountOut).toBe(990n)
  })
})

describe('getReceivedAmounts', () => {
  function transferLog(token: Address, from: Address, to: Address, value: bigint): Log {
    return {
      address: token,
      topics: encodeEventTopics({ abi: erc20Abi, eventName: 'Transfer', args: { from, to } }),
      data: encodeAbiParameters([{ type: 'uint256' }], [value]),
      blockHash: null,
      blockNumber: null,
      logIndex: null,
      transactionHash: null,
      transactionIndex: null,
      removed: false,
    } as unknown as Log
  }

  it('sums transfers to the user for the requested tokens only', () => {
    const received = getReceivedAmounts(
      [
        transferLog(tokenA, other, user, 5n),
        transferLog(tokenA, other, user, 7n),
        transferLog(tokenA, user, other, 100n), // outgoing
        transferLog(tokenB, other, other, 50n), // not to user
        transferLog(wrappedNative, other, user, 9n), // not requested
      ],
      user,
      [tokenA, tokenB]
    )

    expect(received).toEqual({ [tokenA]: 12n, [tokenB]: 0n })
  })
})

describe('toProportionalHumanAmountsIn', () => {
  it('puts the limiting token first', () => {
    const legs = [
      { tokenAddress: tokenA, symbol: 'A', decimals: 18, proportionalAmount: 1 },
      { tokenAddress: tokenB, symbol: 'B', decimals: 6, proportionalAmount: 2000 },
    ]

    // A: 1.0 / 1 = 1.0 ; B: 1990 / 2000 = 0.995 -> B is limiting
    const amounts = toProportionalHumanAmountsIn(legs, [parseUnits('1', 18), parseUnits('1990', 6)])

    expect(amounts).toEqual([
      { tokenAddress: tokenB, symbol: 'B', humanAmount: '1990' },
      { tokenAddress: tokenA, symbol: 'A', humanAmount: '1' },
    ])
  })
})

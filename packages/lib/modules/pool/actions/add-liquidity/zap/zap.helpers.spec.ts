import { PoolStateWithBalances, PoolStateWithUnderlyingBalances } from '@frontier-fi/sdk'
import { Address, encodeAbiParameters, encodeEventTopics, erc20Abi, Log, parseUnits } from 'viem'
import { describe, expect, it } from 'vitest'
import {
  calcZapSwapPriceImpact,
  computeSplit,
  extractProportionalBalances,
  getReceivedAmounts,
  getZapPriceImpactLevel,
  hasZapPriceImpactEscalated,
  subtractSlippage,
  toProportionalHumanAmountsIn,
} from './zap.helpers'

const user = '0x1111111111111111111111111111111111111111' as Address
const other = '0x2222222222222222222222222222222222222222' as Address
const tokenA = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' as Address
const tokenB = '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' as Address
const wrappedA = '0xcccccccccccccccccccccccccccccccccccccccc' as Address
const wrappedB = '0xdddddddddddddddddddddddddddddddddddddddd' as Address

describe('extractProportionalBalances', () => {
  it('reads full-precision balances for standard pools without low-unit truncation', () => {
    // Cheap meme token ($0.00001) paired with 8-decimal WBTC ($100,000): probing 1 unit of tokenA
    // would truncate WBTC to 0n, whereas reading pool balances preserves full precision.
    const poolState = {
      id: other,
      address: other,
      type: 'WEIGHTED',
      protocolVersion: 3,
      totalShares: '1000',
      tokens: [
        { address: tokenA, decimals: 18, balance: '5000000000', index: 0 },
        { address: tokenB, decimals: 8, balance: '0.5', index: 1 },
      ],
    } as PoolStateWithBalances

    const balances = extractProportionalBalances(
      [{ address: tokenA }, { address: tokenB }],
      poolState,
      [false, false]
    )

    expect(balances).toEqual([5_000_000_000, 0.5])
  })

  it('reads underlying balances for boosted ERC-4626 pools when wrapUnderlying is true', () => {
    const boostedPoolState = {
      id: other,
      address: other,
      type: 'STABLE',
      protocolVersion: 3,
      totalShares: '1000',
      tokens: [
        {
          address: wrappedA,
          decimals: 18,
          balance: '95',
          index: 0,
          underlyingToken: { address: tokenA, decimals: 18, balance: '100', index: 0 },
        },
        {
          address: wrappedB,
          decimals: 6,
          balance: '190',
          index: 1,
          underlyingToken: { address: tokenB, decimals: 6, balance: '200', index: 1 },
        },
      ],
    } as PoolStateWithUnderlyingBalances

    const balances = extractProportionalBalances(
      [{ address: tokenA }, { address: tokenB }],
      boostedPoolState,
      [true, true]
    )

    expect(balances).toEqual([100, 200])
  })
})

describe('computeSplit', () => {
  it('splits by value when rates reflect prices (50/50 pool)', () => {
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

  it('gives more tokenIn to legs with worse rates', () => {
    const [cheap, expensive] = computeSplit(1000n, [
      { proportionalAmount: 1, rate: 1 },
      { proportionalAmount: 1, rate: 0.5 },
    ])

    expect(expensive! > cheap!).toBe(true)
  })

  it('throws on zero amount, zero weights, or non-finite values', () => {
    expect(() => computeSplit(0n, [{ proportionalAmount: 1, rate: 1 }])).toThrow()
    expect(() => computeSplit(1000n, [{ proportionalAmount: 0, rate: 1 }])).toThrow()
    expect(() => computeSplit(1000n, [{ proportionalAmount: Infinity, rate: 1 }])).toThrow()
  })
})

describe('subtractSlippage', () => {
  it('subtracts slippage percentage accurately', () => {
    expect(subtractSlippage(10_000n, '0.5')).toBe(9_950n)
    expect(subtractSlippage(10_000n, 1)).toBe(9_900n)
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

  it('sums transfers to the user for requested tokens only', () => {
    const received = getReceivedAmounts(
      [
        transferLog(tokenA, other, user, 5n),
        transferLog(tokenA, other, user, 7n),
        transferLog(tokenA, user, other, 100n),
        transferLog(tokenB, other, other, 50n),
        transferLog(wrappedA, other, user, 9n),
      ],
      user,
      [tokenA, tokenB]
    )

    expect(received).toEqual({ [tokenA]: 12n, [tokenB]: 0n })
  })
})

describe('toProportionalHumanAmountsIn', () => {
  it('places the limiting token first and guards empty inputs', () => {
    expect(toProportionalHumanAmountsIn([], [])).toEqual([])

    const legs = [
      { tokenAddress: tokenA, symbol: 'A', decimals: 18, proportionalAmount: 1 },
      { tokenAddress: tokenB, symbol: 'B', decimals: 6, proportionalAmount: 2000 },
    ]

    const amounts = toProportionalHumanAmountsIn(legs, [parseUnits('1', 18), parseUnits('1990', 6)])

    expect(amounts).toEqual([
      { tokenAddress: tokenB, symbol: 'B', humanAmount: '1990' },
      { tokenAddress: tokenA, symbol: 'A', humanAmount: '1' },
    ])
  })
})

describe('calcZapSwapPriceImpact', () => {
  it('computes swap loss from expected amounts without counting slippage buffer', () => {
    const loss = calcZapSwapPriceImpact(
      [
        { tokenAddress: tokenA, decimals: 18, expectedAmountOutRaw: parseUnits('0.495', 18) },
        { tokenAddress: tokenB, decimals: 6, expectedAmountOutRaw: parseUnits('500', 6) },
      ],
      1000,
      addr => (addr === tokenA ? 1000 : 1)
    )

    // Expected out = $495 + $500 = $995 on $1000 in => 0.5% swap price impact & fees
    expect(loss).toBeCloseTo(0.005, 6)
  })

  it('returns undefined when any token is missing a USD price', () => {
    expect(
      calcZapSwapPriceImpact(
        [
          { tokenAddress: tokenA, decimals: 18, expectedAmountOutRaw: parseUnits('1', 18) },
          { tokenAddress: tokenB, decimals: 6, expectedAmountOutRaw: parseUnits('500', 6) },
        ],
        1000,
        addr => (addr === tokenA ? 1000 : 0)
      )
    ).toBeUndefined()
  })
})

describe('getZapPriceImpactLevel & hasZapPriceImpactEscalated', () => {
  it('maps undefined to unknown and numeric fractions to standard levels', () => {
    expect(getZapPriceImpactLevel(undefined)).toBe('unknown')
    expect(getZapPriceImpactLevel(Number.NaN)).toBe('unknown')
    expect(getZapPriceImpactLevel(0.005)).toBe('low')
    expect(getZapPriceImpactLevel(0.025)).toBe('medium')
    expect(getZapPriceImpactLevel(0.07)).toBe('high')
    expect(getZapPriceImpactLevel(0.15)).toBe('max')
  })

  it('flags escalations into stricter acceptance tiers while tolerating same-tier jitter', () => {
    expect(hasZapPriceImpactEscalated('low', 0.02)).toBe(false)
    expect(hasZapPriceImpactEscalated('low', 0.06)).toBe(true)
    expect(hasZapPriceImpactEscalated('medium', undefined)).toBe(true)
    expect(hasZapPriceImpactEscalated('high', 0.07)).toBe(false)
    expect(hasZapPriceImpactEscalated('high', 0.12)).toBe(true)
    expect(hasZapPriceImpactEscalated('high', undefined)).toBe(true)
    expect(hasZapPriceImpactEscalated('max', undefined)).toBe(false)
    expect(hasZapPriceImpactEscalated('unknown', 0.25)).toBe(false)
  })
})

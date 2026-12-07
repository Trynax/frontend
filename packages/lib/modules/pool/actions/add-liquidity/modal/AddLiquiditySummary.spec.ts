import { ChainId, Token, TokenAmount } from '@frontier-fi/sdk'
import { GqlChainValues } from '@repo/lib/shared/services/api/graphql-enums'
import { ApiToken } from '@repo/lib/modules/tokens/token.types'
import { describe, expect, it } from 'vitest'
import { getProportionalSimulatedAmountsIn } from './AddLiquiditySummary'

const WEETH = '0x04c0599ae5a44757c0af6f9ec3b93da8976c150a'
const CBETH = '0x2ae3f1ec7f1f5012cfeab0185bfc7aa3cf0dec22'
const WSTETH = '0xc1cba3fcea344f92d9239c08c0568f6f2f0ee452'
const WETH_BASE = '0x4200000000000000000000000000000000000006'
const NATIVE_ETH = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee'

const sdkAmountsIn = [
  TokenAmount.fromRawAmount(new Token(ChainId.BASE, WEETH, 18, 'weETH'), 419228007300638159n),
  TokenAmount.fromRawAmount(new Token(ChainId.BASE, CBETH, 18, 'cbETH'), 334780234150657710n),
  TokenAmount.fromRawAmount(new Token(ChainId.BASE, WSTETH, 18, 'wstETH'), 753700000000000000n),
  TokenAmount.fromRawAmount(new Token(ChainId.BASE, WETH_BASE, 18, 'WETH'), 193481124130648007n),
]

function makeToken(address: string, symbol: string): ApiToken {
  return { address, symbol, chain: GqlChainValues.Base, decimals: 18 } as ApiToken
}

describe('getProportionalSimulatedAmountsIn', () => {
  it('returns exact simulated amounts for 0% slippage and applies slippage for Max', () => {
    const tokens = [
      makeToken(WEETH.toUpperCase(), 'weETH'),
      makeToken(CBETH, 'cbETH'),
      makeToken(WSTETH, 'wstETH'),
      makeToken(WETH_BASE, 'WETH'),
    ]

    const zeroSlippage = getProportionalSimulatedAmountsIn({
      sdkAmountsIn,
      tokens,
      chain: GqlChainValues.Base,
      wethIsEth: false,
      slippage: '0.5',
      slippageOption: 'zero',
    })

    expect(zeroSlippage.map(a => a.humanAmount)).toEqual([
      '0.419228007300638159',
      '0.33478023415065771',
      '0.7537',
      '0.193481124130648007',
    ])

    const maxSlippage = getProportionalSimulatedAmountsIn({
      sdkAmountsIn,
      tokens,
      chain: GqlChainValues.Base,
      wethIsEth: false,
      slippage: '0.5',
      slippageOption: 'max',
    })

    // 0.7537 * 1.005 = 0.7574685 (matches SDK Slippage.applyTo used in buildCall)
    expect(maxSlippage[2]?.humanAmount).toBe('0.7574685')
    expect(maxSlippage.map(a => a.symbol)).toEqual(['weETH', 'cbETH', 'wstETH', 'WETH'])
  })

  it('maps wrapped native token from SDK simulation onto native ETH when wethIsEth is true', () => {
    const tokens = [makeToken(WEETH, 'weETH'), makeToken(NATIVE_ETH, 'ETH')]

    const result = getProportionalSimulatedAmountsIn({
      sdkAmountsIn,
      tokens,
      chain: GqlChainValues.Base,
      wethIsEth: true,
      slippage: '0.5',
      slippageOption: 'zero',
    })

    expect(result).toEqual([
      { tokenAddress: WEETH, humanAmount: '0.419228007300638159', symbol: 'weETH' },
      { tokenAddress: NATIVE_ETH, humanAmount: '0.193481124130648007', symbol: 'ETH' },
    ])
  })
})

import {
  getGqlChain,
  getNativeAssetAddress,
  getWrappedNativeAssetAddress,
} from '@repo/lib/config/app.config'
import { Permit2Helper, PublicWalletClient } from '@frontier-fi/sdk'
import { Address } from 'viem'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getMaxAmountForPermit2 } from './permit2.helpers'
import { signPermit2Initialization } from './signPermit2Initialization'

const ACCOUNT = '0x3B7D260597A3e3f90274563a9e481618C6B951Eb' as Address
const USDC = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48' as Address
const GHO = '0x40d16fc0246ad3160ccc09b8d0d3a2cd28ae6c2f' as Address
const WETH = getWrappedNativeAssetAddress(getGqlChain(1))
const ETH = getNativeAssetAddress(getGqlChain(1))

describe('signPermit2Initialization', () => {
  const sdkClient = {} as PublicWalletClient

  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('maximizes Permit2 amounts to MaxUint159, sets 24h expirations, and filters zero/native/wethIsEth tokens', async () => {
    const signSpy = vi.spyOn(Permit2Helper, 'signInitPoolApproval').mockResolvedValueOnce({
      signature: '0x1234',
      batch: { details: [], spender: ACCOUNT, sigDeadline: 0n },
    })

    await signPermit2Initialization({
      sdkClient,
      account: ACCOUNT,
      initPoolInput: {
        chainId: 1,
        minBptAmountOut: 0n,
        wethIsEth: true,
        amountsIn: [
          { address: USDC, decimals: 6, rawAmount: 10_000_000n },
          { address: GHO, decimals: 18, rawAmount: 0n },
          { address: WETH, decimals: 18, rawAmount: 1_000_000_000_000_000_000n },
          { address: ETH, decimals: 18, rawAmount: 1_000_000_000_000_000_000n },
        ],
      },
    })

    expect(signSpy).toHaveBeenCalledTimes(1)
    const callArg = signSpy.mock.calls[0]?.[0]

    expect(callArg?.amountsIn).toEqual([
      { address: USDC, decimals: 6, rawAmount: getMaxAmountForPermit2(10_000_000n) },
    ])

    expect(callArg?.expirations).toHaveLength(1)

    const nowInSecs = Math.floor(Date.now() / 1000)
    expect(callArg?.expirations?.[0]).toBeGreaterThan(nowInSecs + 23 * 3600)
    expect(callArg?.expirations?.[0]).toBeLessThanOrEqual(nowInSecs + 25 * 3600)
    // Leave nonces omitted so Permit2Helper always fetches fresh on-chain nonces
    expect(callArg?.nonces).toBeUndefined()
  })
})

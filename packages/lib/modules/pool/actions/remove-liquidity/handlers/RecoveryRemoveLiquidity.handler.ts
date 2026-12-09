import {
  Address,
  Hex,
  HumanAmount,
  InputAmount,
  RemoveLiquidity,
  RemoveLiquidityKind,
  RemoveLiquidityRecoveryInput,
  Slippage,
} from '@frontier-fi/sdk'
import { Pool } from '../../../pool.types'
import {
  QueryRemoveLiquidityInput,
  SdkBuildRemoveLiquidityInput,
  SdkQueryRemoveLiquidityOutput,
} from '../remove-liquidity.types'
import { TransactionConfig } from '@repo/lib/modules/web3/contracts/contract.types'
import { BPT_DECIMALS } from '../../../pool.constants'
import { getSender, LiquidityActionHelpers } from '../../LiquidityActionHelpers'
import { getRpcUrl, withSdkRpcFallback } from '@repo/lib/modules/web3/transports'
import { parseAmount } from '@repo/lib/shared/utils/numbers'

/*
 A recovery exit is just a Proportional one but with Recovery kind
 but we explicitly avoid using inheritance so that both handlers are independent and clearer to understand
*/
export class RecoveryRemoveLiquidityHandler {
  helpers: LiquidityActionHelpers

  constructor(pool: Pool) {
    this.helpers = new LiquidityActionHelpers(pool)
  }

  public async getPriceImpact(): Promise<number> {
    // Recovery is a custom type of proportional remove liquidity so it does not have price impact
    return 0
  }

  public async simulate({
    humanBptIn: bptIn,
    userAddress,
  }: QueryRemoveLiquidityInput): Promise<SdkQueryRemoveLiquidityOutput> {
    const removeLiquidity = new RemoveLiquidity()

    const sdkQueryOutput = await withSdkRpcFallback(this.helpers.chainId, rpcUrl =>
      removeLiquidity.query(
        this.constructSdkInput(bptIn, userAddress, rpcUrl),
        this.helpers.poolState
      )
    )

    return { amountsOut: sdkQueryOutput.amountsOut.filter(a => a.amount > 0n), sdkQueryOutput }
  }

  public async buildCallData({
    account,
    slippagePercent,
    queryOutput,
    permit,
  }: SdkBuildRemoveLiquidityInput): Promise<TransactionConfig> {
    const removeLiquidity = new RemoveLiquidity()

    const buildCallParams = {
      ...queryOutput.sdkQueryOutput,
      slippage: Slippage.fromPercentage(`${Number(slippagePercent)}`),
      wethIsEth: false, // assuming we don't want to withdraw the native asset over the wrapped native asset for now.
      protocolVersion: 3 as const,
      userData: '0x' as Hex,
    }

    const { callData, to, value } = permit
      ? removeLiquidity.buildCallWithPermit(buildCallParams, permit)
      : removeLiquidity.buildCall(buildCallParams)

    return {
      account,
      chainId: this.helpers.chainId,
      data: callData,
      to,
      value,
    }
  }

  /**
   * PRIVATE METHODS
   */
  protected constructSdkInput(
    humanBptIn: HumanAmount,
    userAddress: Address,
    rpcUrl = getRpcUrl(this.helpers.chainId)
  ): RemoveLiquidityRecoveryInput {
    const bptIn: InputAmount = {
      rawAmount: parseAmount(humanBptIn, 18),
      decimals: BPT_DECIMALS,
      address: this.helpers.pool.address as Address,
    }

    return {
      chainId: this.helpers.chainId,
      rpcUrl,
      bptIn,
      kind: RemoveLiquidityKind.Recovery,
      sender: getSender(userAddress),
    }
  }
}

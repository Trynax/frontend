import {
  AddLiquidity,
  AddLiquidityKind,
  AddLiquidityProportionalInput,
  AddLiquidityV3BuildCallInput,
  Address,
  InputAmount,
} from '@frontier-fi/sdk'
import { HumanTokenAmountWithSymbol } from '@repo/lib/modules/tokens/token.types'
import { TransactionConfig } from '@repo/lib/modules/web3/contracts/contract.types'
import { getRpcUrl, withSdkRpcFallback } from '@repo/lib/modules/web3/transports'
import { bn } from '@repo/lib/shared/utils/numbers'
import { Pool } from '../../../pool.types'
import { getSender, LiquidityActionHelpers } from '../../LiquidityActionHelpers'
import { SdkBuildAddLiquidityInput, SdkQueryAddLiquidityOutput } from '../add-liquidity.types'
import { AddLiquidityHandler } from './AddLiquidity.handler'
import { constructBaseBuildCallInput } from './add-liquidity.utils'

export class ProportionalAddLiquidityHandlerV3 implements AddLiquidityHandler {
  protected helpers: LiquidityActionHelpers

  constructor(pool: Pool) {
    this.helpers = new LiquidityActionHelpers(pool)
  }

  public async getPriceImpact(): Promise<number> {
    return 0 // Proportional joins don't have price impact
  }

  public async simulate(
    humanAmountsIn: HumanTokenAmountWithSymbol[],
    userAddress: Address,
    _referenceAmountAddress?: Address,
    slippage?: number
  ): Promise<SdkQueryAddLiquidityOutput> {
    const referenceAmount = this.helpers.toSdkInputAmounts(humanAmountsIn)[0]!

    // Apply slippage tolerance to the reference amount by reducing the raw amount
    referenceAmount.rawAmount = BigInt(
      bn(bn(referenceAmount.rawAmount).times(100 - (slippage || 0)))
        .div(100)
        .toFixed(0)
    )

    const addLiquidity = new AddLiquidity()

    const sdkQueryOutput = await withSdkRpcFallback(this.helpers.chainId, rpcUrl =>
      addLiquidity.query(
        this.constructSdkInput(referenceAmount, userAddress, rpcUrl),
        this.helpers.poolState
      )
    )

    return { bptOut: sdkQueryOutput.bptOut, to: sdkQueryOutput.to, sdkQueryOutput }
  }

  public async buildCallData({
    humanAmountsIn,
    slippagePercent,
    queryOutput,
    account,
    permit2,
  }: SdkBuildAddLiquidityInput): Promise<TransactionConfig> {
    const addLiquidity = new AddLiquidity()

    const buildCallParams: AddLiquidityV3BuildCallInput = {
      ...constructBaseBuildCallInput({
        humanAmountsIn,
        sdkQueryOutput: queryOutput.sdkQueryOutput,
        slippagePercent: slippagePercent,
        pool: this.helpers.pool,
      }),
      userData: '0x',
    }

    const { callData, to, value } = permit2
      ? addLiquidity.buildCallWithPermit2(buildCallParams, permit2)
      : addLiquidity.buildCall(buildCallParams)

    return {
      account,
      chainId: this.helpers.chainId,
      data: callData,
      to,
      value,
    }
  }

  private constructSdkInput(
    referenceAmount: InputAmount,
    userAddress: Address,
    rpcUrl = getRpcUrl(this.helpers.chainId)
  ): AddLiquidityProportionalInput {
    return {
      chainId: this.helpers.chainId,
      rpcUrl,
      referenceAmount,
      kind: AddLiquidityKind.Proportional,
      sender: getSender(userAddress),
    }
  }
}

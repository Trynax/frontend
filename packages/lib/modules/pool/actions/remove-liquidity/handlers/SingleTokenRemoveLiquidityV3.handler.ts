import {
  HumanAmount,
  InputAmount,
  PriceImpact,
  PriceImpactAmount,
  RemoveLiquidity,
  RemoveLiquidityKind,
  RemoveLiquiditySingleTokenExactInInput,
  RemoveLiquidityV3BuildCallInput,
  Slippage,
} from '@frontier-fi/sdk'
import { TransactionConfig } from '@repo/lib/modules/web3/contracts/contract.types'
import { getRpcUrl, withSdkRpcFallback } from '@repo/lib/modules/web3/transports'
import { parseAmount } from '@repo/lib/shared/utils/numbers'
import { Address } from 'viem'
import { BPT_DECIMALS } from '../../../pool.constants'
import { Pool } from '../../../pool.types'
import { getSender, isEmptyHumanAmount, LiquidityActionHelpers } from '../../LiquidityActionHelpers'
import {
  QueryRemoveLiquidityInput,
  SdkBuildRemoveLiquidityInput,
  SdkQueryRemoveLiquidityOutput,
} from '../remove-liquidity.types'
import { RemoveLiquidityHandler } from './RemoveLiquidity.handler'

export class SingleTokenRemoveLiquidityV3Handler implements RemoveLiquidityHandler {
  protected helpers: LiquidityActionHelpers

  constructor(pool: Pool) {
    this.helpers = new LiquidityActionHelpers(pool)
  }

  public async simulate({
    humanBptIn,
    tokenOut,
    userAddress,
  }: QueryRemoveLiquidityInput): Promise<SdkQueryRemoveLiquidityOutput> {
    const removeLiquidity = new RemoveLiquidity()

    const sdkQueryOutput = await withSdkRpcFallback(this.helpers.chainId, rpcUrl =>
      removeLiquidity.query(
        this.constructSdkInput(humanBptIn, tokenOut, userAddress, rpcUrl),
        this.helpers.poolState
      )
    )

    return { amountsOut: sdkQueryOutput.amountsOut, sdkQueryOutput }
  }

  public async getPriceImpact({
    humanBptIn,
    tokenOut,
  }: QueryRemoveLiquidityInput): Promise<number> {
    if (!tokenOut) {
      throw new Error('TokenOut should never be undefined in Single Token remove liquidity')
    }

    if (isEmptyHumanAmount(humanBptIn) || !tokenOut) {
      // Avoid price impact calculation
      return 0
    }

    const priceImpactABA: PriceImpactAmount = await withSdkRpcFallback(
      this.helpers.chainId,
      rpcUrl =>
        PriceImpact.removeLiquidity(
          this.constructSdkInput(humanBptIn, tokenOut, undefined, rpcUrl),
          this.helpers.poolState
        )
    )

    return priceImpactABA.decimal
  }

  public async buildCallData({
    account,
    slippagePercent,
    queryOutput,
    wethIsEth,
    permit,
  }: SdkBuildRemoveLiquidityInput): Promise<TransactionConfig> {
    const removeLiquidity = new RemoveLiquidity()

    const v3BuildCallParams: RemoveLiquidityV3BuildCallInput = {
      ...queryOutput.sdkQueryOutput,
      slippage: Slippage.fromPercentage(`${Number(slippagePercent)}`),
      wethIsEth,
      userData: '0x',
    }

    const { callData, to, value } = permit
      ? removeLiquidity.buildCallWithPermit(v3BuildCallParams, permit)
      : removeLiquidity.buildCall(v3BuildCallParams)

    return {
      account,
      chainId: this.helpers.chainId,
      data: callData,
      to,
      value,
    }
  }

  private constructSdkInput(
    humanBptIn: HumanAmount,
    tokenOut: Address,
    userAddress?: Address,
    rpcUrl = getRpcUrl(this.helpers.chainId)
  ): RemoveLiquiditySingleTokenExactInInput {
    const bptInInputAmount: InputAmount = {
      rawAmount: parseAmount(humanBptIn, 18),
      decimals: BPT_DECIMALS,
      address: this.helpers.pool.address as Address,
    }

    return {
      chainId: this.helpers.chainId,
      rpcUrl,
      bptIn: bptInInputAmount,
      kind: RemoveLiquidityKind.SingleTokenExactIn,
      tokenOut,
      sender: getSender(userAddress),
    }
  }
}

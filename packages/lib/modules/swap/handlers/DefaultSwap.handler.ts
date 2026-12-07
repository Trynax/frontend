import { ApolloClient } from '@apollo/client'
import { Path, Slippage, Swap, SwapKind, TokenAmount } from '@frontier-fi/sdk'
import { getChainId } from '@repo/lib/config/app.config'
import {
  GqlSorSwapType,
  SorGetSwapPathsDocument,
} from '@repo/lib/shared/services/api/generated/graphql'
import { GqlSorSwapTypeValues } from '@repo/lib/shared/services/api/graphql-enums'
import {
  ensureError,
  isFailedToFetchApolloError,
  swapApolloNetworkErrorMessage,
} from '@repo/lib/shared/utils/errors'
import { bn } from '@repo/lib/shared/utils/numbers'
import { getDefaultDeadlineSeconds } from '@repo/lib/shared/utils/time'
import { formatUnits } from 'viem'
import { ProtocolVersion } from '../../pool/pool.types'
import { TransactionConfig } from '../../web3/contracts/contract.types'
import { withSdkRpcFallback } from '../../web3/transports'
import { SdkBuildSwapInputs, SdkSimulateSwapResponse, SimulateSwapInputs } from '../swap.types'
import { SwapHandler } from './Swap.handler'

export class DefaultSwapHandler implements SwapHandler {
  name = 'DefaultSwapHandler'

  constructor(public apolloClient: ApolloClient) {}

  async simulate({ ...variables }: SimulateSwapInputs): Promise<SdkSimulateSwapResponse> {
    const { data } = await this.apolloClient
      .query({
        query: SorGetSwapPathsDocument,
        variables: { ...variables },
        fetchPolicy: 'no-cache',
      })
      .catch(e => {
        const error = ensureError(e)

        if (isFailedToFetchApolloError(error)) {
          throw new Error(swapApolloNetworkErrorMessage, { cause: error })
        }

        throw error
      })

    const hopCount: number = data?.swaps.routes[0]?.hops?.length || 0

    const paths = data?.swaps.paths.map(
      path =>
        ({
          ...path,
          inputAmountRaw: BigInt(path.inputAmountRaw),
          outputAmountRaw: BigInt(path.outputAmountRaw),
        }) as Path
    )

    return this.runSimulation({
      protocolVersion: data?.swaps.protocolVersion as ProtocolVersion,
      paths: paths || [],
      hopCount,
      swapInputs: variables,
    })
  }

  build({
    simulateResponse: { swap, queryOutput },
    slippagePercent,
    account,
    selectedChain,
    wethIsEth,
    isSafeAccount,
    permit2,
  }: SdkBuildSwapInputs): TransactionConfig {
    const buildCallParams = {
      slippage: Slippage.fromPercentage(slippagePercent as `${number}`),
      deadline: getDefaultDeadlineSeconds(isSafeAccount),
      wethIsEth,
      queryOutput,
    }

    const tx = permit2
      ? swap.buildCallWithPermit2(buildCallParams, permit2)
      : swap.buildCall(buildCallParams)

    return {
      account,
      chainId: getChainId(selectedChain),
      data: tx.callData,
      value: tx.value,
      to: tx.to,
    }
  }

  protected async runSimulation({
    protocolVersion,
    swapInputs,
    paths,
    hopCount,
  }: {
    protocolVersion: ProtocolVersion
    swapInputs: SimulateSwapInputs
    paths: Path[]
    hopCount: number
  }): Promise<SdkSimulateSwapResponse> {
    const { chain, swapType, swapAmount } = swapInputs

    // Get accurate return amount with onchain call
    const chainId = getChainId(chain)

    const swap = new Swap({
      chainId,
      paths,
      swapKind: this.swapTypeToKind(swapType),
    })

    const queryOutput = await withSdkRpcFallback(chainId, rpcUrl => swap.query(rpcUrl))
    let onchainReturnAmount: TokenAmount

    if (queryOutput.swapKind === SwapKind.GivenIn) {
      onchainReturnAmount = queryOutput.expectedAmountOut
    } else {
      onchainReturnAmount = queryOutput.expectedAmountIn
    }

    // Format return amount to human readable
    const returnAmount = formatUnits(onchainReturnAmount.amount, onchainReturnAmount.token.decimals)

    if (!queryOutput.to) throw new Error('No router found in swap query output')

    return {
      protocolVersion,
      hopCount,
      swapType,
      returnAmount,
      swap,
      queryOutput,
      effectivePrice: bn(swapAmount).div(returnAmount).toString(),
      effectivePriceReversed: bn(returnAmount).div(swapAmount).toString(),
      router: queryOutput.to,
      paths,
    }
  }

  protected swapTypeToKind(swapType: GqlSorSwapType): SwapKind {
    switch (swapType) {
      case GqlSorSwapTypeValues.ExactIn:
        return SwapKind.GivenIn
      case GqlSorSwapTypeValues.ExactOut:
        return SwapKind.GivenOut
      default:
        throw new Error('Invalid swap type')
    }
  }
}

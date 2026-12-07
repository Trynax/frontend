import { HumanAmount, Slippage, TokenAmount } from '@frontier-fi/sdk'
import { Address, formatUnits } from 'viem'
import { MobileStepTracker } from '@repo/lib/modules/transactions/transaction-steps/step-tracker/MobileStepTracker'
import { useBreakpoints } from '@repo/lib/shared/hooks/useBreakpoints'
import { Box, Divider, Card, VStack } from '@chakra-ui/react'
import { usePool } from '../../../PoolProvider'
import { PoolActionsPriceImpactDetails } from '../../PoolActionsPriceImpactDetails'
import { useAddLiquidity } from '../AddLiquidityProvider'
import { QuoteBptOut, ReceiptBptOut } from './BptOut'
import { TokenRowGroup } from '@repo/lib/modules/tokens/TokenRow/TokenRowGroup'
import { ApiToken, HumanTokenAmountWithSymbol } from '@repo/lib/modules/tokens/token.types'
import { useUserAccount } from '@repo/lib/modules/web3/UserAccountProvider'
import { AddLiquidityReceiptResult } from '@repo/lib/modules/transactions/transaction-steps/receipts/receipt.hooks'
import { BalAlert } from '@repo/lib/shared/components/alerts/BalAlert'
import { StakingOptions } from './StakingOptions'
import { GasCostSummaryCard } from '@repo/lib/modules/transactions/transaction-steps/GasCostSummaryCard'

import { CardPopAnim } from '@repo/lib/shared/components/animations/CardPopAnim'
import { useMemo, useState } from 'react'
import { AnimateHeightChange } from '@repo/lib/shared/components/animations/AnimateHeightChange'
import {
  PROPORTIONAL_ADD_DESCRIPTION,
  SlippageOptions,
  SlippageSelector,
} from '../../SlippageSelector'
import { bn, isZero } from '@repo/lib/shared/utils/numbers'
import { getCanStake } from '../../stake.helpers'
import { isNativeAsset, isWrappedNativeAsset } from '@repo/lib/modules/tokens/token.helpers'
import { isSameAddress } from '@repo/lib/shared/utils/addresses'
import { useTotalUsdValue } from '@repo/lib/modules/tokens/useTotalUsdValue'
import type { GqlChain } from '@repo/lib/shared/services/api/generated/graphql'
import { SdkQueryAddLiquidityOutput } from '../add-liquidity.types'

export function getProportionalSimulatedAmountsIn({
  sdkAmountsIn,
  tokens,
  chain,
  wethIsEth,
  slippage,
  slippageOption,
}: {
  sdkAmountsIn: TokenAmount[]
  tokens: ApiToken[]
  chain: GqlChain
  wethIsEth: boolean
  slippage: string
  slippageOption: SlippageOptions
}): HumanTokenAmountWithSymbol[] {
  const slippagePercent = Slippage.fromPercentage(`${Number(slippage || 0)}`)

  return tokens.flatMap<HumanTokenAmountWithSymbol>(token => {
    const tokenAddress = token.address as Address

    const matched = sdkAmountsIn.find(amountIn => {
      if (wethIsEth && isNativeAsset(tokenAddress, chain)) {
        return isWrappedNativeAsset(amountIn.token.address, chain)
      }

      return isSameAddress(amountIn.token.address, tokenAddress)
    })

    if (!matched) return []

    const rawAmount =
      slippageOption === 'max' ? slippagePercent.applyTo(matched.amount) : matched.amount

    return [
      {
        tokenAddress,
        humanAmount: formatUnits(rawAmount, matched.token.decimals) as HumanAmount,
        symbol: token.symbol,
      },
    ]
  })
}

export function AddLiquiditySummary({
  isLoading: isLoadingReceipt,
  error,
  sentTokens,
  receivedBptUnits,
}: AddLiquidityReceiptResult) {
  const {
    totalUSDValue,
    simulationQuery,
    transactionSteps,
    humanAmountsIn,
    hasQuoteContext,
    tokens,
    validTokens,
    wethIsEth,
    addLiquidityTxHash,
    addLiquidityTxSuccess,
    slippage,
    wantsProportional,
    wantsUnbalanced,
  } = useAddLiquidity()

  const { pool } = usePool()
  const { isMobile } = useBreakpoints()
  const { userAddress, isLoading: isUserAddressLoading } = useUserAccount()
  const { usdValueFor } = useTotalUsdValue(validTokens)

  // Order amountsIn like the form inputs which uses the tokens array.
  const [slippageOption, setSlippageOption] = useState<SlippageOptions>('max')
  const selectedSlippage = slippageOption === 'zero' ? Number(slippage || 0) / 100 : 0

  const sdkAmountsIn = (simulationQuery.data as SdkQueryAddLiquidityOutput | undefined)
    ?.sdkQueryOutput?.amountsIn

  const simulatedMaxAmountsIn = useMemo(() => {
    if (!wantsProportional || !sdkAmountsIn?.length) return undefined

    const amounts = getProportionalSimulatedAmountsIn({
      sdkAmountsIn,
      tokens,
      chain: pool.chain,
      wethIsEth,
      slippage,
      slippageOption: 'max',
    })

    return amounts.length > 0 ? amounts : undefined
  }, [wantsProportional, sdkAmountsIn, tokens, pool.chain, wethIsEth, slippage])

  const amountsIn = useMemo(() => {
    if (wantsUnbalanced) {
      // For unbalanced add, show the non-empty arbitrary token amounts directly
      return humanAmountsIn
        .filter(amount => amount.humanAmount && !isZero(amount.humanAmount))
        .map(amount => ({
          ...amount,
          humanAmount: bn(amount.humanAmount || 0)
            .times(1 - selectedSlippage)
            .toString(),
        })) as HumanTokenAmountWithSymbol[]
    }

    if (simulatedMaxAmountsIn) {
      return slippageOption === 'max'
        ? simulatedMaxAmountsIn
        : getProportionalSimulatedAmountsIn({
            sdkAmountsIn: sdkAmountsIn!,
            tokens,
            chain: pool.chain,
            wethIsEth,
            slippage,
            slippageOption: 'zero',
          })
    }

    return tokens
      .map(token =>
        humanAmountsIn.find(amount =>
          isSameAddress(amount.tokenAddress, (token?.address || '') as Address)
        )
      )
      .filter(Boolean)
      .map(amount => ({
        ...amount,
        humanAmount: bn(amount?.humanAmount || 0)
          .times(1 - selectedSlippage)
          .toString(),
      })) as HumanTokenAmountWithSymbol[]
  }, [
    humanAmountsIn,
    tokens,
    wantsUnbalanced,
    simulatedMaxAmountsIn,
    sdkAmountsIn,
    pool.chain,
    wethIsEth,
    slippage,
    slippageOption,
    selectedSlippage,
  ])

  const summaryTotalUSDValue = simulatedMaxAmountsIn
    ? usdValueFor(simulatedMaxAmountsIn)
    : totalUSDValue

  const shouldShowErrors = hasQuoteContext ? addLiquidityTxSuccess : addLiquidityTxHash
  const shouldShowReceipt = addLiquidityTxHash && !isLoadingReceipt && sentTokens.length > 0

  const isLoadingTokens = useMemo(() => {
    if (hasQuoteContext) return shouldShowReceipt && isLoadingReceipt
    return isLoadingReceipt
  }, [hasQuoteContext, isLoadingReceipt, shouldShowReceipt])

  if (!isUserAddressLoading && !userAddress) {
    return <BalAlert content="User is not connected" status="warning" />
  }

  if (shouldShowErrors && error) {
    return <BalAlert content="We were unable to find this transaction hash" status="warning" />
  }

  if (shouldShowErrors && !isLoadingReceipt && !sentTokens.length) {
    return (
      <BalAlert
        content="We were unable to find logs for this transaction hash and the connected account"
        status="warning"
      />
    )
  }

  const addingInputTokenLabel =
    wantsProportional || wantsUnbalanced ? "You're adding at most:" : "You're adding (exactly)"

  const calculateSlippage = (value: SlippageOptions) => {
    setSlippageOption(value)
  }

  return (
    <AnimateHeightChange spacing="ms">
      {isMobile && hasQuoteContext && (
        <MobileStepTracker chain={pool.chain} transactionSteps={transactionSteps} />
      )}

      <Card p="ms" variant="modalSubSection">
        <TokenRowGroup
          amounts={shouldShowReceipt ? sentTokens : amountsIn}
          chain={pool.chain}
          isLoading={isLoadingTokens}
          label={shouldShowReceipt || !hasQuoteContext ? 'You added' : addingInputTokenLabel}
          rightElement={
            wantsProportional && (
              <SlippageSelector
                description={PROPORTIONAL_ADD_DESCRIPTION}
                onChange={calculateSlippage}
                selectedIndex={1}
                title="Slippage Simulation: ‘Proportional’ Add"
              />
            )
          }
          tokens={tokens}
          totalUSDValue={hasQuoteContext ? summaryTotalUSDValue : undefined}
        />
      </Card>

      <Card p="ms" variant="modalSubSection">
        {shouldShowReceipt ? (
          <ReceiptBptOut actualBptOut={receivedBptUnits} isLoading={isLoadingReceipt} />
        ) : (
          <QuoteBptOut isLoading={isLoadingTokens} />
        )}
      </Card>

      {shouldShowReceipt ? (
        <>
          <GasCostSummaryCard chain={pool.chain} transactionSteps={transactionSteps.steps} />
          <CardPopAnim key="staking-options">
            {Boolean((pool as { staking?: unknown }).staking) && getCanStake(pool) && (
              <Box pt="sm">
                <Divider mb="md" />
                <StakingOptions />
              </Box>
            )}
          </CardPopAnim>
        </>
      ) : hasQuoteContext ? (
        <CardPopAnim key="price-impact-details">
          <Card p="ms" variant="modalSubSection">
            <VStack align="start" spacing="sm">
              <PoolActionsPriceImpactDetails
                bptAmount={simulationQuery.data?.bptOut.amount}
                isAddLiquidity
                isSummary
                slippage={slippage}
                totalUSDValue={summaryTotalUSDValue}
              />
            </VStack>
          </Card>
        </CardPopAnim>
      ) : null}
    </AnimateHeightChange>
  )
}

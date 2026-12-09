'use client'

import {
  Box,
  Card,
  Divider,
  HStack,
  Link,
  Modal,
  ModalBody,
  ModalCloseButton,
  ModalContent,
  ModalOverlay,
  ModalProps,
  Skeleton,
  Text,
  Tooltip,
  VStack,
} from '@chakra-ui/react'
import { usePoolRedirect } from '@repo/lib/modules/pool/pool.hooks'
import { usePool } from '@repo/lib/modules/pool/PoolProvider'
import { ProtocolVersion } from '@repo/lib/modules/pool/pool.types'
import { usePriceImpact } from '@repo/lib/modules/price-impact/PriceImpactProvider'
import { getPriceImpactColor } from '@repo/lib/modules/price-impact/price-impact.utils'
import { TokenIcon } from '@repo/lib/modules/tokens/TokenIcon'
import { ApiOrCustomToken } from '@repo/lib/modules/tokens/token.types'
import { useTokens } from '@repo/lib/modules/tokens/TokensProvider'
import { useUserSettings } from '@repo/lib/modules/user/settings/UserSettingsProvider'
import { useAddLiquidityReceipt } from '@repo/lib/modules/transactions/transaction-steps/receipts/receipt.hooks'
import { DesktopStepTracker } from '@repo/lib/modules/transactions/transaction-steps/step-tracker/DesktopStepTracker'
import { MobileStepTracker } from '@repo/lib/modules/transactions/transaction-steps/step-tracker/MobileStepTracker'
import { getStylesForModalContentWithStepTracker } from '@repo/lib/modules/transactions/transaction-steps/step-tracker/step-tracker.utils'
import { DisabledTransactionButton } from '@repo/lib/modules/transactions/transaction-steps/TransactionStepButton'
import { useOnUserAccountChanged } from '@repo/lib/modules/web3/useOnUserAccountChanged'
import { useUserAccount } from '@repo/lib/modules/web3/UserAccountProvider'
import { BalAlert } from '@repo/lib/shared/components/alerts/BalAlert'
import { BalAlertContent } from '@repo/lib/shared/components/alerts/BalAlertContent'
import { AnimateHeightChange } from '@repo/lib/shared/components/animations/AnimateHeightChange'
import { ActionModalFooter } from '@repo/lib/shared/components/modals/ActionModalFooter'
import { SuccessOverlay } from '@repo/lib/shared/components/modals/SuccessOverlay'
import { TransactionModalHeader } from '@repo/lib/shared/components/modals/TransactionModalHeader'
import { useBreakpoints } from '@repo/lib/shared/hooks/useBreakpoints'
import { useCurrency } from '@repo/lib/shared/hooks/useCurrency'
import { getBlockExplorerTxUrl } from '@repo/lib/shared/utils/blockExplorer'
import { fNum } from '@repo/lib/shared/utils/numbers'
import { ExternalLink } from 'lucide-react'
import { RefObject, useEffect, useRef, useState } from 'react'
import { formatUnits } from 'viem'
import { UseZapResponse, ZAP_QUOTE_REFRESH_MS } from './useZap'
import {
  formatZapValueDelta,
  getZapBptValueDeltaColor,
  getZapPriceImpactLevel,
  hasZapPriceImpactEscalated,
} from './zap.helpers'

type Props = {
  isOpen: boolean
  onClose: () => void
  finalFocusRef?: RefObject<HTMLElement | null>
  tokenIn?: ApiOrCustomToken
  humanAmountIn: string
  zap: UseZapResponse
}

function useSecondsToRefresh(updatedAt: number, isActive: boolean) {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (!isActive) return
    const interval = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(interval)
  }, [isActive])

  if (!updatedAt) return Math.ceil(ZAP_QUOTE_REFRESH_MS / 1000)
  const remainingMs = Math.min(ZAP_QUOTE_REFRESH_MS, updatedAt + ZAP_QUOTE_REFRESH_MS - now)
  return Math.max(0, Math.ceil(remainingMs / 1000))
}

export function ZapModal({
  isOpen,
  onClose,
  finalFocusRef,
  tokenIn,
  humanAmountIn,
  zap,
  ...rest
}: Props & Omit<ModalProps, 'children'>) {
  const { isDesktop, isMobile } = useBreakpoints()
  const { pool, chain } = usePool()
  const { userAddress } = useUserAccount()
  const { redirectToPoolPage } = usePoolRedirect(pool)
  const { stopTokenPricePolling, startTokenPricePolling } = useTokens()
  const { slippage } = useUserSettings()
  const { priceImpactLevel: approvedPriceImpactLevel } = usePriceImpact()
  const { toCurrency } = useCurrency()
  const initialFocusRef = useRef(null)

  const {
    quote,
    quoteQuery,
    addSimulationQuery,
    addAmountsRaw,
    transactionSteps,
    isAutoRefreshActive,
    lastQuotedAt,
    isSwapConfirmedBeforeAdd,
    isZapComplete,
    batchCount,
    isBatchSizeLimited,
    bptOutHuman,
    bptOutUsd,
    bptOutValueDelta,
    amountInUsd,
    swapPriceImpact,
    swapTxHashes,
    addLiquidityTxHash,
  } = zap

  const secondsToRefresh = useSecondsToRefresh(lastQuotedAt, isAutoRefreshActive)

  const receiptProps = useAddLiquidityReceipt({
    chain,
    txHash: addLiquidityTxHash,
    userAddress,
    protocolVersion: pool.protocolVersion as ProtocolVersion,
    txReceipt: transactionSteps.lastTransaction?.result,
  })

  useEffect(() => {
    if (isOpen) {
      stopTokenPricePolling()
      return () => startTokenPricePolling()
    }
  }, [isOpen, stopTokenPricePolling, startTokenPricePolling])

  useOnUserAccountChanged(() => {
    onClose()
  })

  const hasExecuteSteps = transactionSteps.steps.length > 0

  const isPreparingExecuteCalldata =
    isOpen && (!quote || quote.mode !== 'execute' || !hasExecuteSteps) && !quoteQuery.isError

  const isSuccess = isZapComplete && (!addLiquidityTxHash || !receiptProps.isLoading)

  const livePriceImpactLevel = quote ? getZapPriceImpactLevel(swapPriceImpact) : 'low'
  const livePriceImpactColor = getPriceImpactColor(livePriceImpactLevel)

  const isPriceImpactEscalated =
    !isSuccess &&
    !zap.isQuoteLocked &&
    !!quote &&
    hasZapPriceImpactEscalated(approvedPriceImpactLevel, swapPriceImpact)

  const refreshBadge = isAutoRefreshActive ? (
    <Link
      color="font.secondary"
      fontSize="xs"
      fontWeight="normal"
      onClick={() => void quoteQuery.refetch()}
      title="Refresh quote now"
    >
      {quoteQuery.isFetching ? 'Updating...' : `${secondsToRefresh}s`}
    </Link>
  ) : undefined

  return (
    <Modal
      finalFocusRef={finalFocusRef}
      initialFocusRef={initialFocusRef}
      isCentered
      isOpen={isOpen}
      onClose={onClose}
      preserveScrollBarGap
      trapFocus={!isSuccess}
      {...rest}
    >
      <ModalOverlay />
      <SuccessOverlay startAnimation={isSuccess} />

      <ModalContent {...getStylesForModalContentWithStepTracker(isDesktop && hasExecuteSteps)}>
        {isDesktop && hasExecuteSteps && (
          <DesktopStepTracker chain={chain} isTxBatch transactionSteps={transactionSteps} />
        )}
        <TransactionModalHeader
          chain={chain}
          isReceiptLoading={receiptProps.isLoading}
          label="Zap into pool"
          timeout={refreshBadge}
          txHash={addLiquidityTxHash}
        />
        <ModalCloseButton />
        <ModalBody>
          <AnimateHeightChange spacing="ms">
            {isMobile && hasExecuteSteps && (
              <MobileStepTracker chain={chain} transactionSteps={transactionSteps} />
            )}

            {!isSuccess && hasExecuteSteps && (
              <BalAlert
                content={
                  <BalAlertContent
                    description={
                      batchCount <= 1
                        ? 'Approvals, KyberSwap swaps, and the proportional deposit will be bundled into a single atomic transaction.'
                        : `${isBatchSizeLimited ? 'Your wallet limits calls per bundle, so this' : 'This'} zap will execute in ${batchCount} batched transactions.`
                    }
                    forceColumnMode
                    title={batchCount <= 1 ? 'Atomic transaction bundle' : 'Batched zap'}
                    wrapText
                  />
                }
                status="info"
              />
            )}

            {quoteQuery.isError && (
              <BalAlert
                content={quoteQuery.error?.message || 'Failed to build zap transaction'}
                status="error"
              />
            )}

            {isPriceImpactEscalated && (
              <BalAlert
                content="Potential zap loss increased while preparing this transaction. Close this modal to review and accept the updated loss before continuing."
                status="error"
              />
            )}

            {addSimulationQuery.isError && (
              <BalAlert
                content={`Add liquidity simulation failed: ${addSimulationQuery.error?.message}`}
                status="error"
              />
            )}

            {tokenIn && (
              <Card p="ms" variant="modalSubSection">
                <VStack align="stretch" spacing="xs">
                  <Text color="font.secondary" fontSize="xs">
                    You&apos;re zapping
                  </Text>
                  <HStack justify="space-between">
                    <HStack>
                      <TokenIcon
                        address={tokenIn.address}
                        alt={tokenIn.symbol}
                        chain={chain}
                        logoURI={tokenIn.logoURI}
                        size={24}
                      />
                      <Text fontWeight="bold">
                        {fNum('token', humanAmountIn)} {tokenIn.symbol}
                      </Text>
                    </HStack>
                    <Text color="font.secondary" fontSize="sm">
                      {amountInUsd > 0 ? toCurrency(amountInUsd) : '-'}
                    </Text>
                  </HStack>
                </VStack>
              </Card>
            )}

            {quote && (
              <Card p="ms" variant="modalSubSection">
                <VStack align="stretch" spacing="sm">
                  <HStack justify="space-between">
                    <Text color="font.secondary" fontSize="xs">
                      Pool deposit breakdown
                    </Text>
                    <Text color="font.secondary" fontSize="xs">
                      {isSwapConfirmedBeforeAdd ? 'Received' : 'Min. received'}
                    </Text>
                  </HStack>

                  {quote.legs.map((leg, i) => (
                    <HStack justify="space-between" key={leg.tokenAddress}>
                      <HStack spacing="xs">
                        <TokenIcon
                          address={leg.tokenAddress}
                          alt={leg.symbol}
                          chain={chain}
                          size={20}
                        />
                        <Text fontSize="sm">{leg.symbol}</Text>
                        <Text color="font.secondary" fontSize="xs">
                          {leg.isDirect
                            ? 'direct'
                            : tokenIn
                              ? `${fNum('token', formatUnits(leg.amountInRaw, tokenIn.decimals))} ${tokenIn.symbol}`
                              : ''}
                        </Text>
                      </HStack>
                      <Text fontSize="sm" fontWeight="medium">
                        {fNum('token', formatUnits(addAmountsRaw[i] ?? 0n, leg.decimals))}
                      </Text>
                    </HStack>
                  ))}

                  <Divider />

                  <HStack justify="space-between">
                    <Text fontSize="sm">
                      {isSuccess && receiptProps.receivedBptUnits
                        ? 'Received LP tokens'
                        : 'Estimated LP tokens'}
                    </Text>
                    {addSimulationQuery.isLoading && !bptOutHuman ? (
                      <Skeleton h="5" w="24" />
                    ) : (
                      <Tooltip
                        isDisabled={isSuccess || bptOutValueDelta === undefined}
                        label={`Minimum LP value after swap impact plus your ${fNum('slippage', slippage)} slippage buffer on swaps and proportional deposit. Any unspent remainder stays in your wallet.`}
                      >
                        <Text fontSize="sm" fontWeight="bold">
                          {isSuccess && receiptProps.receivedBptUnits
                            ? fNum('token', receiptProps.receivedBptUnits)
                            : bptOutHuman
                              ? fNum('token', bptOutHuman)
                              : '-'}
                          {!isSuccess && bptOutUsd ? (
                            <>
                              {' ('}
                              {toCurrency(bptOutUsd)}
                              {bptOutValueDelta !== undefined && (
                                <>
                                  {', '}
                                  <Text
                                    as="span"
                                    color={getZapBptValueDeltaColor(bptOutValueDelta)}
                                    fontWeight="medium"
                                  >
                                    {formatZapValueDelta(bptOutValueDelta)}
                                  </Text>
                                </>
                              )}
                              {')'}
                            </>
                          ) : null}
                        </Text>
                      </Tooltip>
                    )}
                  </HStack>

                  <HStack justify="space-between">
                    <Text color="font.secondary" fontSize="xs">
                      Swap price impact &amp; fees
                    </Text>
                    <Text color={livePriceImpactColor} fontSize="xs">
                      {swapPriceImpact === undefined
                        ? 'Unknown'
                        : fNum('priceImpact', swapPriceImpact)}
                    </Text>
                  </HStack>

                  <HStack justify="space-between">
                    <Text color="font.secondary" fontSize="xs">
                      Max slippage (swaps &amp; deposit)
                    </Text>
                    <Text color="font.secondary" fontSize="xs">
                      {fNum('slippage', slippage)} each
                    </Text>
                  </HStack>

                  <Text color="font.secondary" fontSize="xs">
                    Minimum LP estimate reflects swap impact plus your {fNum('slippage', slippage)}{' '}
                    slippage buffer on swaps and deposit. Any unspent remainder stays in your
                    wallet.
                  </Text>
                </VStack>
              </Card>
            )}

            {(swapTxHashes.length > 0 || addLiquidityTxHash) && (
              <VStack align="start" spacing="xs">
                {swapTxHashes.map((txHash, i) => (
                  <TxLink
                    chain={chain}
                    key={txHash}
                    label={swapTxHashes.length > 1 ? `Swap batch ${i + 1}` : 'Swap batch'}
                    txHash={txHash}
                  />
                ))}
                {addLiquidityTxHash && (
                  <TxLink
                    chain={chain}
                    label={
                      swapTxHashes.length > 0 ? 'Add liquidity transaction' : 'Zap transaction'
                    }
                    txHash={addLiquidityTxHash}
                  />
                )}
              </VStack>
            )}
          </AnimateHeightChange>
        </ModalBody>

        {isPreparingExecuteCalldata || isPriceImpactEscalated ? (
          <Box pb="md" px="md" w="full">
            <DisabledTransactionButton />
          </Box>
        ) : (
          <ActionModalFooter
            currentStep={transactionSteps.currentStep}
            isSuccess={isSuccess}
            returnAction={redirectToPoolPage}
            returnLabel="Return to pool"
          />
        )}
      </ModalContent>
    </Modal>
  )
}

function TxLink({
  chain,
  txHash,
  label,
}: {
  chain: Parameters<typeof getBlockExplorerTxUrl>[1]
  txHash: string
  label: string
}) {
  return (
    <Link fontSize="sm" href={getBlockExplorerTxUrl(txHash, chain)} isExternal>
      <HStack spacing="xs">
        <Text fontSize="sm">{label}</Text>
        <ExternalLink size={12} />
      </HStack>
    </Link>
  )
}

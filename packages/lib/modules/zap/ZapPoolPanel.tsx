'use client'

import {
  Alert,
  AlertDescription,
  AlertIcon,
  Box,
  Card,
  Divider,
  HStack,
  Link,
  Skeleton,
  Text,
  VStack,
} from '@chakra-ui/react'
import { fNum } from '@repo/lib/shared/utils/numbers'
import { useCurrency } from '@repo/lib/shared/hooks/useCurrency'
import { getBlockExplorerTxUrl } from '@repo/lib/shared/utils/blockExplorer'
import { ExternalLink } from 'lucide-react'
import { formatUnits } from 'viem'
import { TokenIcon } from '../tokens/TokenIcon'
import { ApiToken } from '../tokens/token.types'
import { Steps } from '../transactions/transaction-steps/step-tracker/Steps'
import { ActionFooter } from '@repo/lib/shared/components/modals/ActionModalFooter'
import { useUserAccount } from '../web3/UserAccountProvider'
import { ConnectWallet } from '../web3/ConnectWallet'
import {
  supportsProportionalAddLiquidityKind,
  supportsProportionalAddLiquidityReasons,
} from '../pool/actions/LiquidityActionHelpers'
import { useEffect, useState } from 'react'
import { useZap, ZAP_QUOTE_REFRESH_MS } from './useZap'
import { ZapSource } from './zap.types'

type Props = {
  tokenIn?: ApiToken
  humanAmountIn: string
  source: ZapSource
  onReset: () => void
}

function formatPercent(fraction: number) {
  return `${(fraction * 100).toFixed(2)}%`
}

export function ZapPoolPanel({ tokenIn, humanAmountIn, source, onReset }: Props) {
  const { isConnected } = useUserAccount()
  const { toCurrency } = useCurrency()

  const {
    pool,
    chain,
    quoteQuery,
    quote,
    addSimulationQuery,
    transactionSteps,
    isSwapConfirmed,
    addAmountsRaw,
    bptOutHuman,
    bptOutUsd,
    amountInUsd,
    estimatedValueLoss,
    isZapComplete,
    batchCount,
    isBatchSizeLimited,
    isAutoRefreshActive,
    lastQuotedAt,
    swapTxHashes,
    addLiquidityTxHash,
  } = useZap({ tokenIn, humanAmountIn, source })

  const secondsToRefresh = useSecondsToRefresh(lastQuotedAt, isAutoRefreshActive)

  if (!supportsProportionalAddLiquidityKind(pool)) {
    return (
      <Alert status="warning">
        <AlertIcon />
        <AlertDescription>
          This pool does not support proportional adds:{' '}
          {supportsProportionalAddLiquidityReasons(pool)}
        </AlertDescription>
      </Alert>
    )
  }

  const hasInput = !!tokenIn && Number(humanAmountIn) > 0
  // Only the first quote for an input shows skeletons: refreshes keep the current values
  const isQuoting = !quote && (quoteQuery.isFetching || (hasInput && !quoteQuery.isError))

  return (
    <VStack align="stretch" spacing="md" w="full">
      {quoteQuery.isError && (
        <Alert status="error">
          <AlertIcon />
          <AlertDescription>
            Could not build the zap: {quoteQuery.error?.message ?? 'unknown error'}
          </AlertDescription>
        </Alert>
      )}

      {hasInput && (
        <Card p="md" variant="subSection">
          <VStack align="stretch" spacing="sm">
            <HStack justify="space-between">
              <HStack spacing="sm">
                <Text fontWeight="bold">Zap breakdown</Text>
                {isAutoRefreshActive && (
                  <Link
                    color="font.secondary"
                    fontSize="xs"
                    onClick={() => quoteQuery.refetch()}
                    title="Refresh quote now"
                  >
                    {quoteQuery.isFetching
                      ? 'Updating quote...'
                      : `Refreshes in ${secondsToRefresh}s`}
                  </Link>
                )}
              </HStack>
              <Text color="font.secondary" fontSize="sm">
                {isSwapConfirmed ? 'Received' : 'Min. received'}
              </Text>
            </HStack>

            {isQuoting && !quote
              ? pool.poolTokens.map(token => <Skeleton h="6" key={token.address} w="full" />)
              : quote?.legs.map((leg, i) => (
                  <HStack justify="space-between" key={leg.tokenAddress}>
                    <HStack>
                      <TokenIcon
                        address={leg.tokenAddress}
                        alt={leg.symbol}
                        chain={chain}
                        size={20}
                      />
                      <Text>{leg.symbol}</Text>
                      <Text color="font.secondary" fontSize="sm">
                        {leg.isDirect
                          ? 'deposited directly'
                          : `${fNum('token', formatUnits(leg.amountInRaw, tokenIn!.decimals))} ${tokenIn!.symbol} in`}
                      </Text>
                    </HStack>
                    <Text>{fNum('token', formatUnits(addAmountsRaw[i] ?? 0n, leg.decimals))}</Text>
                  </HStack>
                ))}

            <Divider />

            <HStack justify="space-between">
              <Text>Estimated LP tokens</Text>
              {(addSimulationQuery.isLoading && !bptOutHuman) || isQuoting ? (
                <Skeleton h="5" w="24" />
              ) : (
                <Text>
                  {bptOutHuman ? fNum('token', bptOutHuman) : '-'}
                  {bptOutUsd ? ` (${toCurrency(bptOutUsd)})` : ''}
                </Text>
              )}
            </HStack>
            <HStack justify="space-between">
              <Text color="font.secondary" fontSize="sm">
                Value in
              </Text>
              <Text color="font.secondary" fontSize="sm">
                {amountInUsd ? toCurrency(amountInUsd) : '-'}
              </Text>
            </HStack>
            {estimatedValueLoss !== undefined && (
              <HStack justify="space-between">
                <Text color="font.secondary" fontSize="sm">
                  Max. value lost (price impact, fees and slippage)
                </Text>
                <Text
                  color={estimatedValueLoss > 0.02 ? 'font.error' : 'font.secondary'}
                  fontSize="sm"
                >
                  {formatPercent(estimatedValueLoss)}
                </Text>
              </HStack>
            )}
            {addSimulationQuery.isError && (
              <Text color="font.error" fontSize="sm">
                Add liquidity simulation failed: {addSimulationQuery.error?.message}
              </Text>
            )}
            <Text color="font.secondary" fontSize="xs">
              {quote?.source === 'kyber'
                ? 'Each token is bought with KyberSwap, then deposited proportionally.'
                : 'Tokens are bought in one batch swap through Frontier pools, then deposited proportionally.'}{' '}
              {isConnected && getBatchingNote(batchCount, isBatchSizeLimited)} Any small remainder
              from rounding and slippage stays in your wallet.
            </Text>
          </VStack>
        </Card>
      )}

      {isConnected && quote && transactionSteps.steps.length > 0 && (
        <Card p="md" variant="subSection">
          <VStack align="stretch" spacing="md">
            <Text fontWeight="bold">Transactions</Text>
            <Steps isTxBatch={batchCount !== undefined} transactionSteps={transactionSteps} />
          </VStack>
        </Card>
      )}

      {(swapTxHashes.length > 0 || addLiquidityTxHash) && (
        <VStack align="start" spacing="xs">
          {swapTxHashes.map((txHash, i) => (
            <TxLink
              chain={chain}
              key={txHash}
              label={swapTxHashes.length > 1 ? `Swap transaction ${i + 1}` : 'Swap transaction'}
              txHash={txHash}
            />
          ))}
          {addLiquidityTxHash && (
            <TxLink chain={chain} label="Add liquidity transaction" txHash={addLiquidityTxHash} />
          )}
        </VStack>
      )}

      <Box w="full">
        {!isConnected ? (
          <ConnectWallet size="lg" variant="primary" w="full" />
        ) : (
          quote && (
            <ActionFooter
              currentStep={transactionSteps.currentStep}
              isSuccess={isZapComplete}
              returnAction={onReset}
              returnLabel="Zap again"
            />
          )
        )}
      </Box>
    </VStack>
  )
}

function getBatchingNote(batchCount: number | undefined, isBatchSizeLimited: boolean) {
  if (batchCount === undefined) {
    return 'Your wallet does not support atomic batching, so each transaction is sent separately.'
  }

  if (batchCount <= 1) {
    return 'Your wallet sends the approvals, swaps and deposit as one atomic transaction, so the deposit uses the minimum amounts received.'
  }

  return `${isBatchSizeLimited ? 'Your wallet limits how many calls fit in one transaction, so the' : 'The'} zap is sent as ${batchCount} batched transactions. When the deposit comes after the swaps, it uses the exact amounts received.`
}

// Seconds until the next automatic quote refresh, counted from the last successful fetch
function useSecondsToRefresh(updatedAt: number, isActive: boolean) {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (!isActive) return
    const interval = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(interval)
  }, [isActive])

  const remainingMs = Math.min(ZAP_QUOTE_REFRESH_MS, updatedAt + ZAP_QUOTE_REFRESH_MS - now)
  return Math.max(0, Math.ceil(remainingMs / 1000))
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

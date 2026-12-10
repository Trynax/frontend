'use client'

import {
  Button,
  Card,
  Divider,
  Grid,
  GridItem,
  HStack,
  Skeleton,
  Text,
  Tooltip,
  VStack,
  useDisclosure,
} from '@chakra-ui/react'
import { usePool } from '@repo/lib/modules/pool/PoolProvider'
import { useGetPoolRewards } from '@repo/lib/modules/pool/useGetPoolRewards'
import { PriceImpactAccordion } from '@repo/lib/modules/price-impact/PriceImpactAccordion'
import {
  PriceImpactProvider,
  usePriceImpact,
} from '@repo/lib/modules/price-impact/PriceImpactProvider'
import {
  TokenBalancesProvider,
  useTokenBalances,
} from '@repo/lib/modules/tokens/TokenBalancesProvider'
import { TokenIcon } from '@repo/lib/modules/tokens/TokenIcon'
import { TokenInput } from '@repo/lib/modules/tokens/TokenInput/TokenInput'
import { useTokenInputsValidation } from '@repo/lib/modules/tokens/TokenInputsValidationProvider'
import { TokenSelectModal } from '@repo/lib/modules/tokens/TokenSelectModal/TokenSelectModal'
import { useTokens } from '@repo/lib/modules/tokens/TokensProvider'
import { ApiOrCustomToken, CustomToken } from '@repo/lib/modules/tokens/token.types'
import { useUserSettings } from '@repo/lib/modules/user/settings/UserSettingsProvider'
import { ConnectWallet } from '@repo/lib/modules/web3/ConnectWallet'
import { BalAlert } from '@repo/lib/shared/components/alerts/BalAlert'
import { BalAlertContent } from '@repo/lib/shared/components/alerts/BalAlertContent'
import FadeInOnView from '@repo/lib/shared/components/containers/FadeInOnView'
import { useCurrency } from '@repo/lib/shared/hooks/useCurrency'
import { isSameAddress } from '@repo/lib/shared/utils/addresses'
import { isDisabledWithReason } from '@repo/lib/shared/utils/functions/isDisabledWithReason'
import { bn, fNum, formatFalsyValueAsDash } from '@repo/lib/shared/utils/numbers'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Address, formatUnits } from 'viem'
import { AddLiquidityPotentialWeeklyYield } from '../form/AddLiquidityPotentialWeeklyYield'
import { PoolRiskAcknowledgements } from '../form/PoolRiskAcknowledgements'
import { mergeZapTokens, useKyberTokens } from './useKyberTokens'
import { useZap } from './useZap'
import { formatZapValueDelta, getZapBptValueDeltaColor } from './zap.helpers'
import { ZapModal } from './ZapModal'

/**
 * Isolated balances wrapper so full-chain token balance reads only run when the Zap tab is active.
 */
export function ZapFormTab() {
  const { chain } = usePool()
  const { getTokensByChain } = useTokens()
  const chainTokens = useMemo(() => getTokensByChain(chain) || [], [getTokensByChain, chain])
  const { tokens: kyberTokens } = useKyberTokens(chain)
  const [customTokens, setCustomTokens] = useState<CustomToken[]>([])
  const [sessionKey, setSessionKey] = useState(0)

  const chainCustomTokens = useMemo(
    () => customTokens.filter(token => token.chain === chain),
    [customTokens, chain]
  )

  const zapTokens = useMemo(
    () => mergeZapTokens(chainTokens, kyberTokens, chainCustomTokens),
    [chainTokens, kyberTokens, chainCustomTokens]
  )

  function handleCustomTokenSelected(token: ApiOrCustomToken) {
    if (
      chainTokens.some(t => isSameAddress(t.address, token.address)) ||
      kyberTokens.some(t => isSameAddress(t.address, token.address))
    ) {
      return
    }

    setCustomTokens(prev =>
      prev.some(t => t.chain === token.chain && isSameAddress(t.address, token.address))
        ? prev
        : [
            ...prev,
            {
              address: token.address as Address,
              chain: token.chain,
              chainId: token.chainId,
              decimals: token.decimals,
              logoURI: token.logoURI ?? undefined,
              name: token.name,
              symbol: token.symbol,
            },
          ]
    )
  }

  return (
    <TokenBalancesProvider extTokens={zapTokens}>
      <PriceImpactProvider>
        <ZapFormTabContent
          key={sessionKey}
          onCustomTokenSelected={handleCustomTokenSelected}
          onResetSession={() => setSessionKey(k => k + 1)}
          zapTokens={zapTokens}
        />
      </PriceImpactProvider>
    </TokenBalancesProvider>
  )
}

function ZapFormTabContent({
  zapTokens,
  onCustomTokenSelected,
  onResetSession,
}: {
  zapTokens: ApiOrCustomToken[]
  onCustomTokenSelected: (token: ApiOrCustomToken) => void
  onResetSession: () => void
}) {
  const { pool, chain } = usePool()
  const { slippage } = useUserSettings()
  const { isLoadingTokenPrices } = useTokens()
  const { calculatePotentialYield } = useGetPoolRewards(pool)
  const { toCurrency } = useCurrency()
  const { balanceFor, isBalancesLoading } = useTokenBalances()
  const { hasValidationError, resetValidationErrors } = useTokenInputsValidation()

  const {
    priceImpact,
    priceImpactLevel,
    priceImpactColor,
    acceptPriceImpactRisk,
    hasToAcceptHighPriceImpact,
    setPriceImpact,
    setAcceptPriceImpactRisk,
  } = usePriceImpact()

  const tokenSelectDisclosure = useDisclosure()
  const modalDisclosure = useDisclosure()
  const tokenInputRef = useRef<HTMLInputElement | null>(null)
  const nextBtnRef = useRef<HTMLButtonElement | null>(null)

  const [tokenInAddress, setTokenInAddress] = useState<Address | ''>('')
  const [humanAmountIn, setHumanAmountIn] = useState('')
  const [acceptPoolRisks, setAcceptPoolRisks] = useState(false)

  const tokenIn = useMemo(
    () =>
      tokenInAddress
        ? zapTokens.find(token => isSameAddress(token.address, tokenInAddress))
        : undefined,
    [zapTokens, tokenInAddress]
  )

  const zap = useZap({
    tokenIn,
    humanAmountIn,
    isExecuteModalOpen: modalDisclosure.isOpen,
  })

  const {
    capability,
    quoteQuery,
    quote,
    addSimulationQuery,
    addAmountsRaw,
    amountInUsd,
    fallbackTokenInUsdPrice,
    bptOutHuman,
    bptOutUsd,
    bptOutValueDelta,
    swapPriceImpact,
    isSwapConfirmedBeforeAdd,
  } = zap

  const hasInput = !!tokenIn && Number(humanAmountIn) > 0
  const hasInputValidationError = hasValidationError(tokenIn)

  const hasTokenInBalance = !!tokenIn && bn(balanceFor(tokenIn.address)?.formatted || '0').gt(0)

  const isQuoting = hasInput && !quote && (quoteQuery.isFetching || !quoteQuery.isError)
  const totalUsdString = amountInUsd > 0 ? amountInUsd.toString() : '0'

  const nextPriceImpact =
    !hasInput || quoteQuery.isError || !quote || isLoadingTokenPrices
      ? undefined
      : (swapPriceImpact ?? null)

  // Pause form price-impact updates while ZapModal is open so 1-wei execute refreshes do not reset
  // acceptance; ZapModal independently guards against escalations into a stricter risk tier.
  useEffect(() => {
    if (modalDisclosure.isOpen) return
    setPriceImpact(nextPriceImpact)
  }, [modalDisclosure.isOpen, nextPriceImpact, setPriceImpact])

  // Always require fresh acceptance when inputs change (even across consecutive 'unknown' tokens)
  useEffect(() => {
    setAcceptPriceImpactRisk(false)
  }, [tokenInAddress, humanAmountIn, slippage, setAcceptPriceImpactRisk])

  const isPriceImpactSyncing = !modalDisclosure.isOpen && !Object.is(priceImpact, nextPriceImpact)
  const needsToAcceptHighPI = hasToAcceptHighPriceImpact && !acceptPriceImpactRisk

  const priceImpactLabel =
    !hasInput || !quote || isLoadingTokenPrices
      ? '-'
      : priceImpactLevel === 'unknown'
        ? 'Unknown'
        : priceImpact !== undefined && priceImpact !== null
          ? fNum('priceImpact', priceImpact)
          : '-'

  const priceImpactUsd =
    amountInUsd > 0 && typeof priceImpact === 'number' ? bn(priceImpact).times(amountInUsd) : null

  const maxSlippageUsd = amountInUsd > 0 ? bn(slippage).div(100).times(amountInUsd) : null

  const preDisabledConditions: [boolean, string][] = [
    [!capability.isConnected, 'Connect wallet to zap'],
    [capability.isLoadingCapabilities, 'Checking wallet batching capabilities...'],
    [
      capability.isBundlingDisabledByUser,
      'Enable transaction bundling in settings to use atomic Zap',
    ],
    [capability.isUnsupportedWallet, '1-click Zap requires a smart wallet (Safe or EIP-7702)'],
    [!capability.canExecuteAtomicZap, 'Atomic batching is required to execute Zap'],
    [!hasInput, 'Select a token and enter an amount to zap'],
    [hasInputValidationError, 'Fix the errors in token input'],
    [isLoadingTokenPrices, 'Loading token prices...'],
    [quoteQuery.isLoading || isQuoting, 'Fetching zap quote...'],
    [quoteQuery.isError || !quote, 'Error fetching zap quote'],
    [addSimulationQuery.isLoading, 'Simulating pool deposit...'],
    [addSimulationQuery.isError || !addSimulationQuery.data, 'Error simulating pool deposit'],
    [isPriceImpactSyncing, 'Calculating price impact...'],
    [
      needsToAcceptHighPI,
      'To continue, accept high or unknown potential losses from this zap above',
    ],
  ]

  const { isDisabled: isPreDisabled } = isDisabledWithReason(...preDisabledConditions)

  // Strictly hide risk acknowledgements for non-batching wallets (teaser-only)
  const showAcceptPoolRisks =
    capability.canExecuteAtomicZap &&
    (acceptPoolRisks || (!isPreDisabled && !!addSimulationQuery.data))

  const { isDisabled, disabledReason } = isDisabledWithReason(...preDisabledConditions, [
    !acceptPoolRisks,
    'Please accept the pool risks first',
  ])

  function handleOpenModal() {
    if (isDisabled || !capability.canExecuteAtomicZap) return
    modalDisclosure.onOpen()
  }

  function handleCloseModal() {
    modalDisclosure.onClose()

    if (zap.isZapComplete) {
      resetValidationErrors()
      onResetSession()
    }
  }

  return (
    <VStack align="start" spacing="md" w="full">
      {capability.isUnsupportedWallet && (
        <BalAlert
          content={
            <BalAlertContent
              description="1-click Zap requires a wallet that supports EIP-5792 transaction batching or a Safe smart account. Single-transaction support for standard wallets is coming soon."
              forceColumnMode
              title="Smart wallet required for Zap"
              wrapText
            />
          }
          status="info"
        />
      )}

      {capability.isBundlingDisabledByUser && (
        <BalAlert
          content={
            <BalAlertContent
              description="Your wallet supports atomic batching, but transaction bundling is turned off in settings."
              forceColumnMode
              title="Transaction bundling disabled"
              wrapText
            >
              <Button mt="xs" onClick={capability.enableTxBundling} size="xs" variant="secondary">
                Enable bundling
              </Button>
            </BalAlertContent>
          }
          status="info"
        />
      )}

      <VStack align="start" spacing="xs" w="full">
        <Text fontSize="sm" fontWeight="medium">
          Token in
        </Text>
        <TokenInput
          address={tokenInAddress || undefined}
          apiToken={tokenIn}
          aria-label="Zap token in"
          chain={chain}
          customUsdPrice={fallbackTokenInUsdPrice}
          onChange={e => setHumanAmountIn(e.currentTarget.value)}
          onToggleTokenClicked={tokenSelectDisclosure.onOpen}
          ref={tokenInputRef}
          value={humanAmountIn}
        />
      </VStack>

      {hasInput && quoteQuery.isError && (
        <BalAlert
          content={`Could not build zap quote: ${quoteQuery.error?.message ?? 'unknown error'}`}
          status="error"
        />
      )}

      {hasInput && !quoteQuery.isError && (
        <Card p="md" variant="subSection" w="full">
          <VStack align="stretch" spacing="sm">
            <HStack justify="space-between">
              <Text fontSize="sm" fontWeight="bold">
                Zap breakdown
              </Text>
              <Text color="font.secondary" fontSize="xs">
                {isSwapConfirmedBeforeAdd ? 'Received' : 'Min. received'}
              </Text>
            </HStack>

            {isQuoting
              ? pool.poolTokens.map(token => <Skeleton h="5" key={token.address} w="full" />)
              : quote?.legs.map((leg, i) => (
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
                          ? 'deposited directly'
                          : `${fNum('token', formatUnits(leg.amountInRaw, tokenIn!.decimals))} ${tokenIn!.symbol} in`}
                      </Text>
                    </HStack>
                    <Text fontSize="sm">
                      {fNum('token', formatUnits(addAmountsRaw[i] ?? 0n, leg.decimals))}
                    </Text>
                  </HStack>
                ))}

            <Divider />

            <HStack justify="space-between">
              <Text fontSize="sm">Estimated LP tokens</Text>
              {(addSimulationQuery.isLoading && !bptOutHuman) || isQuoting ? (
                <Skeleton h="5" w="24" />
              ) : (
                <Tooltip
                  isDisabled={bptOutValueDelta === undefined}
                  label={`Minimum LP value after swap impact plus your ${fNum('slippage', slippage)} slippage buffer on swaps and proportional deposit. Any unspent remainder stays in your wallet.`}
                >
                  <Text fontSize="sm" fontWeight="medium">
                    {bptOutHuman ? fNum('token', bptOutHuman) : '-'}
                    {bptOutUsd ? (
                      <>
                        {' ('}
                        {toCurrency(bptOutUsd)}
                        {bptOutValueDelta !== undefined && (
                          <>
                            {', '}
                            <Text as="span" color={getZapBptValueDeltaColor(bptOutValueDelta)}>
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

            <Text color="font.secondary" fontSize="xs">
              Routes swaps through KyberSwap and deposits proportionally in one atomic bundle.
              Minimum LP estimate reflects swap impact plus your {fNum('slippage', slippage)}{' '}
              slippage buffer on swaps and deposit — any unspent remainder stays in your wallet.
            </Text>
          </VStack>
        </Card>
      )}

      {!quoteQuery.isError && (
        <PriceImpactAccordion
          accordionButtonComponent={
            <HStack gap="xs">
              <Text color="font.secondary" fontSize="sm" variant="secondary">
                Potential losses:
              </Text>
              {isQuoting || (hasInput && isLoadingTokenPrices) ? (
                <Skeleton h="16px" w="40px" />
              ) : (
                <Text color={priceImpactColor} fontSize="sm" variant="secondary">
                  {priceImpactLabel}
                </Text>
              )}
            </HStack>
          }
          accordionPanelComponent={
            <VStack align="stretch" fontSize="sm" spacing="sm" w="full">
              <HStack justify="space-between">
                <Text color="grayText" fontSize="sm">
                  Swap price impact &amp; fees
                </Text>
                {priceImpactLevel === 'unknown' ? (
                  <Text color="font.error" fontSize="sm">
                    Unknown
                  </Text>
                ) : (
                  <Text color={priceImpactColor} fontSize="sm">
                    {priceImpactUsd
                      ? `${toCurrency(priceImpactUsd, { abbreviated: false })} (${priceImpactLabel})`
                      : priceImpactLabel}
                  </Text>
                )}
              </HStack>
              <HStack justify="space-between">
                <Text color="grayText" fontSize="sm">
                  Max slippage (swaps &amp; deposit)
                </Text>
                <Text color="grayText" fontSize="sm">
                  {maxSlippageUsd
                    ? `${toCurrency(maxSlippageUsd, { abbreviated: false })} (${fNum('slippage', slippage)} each)`
                    : `${fNum('slippage', slippage)} each`}
                </Text>
              </HStack>
              {bptOutUsd !== undefined && bptOutValueDelta !== undefined && (
                <HStack justify="space-between">
                  <Text color="grayText" fontSize="sm">
                    Min. LP value vs. input
                  </Text>
                  <Text color={getZapBptValueDeltaColor(bptOutValueDelta)} fontSize="sm">
                    {`${bptOutUsd < amountInUsd ? '-' : '+'}${toCurrency(
                      Math.abs(bptOutUsd - amountInUsd),
                      { abbreviated: false }
                    )} (${formatZapValueDelta(bptOutValueDelta)})`}
                  </Text>
                </HStack>
              )}
            </VStack>
          }
          action="zap"
          isDisabled={!hasInput || !quote || isQuoting || isLoadingTokenPrices}
        />
      )}

      {hasInput && addSimulationQuery.isError && (
        <BalAlert
          content={`Add liquidity simulation failed: ${addSimulationQuery.error?.message}`}
          status="error"
        />
      )}

      <Grid gap="sm" templateColumns="1fr 1fr" w="full">
        <GridItem>
          <Card minHeight="full" p={['sm', 'ms']} variant="subSection" w="full">
            <VStack align="start" gap="sm">
              <Text fontSize="sm" fontWeight="500" lineHeight="16px">
                Total
              </Text>
              <Text fontSize="md" fontWeight="700" lineHeight="16px">
                {formatFalsyValueAsDash(totalUsdString, toCurrency, {
                  showZeroAmountAsDash: true,
                })}
              </Text>
            </VStack>
          </Card>
        </GridItem>
        <GridItem>
          <AddLiquidityPotentialWeeklyYield
            totalUsdValue={totalUsdString}
            weeklyYield={calculatePotentialYield(totalUsdString)}
          />
        </GridItem>
      </Grid>

      {showAcceptPoolRisks && (
        <FadeInOnView scaleUp={false}>
          <PoolRiskAcknowledgements
            isDisabled={isBalancesLoading || !hasTokenInBalance}
            onChange={setAcceptPoolRisks}
          />
        </FadeInOnView>
      )}

      {capability.isConnected ? (
        <Tooltip label={isDisabled ? disabledReason : ''}>
          <Button
            isDisabled={isDisabled}
            isLoading={
              capability.canExecuteAtomicZap &&
              hasInput &&
              (isQuoting || addSimulationQuery.isLoading)
            }
            onClick={handleOpenModal}
            ref={nextBtnRef}
            size="lg"
            variant="secondary"
            w="full"
          >
            Next
          </Button>
        </Tooltip>
      ) : (
        <ConnectWallet size="lg" variant="primary" w="full" />
      )}

      <TokenSelectModal<ApiOrCustomToken>
        chain={chain}
        currentToken={tokenInAddress || undefined}
        enableUnlistedToken
        finalFocusRef={tokenInputRef}
        isOpen={tokenSelectDisclosure.isOpen}
        onClose={tokenSelectDisclosure.onClose}
        onOpen={tokenSelectDisclosure.onOpen}
        onTokenSelect={token => {
          resetValidationErrors()
          onCustomTokenSelected(token)
          setTokenInAddress(token.address as Address)
        }}
        tokens={zapTokens}
      />

      {capability.canExecuteAtomicZap && modalDisclosure.isOpen && (
        <ZapModal
          finalFocusRef={nextBtnRef}
          humanAmountIn={humanAmountIn}
          isOpen={modalDisclosure.isOpen}
          onClose={handleCloseModal}
          tokenIn={tokenIn}
          zap={zap}
        />
      )}
    </VStack>
  )
}

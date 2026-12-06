'use client'

import { useQuery } from '@apollo/client/react'
import {
  Card,
  CardBody,
  CardHeader,
  Center,
  HStack,
  Heading,
  Skeleton,
  Text,
  VStack,
  useDisclosure,
} from '@chakra-ui/react'
import { PROJECT_CONFIG } from '@repo/lib/config/getProjectConfig'
import {
  GetPoolDocument,
  GetPoolsDocument,
  GqlChain,
} from '@repo/lib/shared/services/api/generated/graphql'
import type { AppChain } from '@repo/lib/shared/services/api/graphql-enums'
import {
  GqlPoolOrderByValues,
  GqlPoolOrderDirectionValues,
} from '@repo/lib/shared/services/api/graphql-enums'
import { SelectInput, SelectOption } from '@repo/lib/shared/components/inputs/SelectInput'
import { useCurrency } from '@repo/lib/shared/hooks/useCurrency'
import { useRef, useState } from 'react'
import { Address } from 'viem'
import { ChainSelect } from '../chains/ChainSelect'
import { useSupportedNetworks } from '../chains/useSupportedNetworks'
import { hasMultipleNetworks } from '../pool/pool.utils'
import { PoolProvider } from '../pool/PoolProvider'
import { PriceImpactProvider } from '../price-impact/PriceImpactProvider'
import { RelayerSignatureProvider } from '../relayer/RelayerSignatureProvider'
import { Permit2SignatureProvider } from '../tokens/approvals/permit2/Permit2SignatureProvider'
import { TokenBalancesProvider } from '../tokens/TokenBalancesProvider'
import { TokenInput } from '../tokens/TokenInput/TokenInput'
import { TokenInputsValidationProvider } from '../tokens/TokenInputsValidationProvider'
import { TokenSelectModal } from '../tokens/TokenSelectModal/TokenSelectModal'
import { useTokens } from '../tokens/TokensProvider'
import { ApiToken } from '../tokens/token.types'
import { TransactionStateProvider } from '../transactions/transaction-steps/TransactionStateProvider'
import { TransactionSettings } from '../user/settings/TransactionSettings'
import ButtonGroup, {
  ButtonGroupOption,
} from '@repo/lib/shared/components/btns/button-group/ButtonGroup'
import { isKyberSupportedChain } from './kyber/kyber.api'
import { ZapSource } from './zap.types'
import { ZapPoolPanel } from './ZapPoolPanel'

// The SOR only routes through pools with at least this TVL (USD)
const SOR_MIN_POOL_TVL = 100

export function ZapPage() {
  const { getTokensByChain, isLoadingTokens } = useTokens()
  const [chain, setChain] = useState<AppChain>(PROJECT_CONFIG.defaultNetwork)
  const tokens = getTokensByChain(chain) || []

  if (isLoadingTokens) return null

  return (
    // Remount everything (balances, transaction state) when the chain changes
    <TransactionStateProvider key={chain}>
      <Permit2SignatureProvider>
        <RelayerSignatureProvider>
          <TokenInputsValidationProvider>
            <TokenBalancesProvider initTokens={tokens}>
              <PriceImpactProvider>
                <ZapForm chain={chain} setChain={setChain} tokens={tokens} />
              </PriceImpactProvider>
            </TokenBalancesProvider>
          </TokenInputsValidationProvider>
        </RelayerSignatureProvider>
      </Permit2SignatureProvider>
    </TransactionStateProvider>
  )
}

type ZapFormProps = {
  chain: AppChain
  setChain: (chain: AppChain) => void
  tokens: ApiToken[]
}

function ZapForm({ chain, setChain, tokens }: ZapFormProps) {
  const supportedNetworks = useSupportedNetworks()
  const tokenSelectDisclosure = useDisclosure()
  const tokenInputRef = useRef(null)
  const { toCurrency } = useCurrency()

  const [poolId, setPoolId] = useState<string>('')
  const [tokenInAddress, setTokenInAddress] = useState<Address | ''>('')
  const [humanAmountIn, setHumanAmountIn] = useState('')
  // Bumped to remount the pool panel (and its transaction state) after a completed zap
  const [zapNonce, setZapNonce] = useState(0)
  const [selectedSource, setSelectedSource] = useState<ZapSource>('frontier')

  const isKyberAvailable = isKyberSupportedChain(chain)
  const source: ZapSource = isKyberAvailable ? selectedSource : 'frontier'

  const sourceOptions: ButtonGroupOption[] = [
    {
      value: 'frontier',
      label: 'Frontier liquidity',
      tabTooltipLabel: 'Buys the pool tokens through Frontier pools, in one batch swap',
    },
    {
      value: 'kyber',
      label: 'KyberSwap',
      disabled: !isKyberAvailable,
      tabTooltipLabel: isKyberAvailable
        ? 'Buys each pool token through the KyberSwap aggregator. Smart wallets send every swap and the deposit in one transaction.'
        : 'KyberSwap is not available on this network',
    },
  ]

  const tokenIn = tokens.find(token => token.address === tokenInAddress)

  const { data: poolsData, loading: isLoadingPools } = useQuery(GetPoolsDocument, {
    variables: {
      first: 200,
      orderBy: GqlPoolOrderByValues.TotalLiquidity,
      orderDirection: GqlPoolOrderDirectionValues.Desc,
      where: {
        chainIn: [chain as GqlChain],
        protocolVersionIn: [3],
      },
    },
  })

  const { data: poolData, loading: isLoadingPool } = useQuery(GetPoolDocument, {
    variables: { id: poolId, chain: chain as GqlChain },
    skip: !poolId,
  })

  // Pools below the SOR TVL limit cannot be routed through, so they are not listed (sorted by TVL)
  const poolOptions: SelectOption[] = (poolsData?.pools || [])
    .filter(pool => Number(pool.dynamicData.totalLiquidity) >= SOR_MIN_POOL_TVL)
    .map(pool => ({
      value: pool.id,
      label: `${pool.name || pool.symbol} · ${toCurrency(pool.dynamicData.totalLiquidity)} TVL`,
    }))

  function handleChainChange(newChain: AppChain) {
    setChain(newChain)
    setPoolId('')
    setTokenInAddress('')
    setHumanAmountIn('')
  }

  function resetZap() {
    setHumanAmountIn('')
    setZapNonce(nonce => nonce + 1)
  }

  return (
    <Center maxW="xl" mx="auto" w="full">
      <Card rounded="xl" w="full">
        <CardHeader as={HStack} justify="space-between" w="full">
          <VStack align="start" spacing="none">
            <Heading size="md">Zap into a pool</Heading>
            <Text color="font.secondary" fontSize="sm">
              Add liquidity to any pool with a single token
            </Text>
          </VStack>
          <TransactionSettings size="xs" />
        </CardHeader>
        <CardBody as={VStack} spacing="md">
          {hasMultipleNetworks(supportedNetworks) && (
            <ChainSelect onChange={handleChainChange} value={chain} />
          )}

          <VStack align="start" spacing="xs" w="full">
            <Text fontSize="sm">Route through</Text>
            <ButtonGroup
              currentOption={sourceOptions.find(option => option.value === source)}
              groupId="zap-source"
              isFullWidth
              onChange={option => {
                setSelectedSource(option.value as ZapSource)
                setZapNonce(nonce => nonce + 1)
              }}
              options={sourceOptions}
              size="sm"
            />
          </VStack>

          <VStack align="start" spacing="xs" w="full">
            <Text fontSize="sm">Pool</Text>
            {isLoadingPools ? (
              <Skeleton h="10" w="full" />
            ) : (
              <SelectInput
                id="zap-pool-select"
                onChange={value => {
                  setPoolId(value)
                  setZapNonce(nonce => nonce + 1)
                }}
                options={poolOptions}
                value={poolId}
              />
            )}
          </VStack>

          <VStack align="start" spacing="xs" w="full">
            <Text fontSize="sm">Token in</Text>
            <TokenInput
              address={tokenInAddress || undefined}
              aria-label="Zap token in"
              chain={chain}
              onChange={e => setHumanAmountIn(e.currentTarget.value)}
              onToggleTokenClicked={tokenSelectDisclosure.onOpen}
              ref={tokenInputRef}
              value={humanAmountIn}
            />
          </VStack>

          {poolId && isLoadingPool && <Skeleton h="24" w="full" />}

          {poolId && poolData?.pool && (
            <PoolProvider
              chain={chain as GqlChain}
              data={poolData}
              id={poolId}
              key={`${poolId}-${zapNonce}`}
            >
              <ZapPoolPanel
                humanAmountIn={humanAmountIn}
                onReset={resetZap}
                source={source}
                tokenIn={tokenIn}
              />
            </PoolProvider>
          )}
        </CardBody>
      </Card>

      <TokenSelectModal
        chain={chain}
        currentToken={tokenInAddress || undefined}
        finalFocusRef={tokenInputRef}
        isOpen={tokenSelectDisclosure.isOpen}
        onClose={tokenSelectDisclosure.onClose}
        onOpen={tokenSelectDisclosure.onOpen}
        onTokenSelect={token => {
          setTokenInAddress(token.address as Address)
          setZapNonce(nonce => nonce + 1)
        }}
        tokens={tokens}
      />
    </Center>
  )
}

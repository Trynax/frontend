'use client'
import { PoolName } from '@repo/lib/modules/pool/PoolName'
import { Pool } from '@repo/lib/modules/pool/pool.types'
import { ClaimModal } from '@repo/lib/modules/pool/actions/claim/ClaimModal'
import { ClaimProvider } from '@repo/lib/modules/pool/actions/claim/ClaimProvider'
import { tryGetSupportedChainSlug } from '@repo/lib/modules/pool/pool.utils'
import { Button, Card, HStack, Heading, Skeleton, Stack, Text, VStack } from '@chakra-ui/react'
import { ClaimNetworkPoolsLayout } from '@repo/lib/modules/portfolio/PortfolioClaim/ClaimNetworkPools/ClaimNetworkPoolsLayout'
import { usePortfolio } from '@repo/lib/modules/portfolio/PortfolioProvider'
import { TokenIconStack } from '@repo/lib/modules/tokens/TokenIconStack'
import { NetworkIcon } from '@repo/lib/shared/components/icons/NetworkIcon'
import { useCurrency } from '@repo/lib/shared/hooks/useCurrency'
import { capitalize } from 'lodash'
import { notFound, useParams } from 'next/navigation'
import { useMemo, useState } from 'react'
import { getUserReferenceTokens } from '@repo/lib/modules/pool/pool-tokens.utils'
import { RelayerSignatureProvider } from '@repo/lib/modules/relayer/RelayerSignatureProvider'

export default function ClaimNetworkPoolsLayoutWrapper() {
  const { toCurrency } = useCurrency()
  const { chain } = useParams()

  const {
    poolsByChainMap,
    poolRewardsMap,
    totalFiatClaimableBalanceByChain,
    isLoadingRewards,
    refetchClaimPoolData,
  } = usePortfolio()

  const rawChain = Array.isArray(chain) ? chain[0] : chain
  const gqlChain = rawChain ? tryGetSupportedChainSlug(rawChain) : undefined

  const pools = gqlChain ? poolsByChainMap[gqlChain] : undefined
  const chainName = capitalize(rawChain ?? '')
  const claimableFiatBalance = gqlChain ? totalFiatClaimableBalanceByChain[gqlChain] : undefined

  const isClaimAllDisabled = pools?.every(pool =>
    poolRewardsMap[pool.id]?.totalFiatClaimBalance?.isEqualTo(0)
  )

  const [modalPools, setModalPools] = useState<Pool[]>([])

  const poolsWithClaims = useMemo(() => {
    if (!pools) return []

    return pools
      .filter(pool => poolRewardsMap[pool.id]?.totalFiatClaimBalance?.isGreaterThan(0))
      .sort(
        (a, b) =>
          // sort the pools according to pending fiat claim amount
          (poolRewardsMap[b.id]?.totalFiatClaimBalance?.toNumber() || 0) -
          (poolRewardsMap[a.id]?.totalFiatClaimBalance?.toNumber() || 0)
      )
  }, [pools, poolRewardsMap])

  const hasMultipleClaims = useMemo(() => poolsWithClaims.length > 1, [poolsWithClaims])

  if (!gqlChain) {
    notFound()
  }

  return (
    <RelayerSignatureProvider>
      <ClaimNetworkPoolsLayout backLink="/portfolio" title="Portfolio">
        <HStack justifyContent="space-between" pb="1">
          <HStack spacing="xs">
            <NetworkIcon chain={gqlChain} size={12} />
            <Stack spacing="none">
              <Heading size="md">{chainName} incentives</Heading>
            </Stack>
          </HStack>
          <Heading size="md" variant="special">
            {claimableFiatBalance && toCurrency(claimableFiatBalance)}
          </Heading>
        </HStack>
        <Stack gap="md" py="4">
          {isLoadingRewards ? (
            <Skeleton height="126px" />
          ) : poolsWithClaims.length > 0 ? (
            poolsWithClaims.map(pool => (
              <Card key={pool.id} variant="subSection">
                <VStack align="start">
                  <HStack w="full">
                    <PoolName fontSize="lg" fontWeight="bold" pool={pool} />
                    <Text fontWeight="bold" ml="auto" variant="special">
                      {toCurrency(poolRewardsMap[pool.id]?.totalFiatClaimBalance?.toNumber() || 0)}
                    </Text>
                  </HStack>
                  <HStack w="full">
                    <TokenIconStack
                      chain={pool.chain}
                      size={36}
                      tokens={getUserReferenceTokens(pool)}
                    />
                    {hasMultipleClaims && (
                      <Button
                        minW="60px"
                        ml="auto"
                        onClick={() => {
                          setModalPools([pool])
                        }}
                        size="sm"
                        variant="secondary"
                      >
                        Claim
                      </Button>
                    )}
                  </HStack>
                </VStack>
              </Card>
            ))
          ) : (
            <Text p="10" textAlign="center" variant="secondary">
              You have no liquidity incentives to claim
            </Text>
          )}
        </Stack>
        {poolsWithClaims.length > 0 && (
          <Button
            isDisabled={isClaimAllDisabled}
            onClick={() => {
              setModalPools(poolsWithClaims)
            }}
            size="lg"
            variant="secondary"
            width="100%"
          >
            {`Claim${hasMultipleClaims ? ' all' : ''}`}
          </Button>
        )}
        {modalPools.length > 0 && (
          <ClaimProvider pools={modalPools}>
            <ClaimModal
              chain={gqlChain}
              isOpen={modalPools.length > 0}
              onClose={(isSuccess: boolean) => {
                if (isSuccess) {
                  refetchClaimPoolData()
                }

                setModalPools([])
              }}
            />
          </ClaimProvider>
        )}
      </ClaimNetworkPoolsLayout>
    </RelayerSignatureProvider>
  )
}

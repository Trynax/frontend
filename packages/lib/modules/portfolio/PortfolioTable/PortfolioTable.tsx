import { PaginatedTable } from '@repo/lib/shared/components/tables/PaginatedTable'
import { usePortfolio } from '../PortfolioProvider'
import { PortfolioTableHeader } from './PortfolioTableHeader'
import { PortfolioTableRow } from './PortfolioTableRow'
import {
  Box,
  Card,
  Center,
  Checkbox,
  Divider,
  Heading,
  HStack,
  Skeleton,
  Stack,
  Text,
  useBreakpointValue,
  VStack,
} from '@chakra-ui/react'
import FadeInOnView from '@repo/lib/shared/components/containers/FadeInOnView'
import { useUserAccount } from '../../web3/UserAccountProvider'
import { ConnectWallet } from '../../web3/ConnectWallet'
import { PROJECT_CONFIG } from '@repo/lib/config/getProjectConfig'
import {
  PortfolioFilters,
  PortfolioFilterTags,
  usePortfolioFilterTagsVisible,
} from './PortfolioFilters'
import { usePortfolioFilters } from './PortfolioFiltersProvider'
import { motion } from 'motion/react'
import { usePortfolioSorting } from './usePortfolioSorting'
import { isChainDeprecated } from '../../chains/chain.utils'
import { BalAlert } from '@repo/lib/shared/components/alerts/BalAlert'
import { memo } from 'react'

const tableRowProps = {
  px: ['ms', 'md'],
  gridTemplateColumns: '32px minmax(320px, 1fr) 220px 126px 140px',
  alignItems: 'center',
  gap: { base: 'xxs', xl: 'lg' },
}

type TableRowProps = typeof tableRowProps

export function PortfolioTable() {
  const { isConnected } = useUserAccount()
  const isFilterVisible = usePortfolioFilterTagsVisible()
  const isMd = useBreakpointValue({ base: false, md: true })
  const { sortedPools, setSorting, currentSortingObj } = usePortfolioSorting()

  const {
    selectedNetworks,
    selectedPoolTypes,
    toggleNetwork,
    togglePoolType,
    hasTinyBalances,
    setShouldFilterTinyBalances,
    shouldFilterTinyBalances,
  } = usePortfolioFilters()

  const { projectName } = PROJECT_CONFIG

  const variants = {
    visible: {
      transform: isMd ? 'translateY(-40px)' : 'translateY(0)',
    },
    hidden: {
      transform: 'translateY(0)',
    },
  }

  const deprecatedChainPools = sortedPools.filter(pool => isChainDeprecated(pool.chain)).length

  return (
    <FadeInOnView>
      <VStack align="start" spacing="md" w="full">
        <Stack
          alignItems={isFilterVisible ? 'flex-end' : 'flex-start'}
          direction="row"
          justify="space-between"
          minW="max-content"
          w="full"
        >
          <VStack align="start" flex={1} minW="max-content" pb={{ base: '0', md: '0' }}>
            <HStack w="full">
              <Box position="relative" top="0">
                <Box
                  animate={isFilterVisible ? 'visible' : 'hidden'}
                  as={motion.div}
                  left="0"
                  minW={{ base: 'auto', md: '270px' }}
                  position={{ base: 'relative', md: 'absolute' }}
                  top="8px"
                  transition="all 0.15s var(--ease-out-cubic)"
                  variants={variants}
                  willChange="transform"
                >
                  <Heading as="h2" size="h4" variant="special" w="full">
                    {`${projectName} portfolio`}
                  </Heading>
                </Box>
              </Box>
            </HStack>

            {isFilterVisible && (
              <PortfolioFilterTags
                networks={selectedNetworks}
                poolTypes={selectedPoolTypes}
                toggleNetwork={toggleNetwork}
                togglePoolType={togglePoolType}
              />
            )}
          </VStack>

          <Stack
            align={{ base: 'end', sm: 'center' }}
            direction="row"
            w={{ base: 'full', md: 'auto' }}
          >
            <PortfolioFilters
              selectedNetworks={selectedNetworks}
              selectedPoolTypes={selectedPoolTypes}
            />
          </Stack>
        </Stack>

        {deprecatedChainPools > 0 && (
          <BalAlert
            content={`You have ${deprecatedChainPools} affected ${deprecatedChainPools === 1 ? 'position' : 'positions'} on deprecated networks. Please remove your liquidity asap.`}
            status="warning"
            title={`Deprecated network notice on ${projectName}`}
          />
        )}

        {isConnected ? (
          <Card
            alignItems="flex-start"
            left={{ base: '-4px', sm: '0' }}
            overflowX={{ base: 'auto', '2xl': 'hidden' }}
            overflowY="hidden"
            p={{ base: '0', sm: '0' }}
            position="relative"
            // fixing right padding for horizontal scroll on mobile
            pr={{ base: 'lg', sm: 'lg', md: 'lg', lg: '0' }}
            w={{ base: '100vw', lg: 'full' }}
          >
            <Box minW="max-content" w="full">
              <PortfolioTableLoadingGate
                currentSortingObj={currentSortingObj}
                setSorting={setSorting}
                sortedPools={sortedPools}
                tableRowProps={tableRowProps}
              />
            </Box>
          </Card>
        ) : (
          <Card
            alignItems="flex-start"
            left={{ base: '-4px', sm: '0' }}
            p={{ base: '0', sm: '0' }}
            position="relative"
            // fixing right padding for horizontal scroll on mobile
            pr={{ base: 'lg', sm: 'lg', md: 'lg', lg: '0' }}
            w={{ base: '100vw', lg: 'full' }}
          >
            <PortfolioTableHeader
              currentSortingObj={currentSortingObj}
              setCurrentSortingObj={setSorting}
              {...tableRowProps}
            />
            <Divider />
            <Center h="160px" rounded="lg" w="full">
              <Box>
                <ConnectWallet size="lg" variant="primary" />
              </Box>
            </Center>
          </Card>
        )}
        {hasTinyBalances && (
          <Checkbox
            isChecked={shouldFilterTinyBalances}
            onChange={() => {
              setShouldFilterTinyBalances(!shouldFilterTinyBalances)
            }}
            size="lg"
          >
            <Text fontSize="md" variant="secondary">
              Hide pools under $0.01
            </Text>
          </Checkbox>
        )}
      </VStack>
    </FadeInOnView>
  )
}

const PortfolioTableLoadingGate = memo(function PortfolioTableLoadingGate({
  currentSortingObj,
  setSorting,
  sortedPools,
  tableRowProps,
}: {
  currentSortingObj: ReturnType<typeof usePortfolioSorting>['currentSortingObj']
  setSorting: ReturnType<typeof usePortfolioSorting>['setSorting']
  sortedPools: ReturnType<typeof usePortfolioSorting>['sortedPools']
  tableRowProps: TableRowProps
}) {
  const { isLoadingPortfolio } = usePortfolio()

  if (isLoadingPortfolio) {
    return (
      <>
        <PortfolioTableHeader
          currentSortingObj={currentSortingObj}
          setCurrentSortingObj={setSorting}
          {...tableRowProps}
        />
        <Divider />
        {Array.from({ length: 5 }).map((_, i) => (
          <Box key={`skeleton-${i}`} px="xs" py="xs" w="full">
            <Skeleton height="68px" w="full" />
          </Box>
        ))}
      </>
    )
  }

  return (
    <LoadedPortfolioTableContent
      currentSortingObj={currentSortingObj}
      setSorting={setSorting}
      sortedPools={sortedPools}
      tableRowProps={tableRowProps}
    />
  )
})

const LoadedPortfolioTableContent = memo(function LoadedPortfolioTableContent({
  currentSortingObj,
  setSorting,
  sortedPools,
  tableRowProps,
}: {
  currentSortingObj: ReturnType<typeof usePortfolioSorting>['currentSortingObj']
  setSorting: ReturnType<typeof usePortfolioSorting>['setSorting']
  sortedPools: ReturnType<typeof usePortfolioSorting>['sortedPools']
  tableRowProps: TableRowProps
}) {
  return (
    <PaginatedTable
      alignItems="flex-start"
      getRowId={row => row.uniqueKey}
      items={sortedPools}
      left={{ base: '-4px', sm: '0' }}
      loading={false}
      noItemsFoundLabel="You have no current positions"
      paginationProps={undefined}
      position="relative"
      renderTableHeader={() => (
        <PortfolioTableHeader
          currentSortingObj={currentSortingObj}
          setCurrentSortingObj={setSorting}
          {...tableRowProps}
        />
      )}
      renderTableRow={({ item }) => {
        return <PortfolioTableRow keyValue={item.id} pool={item} {...tableRowProps} />
      }}
      showPagination={false}
    />
  )
})

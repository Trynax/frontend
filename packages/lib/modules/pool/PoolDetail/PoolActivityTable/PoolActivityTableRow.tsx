import {
  Box,
  Grid,
  GridItem,
  GridProps,
  HStack,
  Image,
  Text,
  Link,
  useTheme,
  Badge,
  BadgeProps,
} from '@chakra-ui/react'
import { useCurrency } from '@repo/lib/shared/hooks/useCurrency'
import FadeInOnView from '@repo/lib/shared/components/containers/FadeInOnView'
import { formatDistanceToNow, secondsToMilliseconds } from 'date-fns'
import { ArrowUpRight } from 'lucide-react'
import {
  PoolActivityAggregator,
  PoolActivityEl,
  PoolActivityTokens,
} from '../PoolActivity/poolActivity.types'
import { TokenIcon } from '@repo/lib/modules/tokens/TokenIcon'
import { fNum } from '@repo/lib/shared/utils/numbers'
import React from 'react'
import { usePool } from '../../PoolProvider'
import { getBlockExplorerTxUrl } from '@repo/lib/shared/utils/blockExplorer'
import { EnsOrAddress } from '@repo/lib/modules/user/EnsOrAddress'
import { TooltipWithTouch } from '@repo/lib/shared/components/tooltips/TooltipWithTouch'
import { toSafeHttpsOrRelativeUrl } from '@repo/lib/shared/utils/strings'

interface Props extends GridProps {
  event: PoolActivityEl
  keyValue: number
}

function TransactionDetails({
  action,
  tokens,
  ...badgeProps
}: {
  action: 'swap' | 'add' | 'remove'
  tokens: PoolActivityTokens[]
} & BadgeProps) {
  const tokensWithAmount = tokens.filter(token => token.amount !== '0')

  return (
    <HStack wrap="wrap">
      {tokensWithAmount.map((token, index) => {
        return (
          <React.Fragment key={token.token?.address}>
            <Badge
              {...badgeProps}
              alignItems="center"
              bg="background.level3"
              borderRadius="full"
              display="flex"
              textTransform="none"
            >
              <HStack gap={['xs', 'sm']}>
                <TokenIcon
                  address={token.token?.address}
                  alt={token.token?.symbol || ''}
                  chain={token.token?.chain}
                  logoURI={token.token?.logoURI}
                  size={24}
                />
                <Text>{fNum('token', token.amount)}</Text>
              </HStack>
            </Badge>
            {tokensWithAmount.length > 1 && tokensWithAmount.length - 1 > index && (
              <Text>{action === 'swap' ? '→' : '+'}</Text>
            )}
          </React.Fragment>
        )
      })}
    </HStack>
  )
}

function AggregatorTag({ aggregators }: { aggregators: PoolActivityAggregator[] }) {
  const validAggregators = aggregators.flatMap(aggregator => {
    const safeLogoUrl = toSafeHttpsOrRelativeUrl(aggregator.logoUrl)
    return safeLogoUrl ? [{ aggregator, safeLogoUrl }] : []
  })

  if (validAggregators.length === 0) return null

  const label = `Swapped via ${validAggregators.map(({ aggregator }) => aggregator.name).join(' → ')}`
  const isStacked = validAggregators.length > 1

  return (
    <TooltipWithTouch label={label} placement="top">
      <Box
        _focusVisible={{
          outline: '2px solid',
          outlineColor: 'font.highlight',
          outlineOffset: '2px',
        }}
        alignItems="center"
        aria-label={label}
        as="button"
        cursor="pointer"
        display="inline-flex"
        flexShrink={0}
        rounded="full"
        type="button"
      >
        {validAggregators.map(({ aggregator, safeLogoUrl }, index) => (
          <Image
            alt=""
            aria-hidden="true"
            borderColor={isStacked ? 'background.level2' : 'border.base'}
            borderWidth={isStacked ? '1.5px' : 1}
            flexShrink={0}
            h="5"
            key={aggregator.id}
            minW="5"
            ml={index > 0 ? '-1.5' : undefined}
            position="relative"
            rounded="full"
            src={safeLogoUrl}
            w="5"
            zIndex={index + 1}
          />
        ))}
      </Box>
    </TooltipWithTouch>
  )
}

export function PoolActivityTableRow({ event, keyValue, ...rest }: Props) {
  const { toCurrency } = useCurrency()
  const theme = useTheme()
  const { chain } = usePool()

  const poolEvent = event[2]

  return (
    <FadeInOnView>
      <Box
        _hover={{
          bg: 'background.level0',
        }}
        key={keyValue}
        px={{ base: '0', sm: 'md' }}
        rounded="md"
        transition="all 0.2s ease-in-out"
        w="full"
      >
        <Grid {...rest} pr="4" py={{ base: 'ms', md: 'md' }}>
          <GridItem>
            <HStack gap="sm" justify="space-between" pr={{ base: '2', lg: '6' }} w="full">
              <Box minW="0" overflow="hidden">
                <EnsOrAddress chain={chain} userAddress={poolEvent.userAddress as `0x${string}`} />
              </Box>
              {poolEvent.action === 'swap' &&
                poolEvent.aggregators &&
                poolEvent.aggregators.length > 0 && (
                  <AggregatorTag aggregators={poolEvent.aggregators} />
                )}
            </HStack>
          </GridItem>
          <GridItem>
            <HStack>
              <Box
                backgroundImage={
                  theme.semanticTokens.colors.chart.pool.scatter[poolEvent.action].label
                }
                borderRadius="50%"
                display="inline-block"
                height="2"
                width="2"
              />
              <Text casing="capitalize">{poolEvent.action}</Text>
            </HStack>
          </GridItem>
          <GridItem>
            <TransactionDetails
              action={poolEvent.action}
              px="sm"
              py="2"
              tokens={poolEvent.tokens}
            />
          </GridItem>
          <GridItem textAlign="right">
            <Text>{toCurrency(poolEvent.usdValue)}</Text>
          </GridItem>
          <GridItem>
            <Link href={getBlockExplorerTxUrl(poolEvent.tx, chain)} isExternal>
              <HStack gap="0.5" justifyContent="flex-end">
                <Text>
                  {formatDistanceToNow(new Date(secondsToMilliseconds(event[0])), {
                    addSuffix: true,
                  })}
                </Text>
                <Text variant="secondary">
                  <ArrowUpRight size={12} />
                </Text>
              </HStack>
            </Link>
          </GridItem>
        </Grid>
      </Box>
    </FadeInOnView>
  )
}

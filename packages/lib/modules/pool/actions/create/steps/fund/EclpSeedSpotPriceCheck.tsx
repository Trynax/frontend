import { Card, CardBody, Checkbox, Divider, HStack, Text, VStack } from '@chakra-ui/react'
import { BalAlert } from '@repo/lib/shared/components/alerts/BalAlert'
import { fNum } from '@repo/lib/shared/utils/numbers'
import { SeededEclpSpotPriceResult } from './useEclpSeededSpotPrice'

type Props = {
  isGyroE: boolean
  result: SeededEclpSpotPriceResult | null
  isRateError: boolean
  hasBothAmounts: boolean
  token0Symbol: string
  token1Symbol: string
  hasAcceptedSpotPriceRisk: boolean
  onAcceptedSpotPriceRiskChange: (accepted: boolean) => void
}

function formatDeviation(deviationPercent: number): string {
  if (deviationPercent < 0.01) return '<0.01%'
  return `${deviationPercent.toFixed(2)}%`
}

export function EclpSeedSpotPriceCheck({
  isGyroE,
  result,
  isRateError,
  hasBothAmounts,
  token0Symbol,
  token1Symbol,
  hasAcceptedSpotPriceRisk,
  onAcceptedSpotPriceRiskChange,
}: Props) {
  if (!isGyroE) return null

  if (isRateError && hasBothAmounts) {
    return (
      <BalAlert
        content="Could not fetch one or more token rate providers, so the seeded spot price cannot be verified against live market prices."
        status="warning"
        title="Unable to verify seeded spot price"
      />
    )
  }

  if (!result) return null

  if ('error' in result) {
    return <BalAlert content={result.error} status="error" title="Invalid E-CLP seed amounts" />
  }

  const { seededSpotPrice, marketSpotPrice, deviationPercent, severity } = result
  const isWarning = severity === 'warning'
  const isAckRequired = severity === 'ack_required'
  const deviationLabel = deviationPercent !== null ? formatDeviation(deviationPercent) : null

  const borderColor = isAckRequired ? 'red.400' : isWarning ? 'orange.300' : 'transparent'

  const deviationColor = isAckRequired
    ? 'font.error'
    : isWarning
      ? 'font.warning'
      : 'font.secondary'

  return (
    <VStack align="start" spacing="md" w="full">
      <Card
        bg="background.level2"
        border="1px solid"
        borderColor={borderColor}
        shadow="sm"
        variant="level3"
        w="full"
      >
        <CardBody>
          <VStack align="start" spacing="xs" w="full">
            <HStack justify="space-between" w="full">
              <Text color="font.secondary" fontSize="sm">
                Seeded spot price
              </Text>
              <Text fontSize="sm" fontWeight="medium">
                1 {token0Symbol} = {fNum('tokenRatio', seededSpotPrice)} {token1Symbol}
              </Text>
            </HStack>

            <HStack justify="space-between" w="full">
              <Text color="font.secondary" fontSize="sm">
                Live market price
              </Text>
              <Text color="font.secondary" fontSize="sm">
                {marketSpotPrice
                  ? `1 ${token0Symbol} = ${fNum('tokenRatio', marketSpotPrice)} ${token1Symbol}`
                  : 'Unavailable'}
              </Text>
            </HStack>

            {deviationLabel && (
              <HStack justify="space-between" w="full">
                <Text color="font.secondary" fontSize="sm">
                  Price deviation
                </Text>
                <Text color={deviationColor} fontSize="sm" fontWeight="semibold">
                  {deviationLabel}
                </Text>
              </HStack>
            )}
          </VStack>
        </CardBody>
      </Card>

      {isWarning && deviationLabel && (
        <BalAlert
          content={`Your seed amounts imply a starting spot price that differs by ${deviationLabel} from the live market price. Double-check the seed ratio before initializing to avoid immediate arbitrage.`}
          status="warning"
          title="Seeded spot price differs from market price"
        />
      )}

      {isAckRequired && deviationLabel && (
        <>
          <BalAlert
            content={`Your seed amounts imply a starting spot price that differs by ${deviationLabel} from the live market price. Initializing far from market price can expose your initial liquidity to immediate arbitrage.`}
            status="warning"
            title="Seeded spot price is far from market price"
          />
          <Divider />
          <Checkbox
            alignItems="flex-start"
            isChecked={hasAcceptedSpotPriceRisk}
            onChange={e => onAcceptedSpotPriceRiskChange(e.target.checked)}
          >
            <Text lineHeight="1.3" sx={{ textWrap: 'pretty' }}>
              I understand the seeded spot price deviates by {deviationLabel} from the live market
              price and could expose initial liquidity to immediate arbitrage.
            </Text>
          </Checkbox>
        </>
      )}
    </VStack>
  )
}

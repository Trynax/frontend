import { useState } from 'react'
import { Box, Heading, VStack } from '@chakra-ui/react'
import { PoolCreationFormAction } from '../../PoolCreationFormAction'
import { usePoolCreationForm } from '../../PoolCreationFormProvider'
import { PoolCreationRiskCheckboxes } from './PoolCreationRiskCheckboxes'
import { SeedAmountProportions } from './SeedAmountProportions'
import { useTokenInputsValidation } from '@repo/lib/modules/tokens/TokenInputsValidationProvider'
import { isWeightedPool, isAutoRangePool, isCowPool, isEclpCreationDisabled } from '../../helpers'
import { useFormState, useWatch } from 'react-hook-form'
import { SeedPoolAlert } from './SeedPoolAlert'
import { SeedAmountInput } from './SeedAmountInput'
import { useEclpSeededSpotPrice } from './useEclpSeededSpotPrice'
import { EclpSeedSpotPriceCheck } from './EclpSeedSpotPriceCheck'

export function PoolFundStep() {
  const { poolAddress, poolCreationForm } = usePoolCreationForm()

  const [poolType, poolTokens, hasAcceptedTokenWeightsRisk] = useWatch({
    control: poolCreationForm.control,
    name: ['poolType', 'poolTokens', 'hasAcceptedTokenWeightsRisk'],
  })

  const { hasValidationErrors } = useTokenInputsValidation()
  const eclpSpotPriceCheck = useEclpSeededSpotPrice()
  const [acknowledgedSpotPriceKey, setAcknowledgedSpotPriceKey] = useState<string | null>(null)

  const hasAcceptedEclpSpotPriceRisk =
    acknowledgedSpotPriceKey === eclpSpotPriceCheck.acknowledgementKey

  const isEclpSpotPriceError = Boolean(
    eclpSpotPriceCheck.result && 'error' in eclpSpotPriceCheck.result
  )

  const isEclpSpotPriceAckRequired = Boolean(
    eclpSpotPriceCheck.result &&
    !('error' in eclpSpotPriceCheck.result) &&
    eclpSpotPriceCheck.result.severity === 'ack_required'
  )

  const isTokenAmountsValid = !hasValidationErrors || (isAutoRangePool(poolType) && !poolAddress)

  const isWeightRiskRequired = isWeightedPool(poolType) || isCowPool(poolType)

  const hasAcceptedRisks =
    (isWeightRiskRequired ? hasAcceptedTokenWeightsRisk : true) &&
    (isEclpSpotPriceAckRequired ? hasAcceptedEclpSpotPriceRisk : true)

  const formState = useFormState({ control: poolCreationForm.control })

  const isDisabled =
    !formState.isValid ||
    !hasAcceptedRisks ||
    !isTokenAmountsValid ||
    isEclpSpotPriceError ||
    isEclpCreationDisabled(poolType)

  const showTokenAmountInputs = !isAutoRangePool(poolType) || poolAddress

  return (
    <Box as="form" style={{ width: '100%' }}>
      <VStack align="start" spacing="lg" w="full">
        <Heading color="font.maxContrast" size="md">
          Seed initial pool liquidity
        </Heading>
        <SeedPoolAlert poolType={poolType} />
        {showTokenAmountInputs && (
          <>
            {poolTokens.map((token, idx) => (
              <SeedAmountInput
                idx={idx}
                key={idx}
                poolTokens={poolTokens}
                poolType={poolType}
                token={token}
              />
            ))}

            <SeedAmountProportions displayAlert />

            <EclpSeedSpotPriceCheck
              hasAcceptedSpotPriceRisk={hasAcceptedEclpSpotPriceRisk}
              hasBothAmounts={eclpSpotPriceCheck.hasBothAmounts}
              isGyroE={eclpSpotPriceCheck.isGyroE}
              isRateError={eclpSpotPriceCheck.isRateError}
              onAcceptedSpotPriceRiskChange={accepted =>
                setAcknowledgedSpotPriceKey(accepted ? eclpSpotPriceCheck.acknowledgementKey : null)
              }
              result={eclpSpotPriceCheck.result}
              token0Symbol={eclpSpotPriceCheck.token0Symbol}
              token1Symbol={eclpSpotPriceCheck.token1Symbol}
            />
          </>
        )}

        <PoolCreationRiskCheckboxes />

        <PoolCreationFormAction disabled={isDisabled} />
      </VStack>
    </Box>
  )
}

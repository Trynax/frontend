import { useEffect, useMemo } from 'react'
import { Address } from 'viem'
import { useWatch } from 'react-hook-form'
import { fNumCustom } from '@repo/lib/shared/utils/numbers'
import { usePoolCreationForm } from '../../PoolCreationFormProvider'
import { NUM_FORMAT } from '../../constants'
import { usePoolSpotPriceWithoutRate } from './usePoolSpotPriceWithoutRate'
import { resolveEclpTokenAddresses, validateEclpParams } from './useValidateEclpParams'

const BOUNDARY_FACTOR = 0.1 // 10%
const DEFAULT_SUGGESTED_LAMBDA = '100'

const SUGGESTED_LAMBDA_CANDIDATES = [
  '100',
  '1000',
  '10000',
  '100000',
  '1000000',
  '10000000',
  '100000000',
] as const

/**
 * Selects the smallest power-of-10 stretching factor (starting at 100) that satisfies
 * on-chain E-CLP validation for the suggested range. Pairs priced far from 1 (e.g. WBTC/USDC
 * or USDC/WBTC) require higher λ to keep the invariant denominator within on-chain limits.
 */
export function getSuggestedGyroEclpLambda({
  alpha,
  beta,
  peakPrice,
  token0Address,
  token1Address,
}: {
  alpha: string
  beta: string
  peakPrice: string
  token0Address?: Address
  token1Address?: Address
}): string {
  if (!alpha || !beta || !peakPrice) return DEFAULT_SUGGESTED_LAMBDA

  for (const candidate of SUGGESTED_LAMBDA_CANDIDATES) {
    const { errorMessage } = validateEclpParams({
      alpha,
      beta,
      peakPrice,
      lambda: candidate,
      token0Address,
      token1Address,
    })

    if (!errorMessage) return candidate
  }

  return DEFAULT_SUGGESTED_LAMBDA
}

export function useSuggestedGyroEclpConfig() {
  const { spotPriceWithoutRate, isRateLoading, isRateError } = usePoolSpotPriceWithoutRate()
  const { eclpConfigForm, poolCreationForm } = usePoolCreationForm()
  const formValues = useWatch({ control: eclpConfigForm.control })

  const [poolTokens, network] = useWatch({
    control: poolCreationForm.control,
    name: ['poolTokens', 'network'],
  })

  const isEmptyEclpConfig = Object.values(formValues).every(value => value === '')

  const hasValidSpotPrice =
    !isRateError && spotPriceWithoutRate.isFinite() && spotPriceWithoutRate.gt(0)

  const spotPriceKey = hasValidSpotPrice ? spotPriceWithoutRate.toString() : ''
  const rawToken0Address = poolTokens?.[0]?.address
  const rawToken1Address = poolTokens?.[1]?.address

  const suggestedEclpConfig = useMemo(() => {
    if (!hasValidSpotPrice) {
      return {
        alpha: '',
        beta: '',
        lambda: DEFAULT_SUGGESTED_LAMBDA,
        peakPrice: '',
      }
    }

    const alpha = fNumCustom(spotPriceWithoutRate.times(1 - BOUNDARY_FACTOR), NUM_FORMAT)
    const beta = fNumCustom(spotPriceWithoutRate.times(1 + BOUNDARY_FACTOR), NUM_FORMAT)
    const peakPrice = fNumCustom(spotPriceWithoutRate, NUM_FORMAT)

    const { token0Address, token1Address } = resolveEclpTokenAddresses(
      network,
      rawToken0Address,
      rawToken1Address
    )

    const lambda = getSuggestedGyroEclpLambda({
      alpha,
      beta,
      peakPrice,
      token0Address,
      token1Address,
    })

    return {
      alpha,
      beta,
      lambda,
      peakPrice,
    }
  }, [hasValidSpotPrice, spotPriceKey, network, rawToken0Address, rawToken1Address])

  useEffect(() => {
    if (hasValidSpotPrice && isEmptyEclpConfig && !isRateLoading) {
      eclpConfigForm.reset(suggestedEclpConfig)
    }
  }, [hasValidSpotPrice, isEmptyEclpConfig, isRateLoading, suggestedEclpConfig])

  return suggestedEclpConfig
}

import { useMemo } from 'react'
import { GyroECLPMath } from '@frontier-fi/maths'
import {
  computeDerivedEclpParams,
  normalizeEclpParamsAndTokens,
  PoolType,
  TokenType,
} from '@frontier-fi/sdk'
import { Address, zeroAddress } from 'viem'
import { useWatch } from 'react-hook-form'
import type { AppChain } from '@repo/lib/shared/services/api/graphql-enums'
import { getNetworkConfig } from '@repo/lib/config/app.config'
import { isSameAddress } from '@repo/lib/shared/utils/addresses'
import { isBnParseable, parseAmount } from '@repo/lib/shared/utils/numbers'
import { usePoolCreationForm } from '../../PoolCreationFormProvider'
import {
  DEFAULT_DECIMALS,
  MAX_LAMBDA,
  MIN_ECLP_RELATIVE_SPREAD_INVERSE,
  MIN_LAMBDA,
} from '../../constants'
import { calculateRotationComponents } from './gyro.helpers'

export const NARROW_ECLP_SPREAD_WARNING =
  'Price range width is below 0.001% (0.1 bps). Very narrow ranges can quickly go out of range on small price moves — double-check α and β before deploying.'

export function isNarrowEclpRelativeSpread(alpha: bigint, beta: bigint): boolean {
  if (alpha <= 0n || beta <= alpha) return false
  return MIN_ECLP_RELATIVE_SPREAD_INVERSE * (beta - alpha) < alpha + beta
}

export function formatEclpValidationError(error: unknown): string {
  const rawMessage = error instanceof Error ? error.message : ''

  if (!rawMessage) return 'An unknown error occurred'

  if (rawMessage.includes('Normalized ECLP price bounds must satisfy 0 < alpha < beta')) {
    return 'Price bounds collapse after token sorting. Use a less extreme price range.'
  }

  if (rawMessage.includes('ECLP price bounds must satisfy 0 < alpha < beta')) {
    return 'Lower bound price (α) must be greater than 0 and less than upper bound price (β).'
  }

  if (rawMessage.includes('Duplicate token addresses')) {
    return 'Pool tokens must have distinct addresses.'
  }

  if (rawMessage.includes('lambda must be >=')) {
    return `Stretching factor (λ) must be between ${MIN_LAMBDA} and ${MAX_LAMBDA.toLocaleString('en-US')}.`
  }

  if (
    rawMessage.includes('Invariant denominator must be > 0') ||
    rawMessage.includes('mulDenominator must be >=')
  ) {
    return 'Stretching factor (λ) is too low for this price range and scale to meet on-chain numerical precision. Increase λ (especially for pairs priced far from 1) or widen the price range.'
  }

  if (
    rawMessage.includes('RotationVectorNotNormalized()') ||
    rawMessage.includes('DerivedTauBetaNotNormalized()') ||
    rawMessage.includes('DerivedDsqWrong()')
  ) {
    return 'Rotation parameters could not be normalized accurately. Adjust peak price or bounds.'
  }

  if (rawMessage.includes('alpha must be') || rawMessage.includes('beta must be')) {
    return 'Price bounds exceed the maximum supported on-chain range.'
  }

  if (
    rawMessage.includes('tauAlpha.y must be > 0') ||
    rawMessage.includes('tauBeta.y must be > 0') ||
    rawMessage.includes('tauBeta.x must be > tauAlpha.x') ||
    /^[uvwz] must be <=/.test(rawMessage)
  ) {
    return 'Derived E-CLP parameters failed on-chain precision limits. Widen the price range or adjust λ.'
  }

  if (
    rawMessage.includes('InvalidDecimalNumberError') ||
    rawMessage.includes('is not a valid decimal number')
  ) {
    return 'Enter valid decimal numbers (without scientific notation) for all E-CLP parameters.'
  }

  return rawMessage
}

export type ValidateEclpParamsInput = {
  alpha: string | undefined
  beta: string | undefined
  peakPrice: string | undefined
  lambda: string | undefined
  token0Address?: Address
  token1Address?: Address
}

export type ValidateEclpParamsResult = {
  errorMessage: string | null
  warningMessage: string | null
}

export function validateEclpParams({
  alpha,
  beta,
  peakPrice,
  lambda,
  token0Address,
  token1Address,
}: ValidateEclpParamsInput): ValidateEclpParamsResult {
  const { c, s } = calculateRotationComponents(peakPrice || '')

  if (
    !alpha ||
    !beta ||
    !lambda ||
    !isBnParseable(alpha) ||
    !isBnParseable(beta) ||
    !c ||
    !s ||
    !isBnParseable(lambda)
  ) {
    return { errorMessage: null, warningMessage: null }
  }

  try {
    const rawEclpParams = {
      alpha: parseAmount(alpha, DEFAULT_DECIMALS),
      beta: parseAmount(beta, DEFAULT_DECIMALS),
      c: parseAmount(c, DEFAULT_DECIMALS),
      s: parseAmount(s, DEFAULT_DECIMALS),
      lambda: parseAmount(lambda, DEFAULT_DECIMALS),
    }

    if (rawEclpParams.alpha <= 0n || rawEclpParams.beta <= 0n || rawEclpParams.lambda <= 0n) {
      return { errorMessage: 'E-CLP parameters must be greater than 0', warningMessage: null }
    }

    if (rawEclpParams.alpha >= rawEclpParams.beta) {
      return {
        errorMessage:
          'Lower bound price (α) must be greater than 0 and less than upper bound price (β).',
        warningMessage: null,
      }
    }

    const eclpParamsForDeploy =
      token0Address && token1Address
        ? normalizeEclpParamsAndTokens({
            tokens: [
              {
                address: token0Address,
                tokenType: TokenType.STANDARD,
                rateProvider: zeroAddress,
                paysYieldFees: false,
              },
              {
                address: token1Address,
                tokenType: TokenType.STANDARD,
                rateProvider: zeroAddress,
                paysYieldFees: false,
              },
            ],
            eclpParams: rawEclpParams,
          }).eclpParams
        : rawEclpParams

    GyroECLPMath.validateParams(eclpParamsForDeploy)
    computeDerivedEclpParams(eclpParamsForDeploy)

    const isNarrowRange =
      isNarrowEclpRelativeSpread(rawEclpParams.alpha, rawEclpParams.beta) ||
      isNarrowEclpRelativeSpread(eclpParamsForDeploy.alpha, eclpParamsForDeploy.beta)

    return {
      errorMessage: null,
      warningMessage: isNarrowRange ? NARROW_ECLP_SPREAD_WARNING : null,
    }
  } catch (error) {
    return {
      errorMessage: formatEclpValidationError(error),
      warningMessage: null,
    }
  }
}

export function resolveEclpTokenAddresses(
  network: AppChain | undefined,
  rawToken0Address: Address | undefined,
  rawToken1Address: Address | undefined
): { token0Address: Address | undefined; token1Address: Address | undefined } {
  if (!network || (!rawToken0Address && !rawToken1Address)) {
    return { token0Address: rawToken0Address, token1Address: rawToken1Address }
  }

  const { tokens } = getNetworkConfig(network)
  const nativeAsset = tokens.nativeAsset.address
  const wNativeAsset = tokens.addresses.wNativeAsset

  const resolveAddress = (address: Address | undefined): Address | undefined => {
    if (!address) return undefined
    return isSameAddress(address, nativeAsset) ? wNativeAsset : address
  }

  return {
    token0Address: resolveAddress(rawToken0Address),
    token1Address: resolveAddress(rawToken1Address),
  }
}

export function useValidateEclpParams() {
  const { eclpConfigForm, poolCreationForm } = usePoolCreationForm()

  const [poolType, poolTokens, network] = useWatch({
    control: poolCreationForm.control,
    name: ['poolType', 'poolTokens', 'network'],
  })

  const [alpha, beta, peakPrice, lambda] = useWatch({
    control: eclpConfigForm.control,
    name: ['alpha', 'beta', 'peakPrice', 'lambda'],
  })

  const rawToken0Address = poolTokens?.[0]?.address
  const rawToken1Address = poolTokens?.[1]?.address

  const { token0Address, token1Address } = useMemo(
    () => resolveEclpTokenAddresses(network, rawToken0Address, rawToken1Address),
    [network, rawToken0Address, rawToken1Address]
  )

  const { errorMessage, warningMessage } = useMemo(() => {
    if (poolType !== PoolType.GyroE) {
      return { errorMessage: null, warningMessage: null }
    }

    return validateEclpParams({
      alpha,
      beta,
      peakPrice,
      lambda,
      token0Address,
      token1Address,
    })
  }, [alpha, beta, peakPrice, lambda, poolType, token0Address, token1Address])

  return { errorMessage, warningMessage, isEclpParamsValid: !errorMessage }
}

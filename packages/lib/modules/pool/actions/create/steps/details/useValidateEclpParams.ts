import { useMemo } from 'react'
import { GyroECLPMath } from '@frontier-fi/maths'
import {
  computeDerivedEclpParams,
  normalizeEclpParamsAndTokens,
  PoolType,
  TokenType,
} from '@frontier-fi/sdk'
import { zeroAddress } from 'viem'
import { usePoolCreationForm } from '../../PoolCreationFormProvider'
import { DEFAULT_DECIMALS } from '../../constants'
import { useWatch } from 'react-hook-form'
import { calculateRotationComponents } from './gyro.helpers'
import { isBnParseable, parseAmount } from '@repo/lib/shared/utils/numbers'

export function useValidateEclpParams() {
  const { eclpConfigForm, poolCreationForm } = usePoolCreationForm()

  const [poolType, poolTokens] = useWatch({
    control: poolCreationForm.control,
    name: ['poolType', 'poolTokens'],
  })

  const [alpha, beta, peakPrice, lambda] = useWatch({
    control: eclpConfigForm.control,
    name: ['alpha', 'beta', 'peakPrice', 'lambda'],
  })

  const { c, s } = calculateRotationComponents(peakPrice || '')
  const token0Address = poolTokens?.[0]?.address
  const token1Address = poolTokens?.[1]?.address

  const errorMessage = useMemo(() => {
    if (poolType !== PoolType.GyroE) return null

    if (!isBnParseable(alpha) || !isBnParseable(beta) || !c || !s || !isBnParseable(lambda)) {
      return null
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
        return 'E-CLP parameters must be greater than 0'
      }

      GyroECLPMath.validateParams(rawEclpParams)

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
      const derivedParams = computeDerivedEclpParams(eclpParamsForDeploy)
      GyroECLPMath.validateDerivedParams(eclpParamsForDeploy, derivedParams)
      return null
    } catch (error) {
      return error instanceof Error ? error.message : 'An unknown error occurred'
    }
  }, [alpha, beta, c, s, lambda, poolType, token0Address, token1Address])

  return { errorMessage, isEclpParamsValid: !errorMessage }
}

import { usePoolCreationForm } from '../../PoolCreationFormProvider'
import { usePoolSpotPriceWithoutRate } from '../details/usePoolSpotPriceWithoutRate'
import { isGyroEllipticPool } from '../../helpers'
import { useWatch } from 'react-hook-form'
import { calculateRotationComponents } from '../details/gyro.helpers'

export type CalculateGyroEclpInitAmountsRatioParams = {
  alpha: string | number | undefined
  beta: string | number | undefined
  peakPrice: string | number | undefined
  lambda: string | number | undefined
  spotPriceWithoutRate: number
  rateTokenA: string | number | undefined
  rateTokenB: string | number | undefined
}

/**
 * Computes the proportional raw seed amount ratio `rawAmountTokenA / rawAmountTokenB`
 * in form token order (`poolTokens[0]` / `poolTokens[1]`) so initializing the E-CLP pool
 * lands on the rate-adjusted spot price `spotPriceWithoutRate`.
 *
 * Gyro E-CLP curve math operates in rate-scaled (underlying) reserve space where
 * `balanceScaled = balanceRaw * rate`, so converting scaled curve reserves back to raw
 * token seed inputs requires dividing by each token's rate:
 *   rawA = xScaled / rateA
 *   rawB = yScaled / rateB
 */
export function calculateGyroEclpInitAmountsRatio({
  alpha: alphaInput,
  beta: betaInput,
  peakPrice,
  lambda: lambdaInput,
  spotPriceWithoutRate,
  rateTokenA,
  rateTokenB,
}: CalculateGyroEclpInitAmountsRatioParams): number | undefined {
  const alpha = Number(alphaInput)
  const beta = Number(betaInput)
  const { c: cStr, s: sStr } = calculateRotationComponents(peakPrice ? String(peakPrice) : '')
  const c = Number(cStr)
  const s = Number(sStr)
  const lambda = Number(lambdaInput)
  const rateA = Number(rateTokenA)
  const rateB = Number(rateTokenB)

  const hasValidParams =
    Number.isFinite(alpha) &&
    Number.isFinite(beta) &&
    Number.isFinite(c) &&
    Number.isFinite(s) &&
    Number.isFinite(lambda) &&
    Number.isFinite(rateA) &&
    Number.isFinite(rateB) &&
    Number.isFinite(spotPriceWithoutRate) &&
    alpha > 0 &&
    beta > alpha &&
    c > 0 &&
    s > 0 &&
    lambda > 0 &&
    rateA > 0 &&
    rateB > 0 &&
    spotPriceWithoutRate > alpha &&
    spotPriceWithoutRate < beta

  if (!hasValidParams) return undefined

  const tauAlpha = getTau(alpha, c, s, lambda)
  const tauBeta = getTau(beta, c, s, lambda)
  const tauSpotPrice = getTau(spotPriceWithoutRate, c, s, lambda)

  const scaledAmountTokenA =
    c * lambda * tauBeta[0] + s * tauBeta[1] - (c * lambda * tauSpotPrice[0] + s * tauSpotPrice[1])

  const scaledAmountTokenB =
    -s * lambda * tauAlpha[0] +
    c * tauAlpha[1] -
    (-s * lambda * tauSpotPrice[0] + c * tauSpotPrice[1])

  if (
    !Number.isFinite(scaledAmountTokenA) ||
    !Number.isFinite(scaledAmountTokenB) ||
    scaledAmountTokenA <= 0 ||
    scaledAmountTokenB <= 0
  ) {
    return undefined
  }

  const rawAmountTokenA = scaledAmountTokenA / rateA
  const rawAmountTokenB = scaledAmountTokenB / rateB
  const ratio = rawAmountTokenA / rawAmountTokenB

  return Number.isFinite(ratio) && ratio > 0 ? ratio : undefined
}

export function useGyroEclpInitAmountsRatio() {
  const { spotPriceWithoutRate, rateTokenA, rateTokenB, isRateLoading, isRateError } =
    usePoolSpotPriceWithoutRate()

  const { eclpConfigForm, poolCreationForm } = usePoolCreationForm()
  const [poolType] = useWatch({ control: poolCreationForm.control, name: ['poolType'] })
  const eclpParams = useWatch({ control: eclpConfigForm.control })

  if (
    !isGyroEllipticPool(poolType) ||
    isRateLoading ||
    isRateError ||
    !spotPriceWithoutRate.isFinite() ||
    !spotPriceWithoutRate.gt(0)
  ) {
    return undefined
  }

  return calculateGyroEclpInitAmountsRatio({
    alpha: eclpParams.alpha,
    beta: eclpParams.beta,
    peakPrice: eclpParams.peakPrice,
    lambda: eclpParams.lambda,
    spotPriceWithoutRate: spotPriceWithoutRate.toNumber(),
    rateTokenA,
    rateTokenB,
  })
}

function getTau(price: number, c: number, s: number, lambda: number): [number, number] {
  const dSq = c * c + s * s
  const d = Math.sqrt(dSq)

  const dPrice =
    1 /
    Math.sqrt(
      Math.pow(c / d + (price * s) / d, 2) / (lambda * lambda) +
        Math.pow((price * c) / d - s / d, 2)
    )

  return [(price * c - s) * dPrice, ((c + s * price) * dPrice) / lambda]
}

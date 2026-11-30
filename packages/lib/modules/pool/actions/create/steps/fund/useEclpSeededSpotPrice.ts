import { useMemo } from 'react'
import BigNumber from 'bignumber.js'
import { GyroECLPMath, MathSol, WAD } from '@frontier-fi/maths'
import { computeDerivedEclpParams, normalizeEclpParamsAndTokens, TokenType } from '@frontier-fi/sdk'
import { Address, formatUnits, zeroAddress } from 'viem'
import { useWatch } from 'react-hook-form'
import { getNetworkConfig } from '@repo/lib/config/app.config'
import { isSameAddress } from '@repo/lib/shared/utils/addresses'
import { bn, isBnParseable, parseAmount } from '@repo/lib/shared/utils/numbers'
import { usePoolCreationForm } from '../../PoolCreationFormProvider'
import {
  DEFAULT_DECIMALS,
  ECLP_SEED_SPOT_PRICE_ACK_PERCENT,
  ECLP_SEED_SPOT_PRICE_WARN_PERCENT,
} from '../../constants'
import { isGyroEllipticPool } from '../../helpers'
import { calculateRotationComponents } from '../details/gyro.helpers'
import { usePoolSpotPriceWithoutRate } from '../details/usePoolSpotPriceWithoutRate'
import { formatEclpValidationError } from '../details/useValidateEclpParams'

export type SeededEclpSpotPriceSeverity = 'ok' | 'warning' | 'ack_required' | 'no_market_price'

export type SeededEclpSpotPriceResult =
  | {
      seededSpotPrice: BigNumber
      marketSpotPrice: BigNumber | null
      deviationPercent: number | null
      severity: SeededEclpSpotPriceSeverity
    }
  | {
      error: string
    }

export type CalculateSeededEclpSpotPriceParams = {
  token0Address: Address | undefined
  token1Address: Address | undefined
  amount0: string | undefined
  amount1: string | undefined
  decimals0: number | undefined
  decimals1: number | undefined
  rate0: bigint
  rate1: bigint
  usdPrice0: string | number | undefined
  usdPrice1: string | number | undefined
  alpha: string | undefined
  beta: string | undefined
  peakPrice: string | undefined
  lambda: string | undefined
}

function formatSeededSpotPriceError(error: unknown): string {
  const errorName = error instanceof Error ? error.name : ''
  const rawMessage = error instanceof Error ? error.message : ''

  if (
    errorName.includes('MaxBalancesExceeded') ||
    rawMessage.includes('MaxBalancesExceeded') ||
    rawMessage.includes('Max assets exceeded')
  ) {
    return 'Seed amounts exceed the maximum supported on-chain pool balance.'
  }

  if (
    errorName.includes('MaxInvariantExceeded') ||
    rawMessage.includes('MaxInvariantExceeded') ||
    rawMessage.includes('Max invariant exceeded')
  ) {
    return 'Seed amounts exceed the maximum supported on-chain invariant.'
  }

  return formatEclpValidationError(error)
}

/**
 * Computes the exact on-chain Gyro E-CLP spot price implied by the user's entered seed
 * amounts (in form token order: raw token1 per 1 raw token0) and compares it against the
 * live market price ratio (`usdPrice0 / usdPrice1`).
 */
export function calculateSeededEclpSpotPrice({
  token0Address,
  token1Address,
  amount0,
  amount1,
  decimals0,
  decimals1,
  rate0,
  rate1,
  usdPrice0,
  usdPrice1,
  alpha,
  beta,
  peakPrice,
  lambda,
}: CalculateSeededEclpSpotPriceParams): SeededEclpSpotPriceResult | null {
  if (
    !token0Address ||
    !token1Address ||
    decimals0 === undefined ||
    decimals1 === undefined ||
    rate0 <= 0n ||
    rate1 <= 0n ||
    !isBnParseable(amount0) ||
    !isBnParseable(amount1) ||
    !bn(amount0!).gt(0) ||
    !bn(amount1!).gt(0)
  ) {
    return null
  }

  const { c, s } = calculateRotationComponents(peakPrice || '')

  if (!isBnParseable(alpha) || !isBnParseable(beta) || !c || !s || !isBnParseable(lambda)) {
    return null
  }

  try {
    const rawWei0 = parseAmount(amount0!, decimals0)
    const rawWei1 = parseAmount(amount1!, decimals1)
    if (rawWei0 <= 0n || rawWei1 <= 0n) return null

    const norm0 = (rawWei0 * WAD) / 10n ** BigInt(decimals0)
    const norm1 = (rawWei1 * WAD) / 10n ** BigInt(decimals1)
    if (norm0 <= 0n || norm1 <= 0n) return null

    const scaled0 = MathSol.mulDownFixed(norm0, rate0)
    const scaled1 = MathSol.mulDownFixed(norm1, rate1)
    if (scaled0 <= 0n || scaled1 <= 0n) return null

    const rawEclpParams = {
      alpha: parseAmount(alpha!, DEFAULT_DECIMALS),
      beta: parseAmount(beta!, DEFAULT_DECIMALS),
      c: parseAmount(c, DEFAULT_DECIMALS),
      s: parseAmount(s, DEFAULT_DECIMALS),
      lambda: parseAmount(lambda!, DEFAULT_DECIMALS),
    }

    const { tokens: sortedTokens, eclpParams: sortedParams } = normalizeEclpParamsAndTokens({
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
    })

    GyroECLPMath.validateParams(sortedParams)
    const derivedParams = computeDerivedEclpParams(sortedParams)

    const isSwapped = !isSameAddress(sortedTokens[0]!.address, token0Address)

    const sortedScaledBalances: [bigint, bigint] = isSwapped
      ? [scaled1, scaled0]
      : [scaled0, scaled1]

    const [invariant] = GyroECLPMath.calculateInvariantWithError(
      sortedScaledBalances,
      sortedParams,
      derivedParams
    )

    const spot0in1 = GyroECLPMath.calcSpotPrice0in1(
      sortedScaledBalances,
      sortedParams,
      derivedParams,
      invariant
    )

    if (spot0in1 <= 0n) return null

    // spot0in1 is normalized (Vault-scaled) price of sortedToken0 in sortedToken1
    const normalizedSortedSpot = bn(formatUnits(spot0in1, DEFAULT_DECIMALS))
    if (!normalizedSortedSpot.isFinite() || !normalizedSortedSpot.gt(0)) return null

    const normalizedFormSpot = isSwapped ? bn(1).div(normalizedSortedSpot) : normalizedSortedSpot

    // Convert normalized (underlying) price back to raw token ratio:
    //   d(raw1) / d(raw0) = (d(scaled1) / d(scaled0)) * (rate0 / rate1)
    const seededSpotPrice = normalizedFormSpot
      .times(formatUnits(rate0, DEFAULT_DECIMALS))
      .div(formatUnits(rate1, DEFAULT_DECIMALS))

    if (!seededSpotPrice.isFinite() || !seededSpotPrice.gt(0)) return null

    const hasMarketPrices =
      isBnParseable(usdPrice0) &&
      isBnParseable(usdPrice1) &&
      bn(usdPrice0!).isFinite() &&
      bn(usdPrice1!).isFinite() &&
      bn(usdPrice0!).gt(0) &&
      bn(usdPrice1!).gt(0)

    if (!hasMarketPrices) {
      return {
        seededSpotPrice,
        marketSpotPrice: null,
        deviationPercent: null,
        severity: 'no_market_price',
      }
    }

    const marketSpotPrice = bn(usdPrice0!).div(usdPrice1!)

    if (!marketSpotPrice.isFinite() || !marketSpotPrice.gt(0)) {
      return {
        seededSpotPrice,
        marketSpotPrice: null,
        deviationPercent: null,
        severity: 'no_market_price',
      }
    }

    const deviationPercent = seededSpotPrice
      .minus(marketSpotPrice)
      .abs()
      .div(marketSpotPrice)
      .times(100)
      .toNumber()

    if (!Number.isFinite(deviationPercent)) {
      return {
        seededSpotPrice,
        marketSpotPrice: null,
        deviationPercent: null,
        severity: 'no_market_price',
      }
    }

    const severity: SeededEclpSpotPriceSeverity =
      deviationPercent > ECLP_SEED_SPOT_PRICE_ACK_PERCENT
        ? 'ack_required'
        : deviationPercent > ECLP_SEED_SPOT_PRICE_WARN_PERCENT
          ? 'warning'
          : 'ok'

    return {
      seededSpotPrice,
      marketSpotPrice,
      deviationPercent,
      severity,
    }
  } catch (error) {
    return {
      error: formatSeededSpotPriceError(error),
    }
  }
}

export function useEclpSeededSpotPrice() {
  const { eclpConfigForm, poolCreationForm } = usePoolCreationForm()

  const [poolType, poolTokens, network] = useWatch({
    control: poolCreationForm.control,
    name: ['poolType', 'poolTokens', 'network'],
  })

  const [alpha, beta, peakPrice, lambda] = useWatch({
    control: eclpConfigForm.control,
    name: ['alpha', 'beta', 'peakPrice', 'lambda'],
  })

  const {
    rateTokenABigInt,
    rateTokenBBigInt,
    priceTokenA,
    priceTokenB,
    isRateLoading,
    isRateError,
  } = usePoolSpotPriceWithoutRate()

  const isGyroE = isGyroEllipticPool(poolType)
  const token0 = poolTokens?.[0]
  const token1 = poolTokens?.[1]

  const { resolvedAddress0, resolvedAddress1 } = useMemo(() => {
    if (!network || (!token0?.address && !token1?.address)) {
      return { resolvedAddress0: token0?.address, resolvedAddress1: token1?.address }
    }

    const { tokens } = getNetworkConfig(network)
    const nativeAsset = tokens.nativeAsset.address
    const wNativeAsset = tokens.addresses.wNativeAsset

    const resolveAddress = (address: Address | undefined): Address | undefined => {
      if (!address) return undefined
      return isSameAddress(address, nativeAsset) ? wNativeAsset : address
    }

    return {
      resolvedAddress0: resolveAddress(token0?.address),
      resolvedAddress1: resolveAddress(token1?.address),
    }
  }, [network, token0?.address, token1?.address])

  const result = useMemo(() => {
    if (!isGyroE || isRateLoading || isRateError) return null

    return calculateSeededEclpSpotPrice({
      token0Address: resolvedAddress0,
      token1Address: resolvedAddress1,
      amount0: token0?.amount,
      amount1: token1?.amount,
      decimals0: token0?.data?.decimals,
      decimals1: token1?.data?.decimals,
      rate0: rateTokenABigInt,
      rate1: rateTokenBBigInt,
      usdPrice0: priceTokenA,
      usdPrice1: priceTokenB,
      alpha,
      beta,
      peakPrice,
      lambda,
    })
  }, [
    isGyroE,
    isRateLoading,
    isRateError,
    resolvedAddress0,
    resolvedAddress1,
    token0?.amount,
    token1?.amount,
    token0?.data?.decimals,
    token1?.data?.decimals,
    rateTokenABigInt,
    rateTokenBBigInt,
    priceTokenA,
    priceTokenB,
    alpha,
    beta,
    peakPrice,
    lambda,
  ])

  const acknowledgementKey = [
    resolvedAddress0 ?? '',
    token0?.amount ?? '',
    resolvedAddress1 ?? '',
    token1?.amount ?? '',
    alpha ?? '',
    beta ?? '',
    peakPrice ?? '',
    lambda ?? '',
  ].join(':')

  const hasBothAmounts =
    isBnParseable(token0?.amount) &&
    isBnParseable(token1?.amount) &&
    bn(token0!.amount).gt(0) &&
    bn(token1!.amount).gt(0)

  return {
    isGyroE,
    result,
    isRateLoading,
    isRateError,
    hasBothAmounts,
    token0Symbol: token0?.data?.symbol ?? 'Token 1',
    token1Symbol: token1?.data?.symbol ?? 'Token 2',
    acknowledgementKey,
  }
}

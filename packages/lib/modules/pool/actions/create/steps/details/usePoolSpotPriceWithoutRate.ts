import { useTokens } from '@repo/lib/modules/tokens/TokensProvider'
import { usePoolCreationForm } from '../../PoolCreationFormProvider'
import { bn, isBnParseable } from '@repo/lib/shared/utils/numbers'
import { useRateProvider } from '../tokens/useRateProvider'
import { formatUnits, zeroAddress } from 'viem'
import { useWatch } from 'react-hook-form'

/**
 * @returns the current price of the pool in terms of underlying tokens
 */
export function usePoolSpotPriceWithoutRate() {
  const { poolCreationForm } = usePoolCreationForm()

  const [poolTokens, network] = useWatch({
    control: poolCreationForm.control,
    name: ['poolTokens', 'network'],
  })

  const { priceFor } = useTokens()

  const tokenA = poolTokens[0]
  const tokenB = poolTokens[1]

  const priceTokenA = tokenA?.usdPrice || priceFor(tokenA?.address || '', network)
  const priceTokenB = tokenB?.usdPrice || priceFor(tokenB?.address || '', network)

  const {
    rate: rawRateTokenA,
    isRatePending: isRateAPending,
    isRateError: isRateAError,
  } = useRateProvider(tokenA?.rateProvider, network)

  const {
    rate: rawRateTokenB,
    isRatePending: isRateBPending,
    isRateError: isRateBError,
  } = useRateProvider(tokenB?.rateProvider, network)

  // Rate is loading if a token has a rate provider and the rate hasn't loaded yet
  const hasRateProviderA = Boolean(tokenA?.rateProvider && tokenA.rateProvider !== zeroAddress)
  const hasRateProviderB = Boolean(tokenB?.rateProvider && tokenB.rateProvider !== zeroAddress)
  const isRateLoading = (hasRateProviderA && isRateAPending) || (hasRateProviderB && isRateBPending)

  // If a configured rate provider fails or returns 0, never silently fall back to rate = 1
  const isRateError =
    (hasRateProviderA &&
      !isRateAPending &&
      (isRateAError || !rawRateTokenA || rawRateTokenA <= 0n)) ||
    (hasRateProviderB && !isRateBPending && (isRateBError || !rawRateTokenB || rawRateTokenB <= 0n))

  // if token has no rate provider, the rate is simply '1'
  const rateTokenABigInt = rawRateTokenA && rawRateTokenA > 0n ? rawRateTokenA : 10n ** 18n
  const rateTokenBBigInt = rawRateTokenB && rawRateTokenB > 0n ? rawRateTokenB : 10n ** 18n
  const rateTokenA = rawRateTokenA && rawRateTokenA > 0n ? formatUnits(rawRateTokenA, 18) : '1'
  const rateTokenB = rawRateTokenB && rawRateTokenB > 0n ? formatUnits(rawRateTokenB, 18) : '1'

  // always scale wrapped token usd price to underlying token usd price
  const adjustedPriceTokenA = bn(isBnParseable(priceTokenA) ? priceTokenA : 0).div(rateTokenA)
  const adjustedPriceTokenB = bn(isBnParseable(priceTokenB) ? priceTokenB : 0).div(rateTokenB)

  const spotPriceWithoutRate = isRateError
    ? bn(0).div(0)
    : adjustedPriceTokenA.div(adjustedPriceTokenB)

  return {
    spotPriceWithoutRate,
    rateTokenA,
    rateTokenB,
    rateTokenABigInt,
    rateTokenBBigInt,
    priceTokenA,
    priceTokenB,
    isRateLoading,
    isRateError,
  }
}

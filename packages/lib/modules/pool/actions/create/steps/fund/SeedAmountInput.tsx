import BigNumber from 'bignumber.js'
import { PoolCreationToken, SupportedPoolTypes } from '../../types'
import { useEffect } from 'react'
import { useGyroEclpInitAmountsRatio } from './useGyroEclpInitAmountsRatio'
import { isGyroEllipticPool } from '../../helpers'
import { TokenInput } from '@repo/lib/modules/tokens/TokenInput/TokenInput'
import { usePoolCreationForm } from '../../PoolCreationFormProvider'
import { useWatch } from 'react-hook-form'
import { VStack, Text } from '@chakra-ui/react'
import { useTokenInputsValidation } from '@repo/lib/modules/tokens/TokenInputsValidationProvider'
import { validatePoolTokens } from '../../validatePoolCreationForm'
import { bn, isBnParseable } from '@repo/lib/shared/utils/numbers'
import { DEFAULT_DECIMALS } from '../../constants'

export function calculateEclpAutofillAmount({
  amount,
  idx,
  eclpInitAmountsRatio,
  otherTokenDecimals = DEFAULT_DECIMALS,
}: {
  amount: string
  idx: number
  eclpInitAmountsRatio: number
  otherTokenDecimals?: number
}): string | undefined {
  if (amount === '') return ''
  if (!isBnParseable(amount)) return undefined

  const referenceAmount = bn(amount)
  if (!referenceAmount.isFinite() || referenceAmount.lt(0)) return undefined
  if (referenceAmount.isZero()) return '0'

  // eclpInitAmountsRatio is rawAmount(poolTokens[0]) / rawAmount(poolTokens[1]) in form order
  const otherTokenAmount =
    idx === 0
      ? referenceAmount.div(eclpInitAmountsRatio)
      : referenceAmount.times(eclpInitAmountsRatio)

  if (!otherTokenAmount.isFinite() || otherTokenAmount.lt(0)) return undefined

  // Format as a fixed-point decimal string capped at the other token's decimals so small
  // amounts never serialize into scientific notation (e.g. "1.7e-7") that breaks parseUnits.
  return otherTokenAmount.decimalPlaces(otherTokenDecimals, BigNumber.ROUND_HALF_UP).toFixed()
}

interface TokenAmountInputProps {
  token: PoolCreationToken
  idx: number
  poolType: SupportedPoolTypes
  poolTokens: PoolCreationToken[]
}

export function SeedAmountInput({ token, idx, poolType, poolTokens }: TokenAmountInputProps) {
  const { updatePoolToken, poolCreationForm } = usePoolCreationForm()
  const [network] = useWatch({ control: poolCreationForm.control, name: ['network'] })

  const eclpInitAmountsRatio = useGyroEclpInitAmountsRatio()

  const { setValidationError, removeValidationErrors } = useTokenInputsValidation()

  const otherTokenInputIdx = idx === 0 ? 1 : 0

  useEffect(() => {
    if (!token.address) return

    const { error, possibleErrors } = validatePoolTokens.hasAmountError(token, poolType)
    removeValidationErrors(token.address, possibleErrors)
    if (error) setValidationError(token.address, error)
  }, [token, poolType, setValidationError])

  const handleAmountChange = (idx: number, amount: string) => {
    if (
      isGyroEllipticPool(poolType) &&
      eclpInitAmountsRatio &&
      poolTokens[0]?.address &&
      poolTokens[1]?.address
    ) {
      const otherTokenAmount = calculateEclpAutofillAmount({
        amount,
        idx,
        eclpInitAmountsRatio,
        otherTokenDecimals: poolTokens[otherTokenInputIdx]?.data?.decimals,
      })

      if (otherTokenAmount !== undefined) {
        updatePoolToken(otherTokenInputIdx, { amount: otherTokenAmount })
      }
    }

    updatePoolToken(idx, { amount })
  }

  return (
    <VStack align="start" key={idx} spacing="sm" w="full">
      <Text fontWeight="bold">Token {idx + 1}</Text>
      <TokenInput
        apiToken={token.data}
        aria-label={`Token ${idx + 1}`}
        chain={network}
        customUsdPrice={isBnParseable(token.usdPrice) ? Number(token.usdPrice) : undefined}
        onChange={e => handleAmountChange(idx, e.currentTarget.value)}
        value={token.amount}
      />
    </VStack>
  )
}

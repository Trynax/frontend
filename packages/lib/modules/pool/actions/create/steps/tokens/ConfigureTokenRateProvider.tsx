import { useEffect, useState } from 'react'
import { Text, HStack, VStack, RadioGroup, Stack, Radio, Link, Box } from '@chakra-ui/react'
import { FormSubsection } from '@repo/lib/shared/components/inputs/FormSubsection'
import { InputWithError } from '@repo/lib/shared/components/inputs/InputWithError'
import { RateProviderOption } from '../../constants'
import { PoolCreationForm } from '../../types'
import { usePoolCreationForm } from '../../PoolCreationFormProvider'
import { Address, parseAbi, zeroAddress } from 'viem'
import { getChainId, getChainName, isDev } from '@repo/lib/config/app.config'
import { Control, Controller, FieldErrors, useFormState, useWatch } from 'react-hook-form'
import { BalAlert } from '@repo/lib/shared/components/alerts/BalAlert'
import { BlockExplorerLink } from '@repo/lib/shared/components/BlockExplorerLink'
import { ShareYieldFeesCheckbox } from './ShareYieldFeesCheckbox'
import { InfoIconPopover } from '../../InfoIconPopover'
import { usePublicClient } from 'wagmi'
import { PROJECT_CONFIG } from '@repo/lib/config/getProjectConfig'
import type { GqlChain } from '@repo/lib/shared/services/api/generated/graphql'
import type { GqlPriceRateProviderData } from '@repo/lib/shared/services/api/graphql-derived-types'
import { ArrowUpRight } from 'lucide-react'
import {
  isMarketRateProvider,
  isMarketRateProviderData,
} from '@repo/lib/modules/tokens/token.helpers'
import { getDefaultPaysYieldFees } from '../../helpers'

interface ConfigureTokenRateProviderProps {
  tokenIndex: number
  verifiedRateProviders: GqlPriceRateProviderData[]
}

export function ConfigureTokenRateProvider({
  tokenIndex,
  verifiedRateProviders,
}: ConfigureTokenRateProviderProps) {
  const { updatePoolToken, poolCreationForm } = usePoolCreationForm()
  const [isCustomSelected, setIsCustomSelected] = useState(false)

  const [poolTokens, network] = useWatch({
    control: poolCreationForm.control,
    name: ['poolTokens', 'network'],
  })

  const formState = useFormState({ control: poolCreationForm.control })

  const token = poolTokens?.[tokenIndex]
  const currentRateProvider = token?.rateProvider ?? ''

  const matchedVerifiedProvider = currentRateProvider
    ? verifiedRateProviders.find(
        provider => provider.address.toLowerCase() === currentRateProvider.toLowerCase()
      )
    : undefined

  const tokenForYieldDefault =
    token && matchedVerifiedProvider && token.data
      ? { ...token, data: { ...token.data, priceRateProviderData: matchedVerifiedProvider } }
      : token

  const defaultPaysYieldFees = tokenForYieldDefault
    ? getDefaultPaysYieldFees(tokenForYieldDefault)
    : false

  useEffect(() => {
    setIsCustomSelected(false)
  }, [token?.address])

  useEffect(() => {
    if (isDev || !token?.address) return

    if (token.paysYieldFees !== defaultPaysYieldFees) {
      updatePoolToken(tokenIndex, { paysYieldFees: defaultPaysYieldFees })
    }
  }, [defaultPaysYieldFees, token?.address, token?.paysYieldFees, tokenIndex])

  // Early return if token doesn't exist or has no address
  if (!token || !token.address) return null

  const { paysYieldFees } = token

  let rateProviderRadioValue = ''

  if (isCustomSelected) {
    rateProviderRadioValue = RateProviderOption.Custom
  } else if (currentRateProvider === zeroAddress) {
    rateProviderRadioValue = RateProviderOption.Null
  } else if (matchedVerifiedProvider) {
    rateProviderRadioValue = matchedVerifiedProvider.address.toLowerCase()
  } else if (currentRateProvider !== '') {
    rateProviderRadioValue = RateProviderOption.Custom
  }

  const handleRateProviderOptionChange = (value: string) => {
    let rateProvider: Address | '' = zeroAddress
    let nextPaysYieldFees = false
    let nextPriceRateProviderData: GqlPriceRateProviderData | null | undefined

    if (value === RateProviderOption.Null) {
      setIsCustomSelected(false)
      rateProvider = zeroAddress
      nextPaysYieldFees = false
      nextPriceRateProviderData = null
    } else if (value === RateProviderOption.Custom) {
      setIsCustomSelected(true)
      rateProvider = '' // to be updated by user input
      nextPaysYieldFees = false
      nextPriceRateProviderData = null
    } else {
      const selectedProvider = verifiedRateProviders.find(
        provider => provider.address.toLowerCase() === value.toLowerCase()
      )

      if (selectedProvider) {
        setIsCustomSelected(false)
        rateProvider = selectedProvider.address as Address
        nextPaysYieldFees = !isMarketRateProviderData(selectedProvider)
        nextPriceRateProviderData = selectedProvider
      }
    }

    const updatedTokens = poolCreationForm.getValues('poolTokens').map((poolToken, idx) => {
      if (idx !== tokenIndex) return { ...poolToken, amount: '' }

      const updatedData =
        poolToken.data && nextPriceRateProviderData !== undefined
          ? { ...poolToken.data, priceRateProviderData: nextPriceRateProviderData }
          : poolToken.data

      return {
        ...poolToken,
        rateProvider,
        paysYieldFees: nextPaysYieldFees,
        data: updatedData,
        amount: '',
      }
    })

    poolCreationForm.setValue('poolTokens', updatedTokens)

    // must trigger validation for text input since radio not kept in form state (instead we infer value for radio above)
    // Only trigger if token still exists
    if (poolTokens[tokenIndex]) {
      poolCreationForm.trigger(`poolTokens.${tokenIndex}.rateProvider`)
    }
  }

  const isCustomRateProvider = rateProviderRadioValue === RateProviderOption.Custom
  const isVerifiedRateProvider = Boolean(matchedVerifiedProvider) && !isCustomRateProvider
  const showYieldFeesToggle = isDev && (isCustomRateProvider || isVerifiedRateProvider)
  const hasMultipleVerifiedProviders = verifiedRateProviders.length > 1

  const hasSingleMarketRateProvider =
    verifiedRateProviders.length === 1 && isMarketRateProviderData(verifiedRateProviders[0])

  const needsRateProviderSelection = verifiedRateProviders.length > 0 && !rateProviderRadioValue

  const selectionWarningMessage = hasMultipleVerifiedProviders
    ? 'Multiple verified rate providers exist for this token (which may report in different units). Choose the one that matches your pool pair, or select No rate provider / Custom.'
    : hasSingleMarketRateProvider
      ? 'This verified rate provider is a market-rate oracle (reporting market price in another unit such as USD). Select it only if your pool is priced in that unit, or choose No rate provider / Custom.'
      : 'Select a rate provider option for this token.'

  return (
    <FormSubsection marginLeft={{ base: 2, sm: 4, md: 5 }}>
      <VStack align="start" spacing="sm" w="full">
        <HStack spacing="xs">
          <Text fontWeight="bold">Rate Provider</Text>
          <InfoIconPopover message="Tokens that accrue yield over time should use a rate provider" />
        </HStack>
        {needsRateProviderSelection && (
          <BalAlert content={selectionWarningMessage} status="warning" />
        )}
        <RadioGroup onChange={handleRateProviderOptionChange} value={rateProviderRadioValue}>
          <Stack spacing={3}>
            <Stack direction={{ base: 'column', md: 'row' }} spacing={{ base: 1, md: 'xs' }}>
              <Radio size="lg" value={RateProviderOption.Null}>
                <Text>No rate provider</Text>
              </Radio>
            </Stack>
            {verifiedRateProviders.map(provider => {
              const marketRateTag = isMarketRateProviderData(provider) ? ' (market rate)' : ''

              const label = hasMultipleVerifiedProviders
                ? `${provider.name || 'Verified rate provider'}${marketRateTag}`
                : provider.name
                  ? `Add verified rate provider (${provider.name})${marketRateTag}:`
                  : `Add the verified rate provider for this token${marketRateTag}:`

              return (
                <Stack
                  direction={{ base: 'column', md: 'row' }}
                  key={provider.address.toLowerCase()}
                  spacing={{ base: 1, md: 'xs' }}
                >
                  <Radio size="lg" value={provider.address.toLowerCase()}>
                    <Text>{label}</Text>
                  </Radio>
                  <Box pl={{ base: 7, md: 0 }}>
                    <BlockExplorerLink address={provider.address as Address} chain={network} />
                  </Box>
                </Stack>
              )
            })}
            <Stack direction={{ base: 'column', md: 'row' }} spacing={{ base: 1, md: 'xs' }}>
              <Radio size="lg" value={RateProviderOption.Custom}>
                <Text>Add custom rate provider</Text>
              </Radio>
            </Stack>
          </Stack>
        </RadioGroup>
      </VStack>

      {isCustomRateProvider && (
        <CustomRateProviderInput
          chainName={getChainName(network)}
          control={poolCreationForm.control}
          errors={formState.errors}
          isCustomRateProvider={isCustomRateProvider}
          network={network}
          tokenIndex={tokenIndex}
        />
      )}
      {showYieldFeesToggle && (
        <ShareYieldFeesCheckbox
          isMarketRateProvider={
            matchedVerifiedProvider
              ? isMarketRateProviderData(matchedVerifiedProvider)
              : isMarketRateProvider(token.data)
          }
          paysYieldFees={paysYieldFees}
          tokenIndex={tokenIndex}
        />
      )}
    </FormSubsection>
  )
}

interface CustomRateProviderInputProps {
  tokenIndex: number
  control: Control<PoolCreationForm>
  errors: FieldErrors<PoolCreationForm>
  chainName: string
  isCustomRateProvider: boolean
  network: GqlChain
}

function CustomRateProviderInput({
  tokenIndex,
  control,
  errors,
  chainName,
  network,
}: CustomRateProviderInputProps) {
  const { updatePoolToken, poolCreationForm } = usePoolCreationForm()
  const rateProviderErrors = errors.poolTokens?.[tokenIndex]?.rateProvider

  const clearSeedAmounts = () => {
    const tokens = poolCreationForm.getValues('poolTokens')

    tokens.forEach((poolToken, idx) => {
      if (poolToken.amount) poolCreationForm.setValue(`poolTokens.${idx}.amount`, '')
    })
  }

  async function paste() {
    const clipboardText = await navigator.clipboard.readText()
    updatePoolToken(tokenIndex, { rateProvider: clipboardText as Address })
    clearSeedAmounts()
    poolCreationForm.trigger(`poolTokens.${tokenIndex}.rateProvider`)
  }

  const publicClient = usePublicClient({ chainId: getChainId(network) })

  const validateRateProvider = async (address: string) => {
    if (address === zeroAddress) return true
    if (address === '') return 'Rate provider address is required'

    try {
      if (!publicClient) return 'missing public client for rate provider validation'

      const rate = await publicClient.readContract({
        address: address as Address,
        abi: parseAbi(['function getRate() external view returns (uint256)']),
        functionName: 'getRate',
        args: [],
      })

      if (!rate) return 'invalid rate provider address'
      return true
    } catch (error) {
      if (error && typeof error === 'object' && 'shortMessage' in error) {
        return (error as any).shortMessage
      }

      return 'unexpected error validating rate provider address'
    }
  }

  return (
    <VStack align="start" my="4" spacing="md" w="full">
      <VStack align="start" spacing="sm" w="full">
        <Controller
          control={control}
          name={`poolTokens.${tokenIndex}.rateProvider`}
          render={({ field }) => (
            <InputWithError
              error={rateProviderErrors?.message}
              isInvalid={!!rateProviderErrors}
              label={`Rate Provider address (on ${chainName})`}
              onChange={e => {
                field.onChange(e.target.value)
                clearSeedAmounts()
              }}
              pasteFn={paste}
              placeholder="0xba100000625a3754423978a60c9317c58a424e3D"
              tooltip="The contract you enter must have a function named getRate"
              value={field.value}
            />
          )}
          rules={{
            validate: validateRateProvider,
          }}
        />
      </VStack>

      <BalAlert
        content={
          <Text color="black">
            All new Rate Provider contracts must be approved before LPs can interact with the pool
            on the {PROJECT_CONFIG.projectName} UI.{' '}
            <Link
              _hover={{ transform: 'none !important', color: 'black !important' }}
              alignItems="center"
              color="black !important"
              display="inline-flex"
              gap="xs"
              href="https://docs.balancer.fi/partner-onboarding/onboarding-overview/rate-providers.html#what-are-the-requirements-for-a-rate-provider-contract"
              isExternal
              textDecoration="underline"
            >
              Learn more
              <ArrowUpRight size={14} />
            </Link>
          </Text>
        }
        status="warning"
      />
    </VStack>
  )
}

import { Button, HStack, IconButton, useDisclosure, Divider, Text, VStack } from '@chakra-ui/react'
import { ChevronLeftIcon } from '@chakra-ui/icons'
import { useUserAccount } from '@repo/lib/modules/web3/UserAccountProvider'
import { ConnectWallet } from '@repo/lib/modules/web3/ConnectWallet'
import { usePoolCreationForm } from './PoolCreationFormProvider'
import { PoolCreationModal } from './modal/PoolCreationModal'
import { useRef, useEffect } from 'react'
import { InvalidTotalWeightAlert } from './InvalidTotalWeightAlert'
import { useCopyToClipboard } from '@repo/lib/shared/hooks/useCopyToClipboard'
import { isAutoRangePool, isCowPool } from './helpers'
import { useFormState, useWatch } from 'react-hook-form'
import { isAddress, zeroAddress } from 'viem'

export function PoolCreationFormAction({ disabled }: { disabled?: boolean }) {
  const { poolAddress, poolCreationForm, goToNextStep, goToPreviousStep, isLastStep, isFirstStep } =
    usePoolCreationForm()

  const [poolTokens, poolType, network, poolHooksContract] = useWatch({
    control: poolCreationForm.control,
    name: ['poolTokens', 'poolType', 'network', 'poolHooksContract'],
  })

  const formState = useFormState({ control: poolCreationForm.control })
  const previewModalDisclosure = useDisclosure()
  const { isConnected } = useUserAccount()
  const nextBtn = useRef(null)
  const { copyToClipboard, isCopied } = useCopyToClipboard()

  const hasTokenAmounts = poolTokens.every(token => token.amount)

  useEffect(() => {
    // trigger modal close if AutoRange and token amounts have not been set
    if (poolAddress && isAutoRangePool(poolType) && !hasTokenAmounts) {
      previewModalDisclosure.onClose()
    }
  }, [poolAddress, poolType, hasTokenAmounts])

  if (!isConnected) return <ConnectWallet variant="primary" w="full" />

  const showBackButton = !isFirstStep && !poolAddress

  const invalidHookAddress =
    isLastStep && !poolAddress && !isAddress(poolHooksContract ?? zeroAddress)

  const canPreviewPool = isLastStep && !invalidHookAddress
  const isSubmitDisabled = disabled || !canPreviewPool

  const initializeUrl = `${window.location.origin}/create/${network}/${poolType}/${poolAddress}`

  return (
    <>
      <VStack spacing="lg" w="full">
        <Divider />

        <InvalidTotalWeightAlert />
        {invalidHookAddress && (
          <Text color="font.error">Return to Details and enter a valid pool hooks address.</Text>
        )}

        <HStack spacing="md" w="full">
          {showBackButton && (
            <IconButton
              aria-label="Back"
              icon={<ChevronLeftIcon h="8" w="8" />}
              onClick={goToPreviousStep}
              size="lg"
            />
          )}

          {poolAddress && !isCowPool(poolType) && (
            <Button
              onClick={() => copyToClipboard(initializeUrl)}
              size="lg"
              variant="secondary"
              w="full"
            >
              {isCopied ? 'Copied ✓' : 'Copy Link'}
            </Button>
          )}

          {isLastStep ? (
            <Button
              disabled={isSubmitDisabled}
              isDisabled={isSubmitDisabled}
              onClick={previewModalDisclosure.onOpen}
              size="lg"
              variant="primary"
              w="full"
            >
              {poolAddress ? 'Initialize Pool' : 'Create Pool'}
            </Button>
          ) : (
            <Button
              disabled={disabled}
              isDisabled={disabled}
              onClick={goToNextStep}
              size="lg"
              variant="primary"
              w="full"
            >
              Next
            </Button>
          )}
        </HStack>
      </VStack>

      {formState.isValid && canPreviewPool && (
        <PoolCreationModal
          finalFocusRef={nextBtn}
          isOpen={previewModalDisclosure.isOpen}
          onClose={previewModalDisclosure.onClose}
          onOpen={previewModalDisclosure.onOpen}
        />
      )}
    </>
  )
}

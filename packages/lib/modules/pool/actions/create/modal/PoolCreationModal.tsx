import { DesktopStepTracker } from '@repo/lib/modules/transactions/transaction-steps/step-tracker/DesktopStepTracker'
import {
  Button,
  Modal,
  ModalBody,
  ModalCloseButton,
  ModalContent,
  ModalProps,
  VStack,
} from '@chakra-ui/react'
import { RefObject, useEffect, useRef } from 'react'
import { TransactionModalHeader } from '@repo/lib/shared/components/modals/TransactionModalHeader'
import { SuccessOverlay } from '@repo/lib/shared/components/modals/SuccessOverlay'
import { useBreakpoints } from '@repo/lib/shared/hooks/useBreakpoints'
import { Address } from 'viem'
import { ActionModalFooter } from '@repo/lib/shared/components/modals/ActionModalFooter'
import { getChainId, getChainName } from '@repo/lib/config/app.config'
import { useShouldBatchTransactions } from '@repo/lib/modules/transactions/transaction-steps/tx-batch.hooks'
import { PoolSummary } from './PoolSummary'
import { getPoolPath } from '@repo/lib/modules/pool/pool.utils'
import { getGqlPoolType } from '../helpers'
import { useIsPoolInitialized } from '@repo/lib/modules/pool/queries/useIsPoolInitialized'
import { useCreatePoolInput } from './useCreatePoolInput'
import { usePoolCreationForm } from '../PoolCreationFormProvider'
import { useInitializePoolInput } from './useInitializePoolInput'
import { RestartPoolCreationModal } from './RestartPoolCreationModal'
import { useWatch } from 'react-hook-form'
import { usePoolCreationTransactions } from './usePoolCreationTransactions'

type PoolCreationModalProps = {
  isOpen: boolean
  onClose(): void
  onOpen(): void
  finalFocusRef?: RefObject<HTMLInputElement | null>
}

export function PoolCreationModal({
  isOpen,
  onClose,
  onOpen,
  finalFocusRef,
  ...rest
}: PoolCreationModalProps & Omit<ModalProps, 'children'>) {
  const { poolCreationForm, resetPoolCreationForm, poolAddress, setPoolAddress } =
    usePoolCreationForm()

  const [network, poolType] = useWatch({
    control: poolCreationForm.control,
    name: ['network', 'poolType'],
  })

  const chainId = getChainId(network)

  const createPoolInput = useCreatePoolInput(chainId)
  const protocolVersion = createPoolInput.protocolVersion
  const initPoolInput = useInitializePoolInput(chainId)

  const { transactionSteps, initPoolTxHash, urlTxHash } = usePoolCreationTransactions({
    poolAddress,
    setPoolAddress,
    createPoolInput,
    initPoolInput,
  })

  const { isPoolInitialized, isLoadingPoolInitialized } = useIsPoolInitialized({
    chainId,
    poolAddress,
    poolType,
  })

  const mountedPoolAddressRef = useRef<Address | undefined>(poolAddress)
  const hasResolvedInitialCheckRef = useRef(false)
  const resetPoolAddressRef = useRef<Address | undefined>(undefined)

  const handleReset = () => {
    resetPoolAddressRef.current = poolAddress
    transactionSteps.resetTransactionSteps()
    resetPoolCreationForm()
    onClose()
  }

  const handleClose = () => {
    if (isPoolInitialized) {
      handleReset()
    } else {
      onClose()
    }
  }

  useEffect(() => {
    if (!poolAddress || isLoadingPoolInitialized) return

    const isInitialCheckForMountedPool =
      !hasResolvedInitialCheckRef.current && mountedPoolAddressRef.current === poolAddress

    hasResolvedInitialCheckRef.current = true

    if (!isPoolInitialized || isOpen || resetPoolAddressRef.current === poolAddress) return

    if (isInitialCheckForMountedPool) {
      handleReset()
    } else {
      onOpen()
    }
  }, [poolAddress, isPoolInitialized, isLoadingPoolInitialized, isOpen])

  const poolPath = getPoolPath({
    id: poolAddress as Address,
    chain: network,
    type: getGqlPoolType(poolType),
    protocolVersion,
  })

  const initialFocusRef = useRef(null)
  const { isDesktop } = useBreakpoints()
  const shouldBatchTransactions = useShouldBatchTransactions()

  return (
    <Modal
      finalFocusRef={finalFocusRef}
      initialFocusRef={initialFocusRef}
      isCentered
      isOpen={isOpen}
      onClose={handleClose}
      preserveScrollBarGap
      trapFocus={!isPoolInitialized}
      {...rest}
    >
      <SuccessOverlay startAnimation={!!initPoolTxHash} />

      <ModalContent>
        {isDesktop && (
          <VStack>
            <DesktopStepTracker
              chain={network}
              isTxBatch={shouldBatchTransactions}
              transactionSteps={transactionSteps}
            />
            {!isPoolInitialized && (
              <RestartPoolCreationModal
                handleRestart={handleReset}
                isAbsolutePosition
                modalTitle="Abandon pool set up"
                network={network}
                poolAddress={poolAddress}
                poolType={getGqlPoolType(poolType)}
                triggerTitle="Abandon pool set up"
              />
            )}
          </VStack>
        )}
        <TransactionModalHeader
          chain={network}
          label={`Create pool on ${getChainName(network)}`}
          txHash={initPoolTxHash}
        />
        <ModalCloseButton />
        <ModalBody>
          <PoolSummary transactionSteps={transactionSteps} />
        </ModalBody>

        {transactionSteps.currentStep || isPoolInitialized ? (
          <ActionModalFooter
            currentStep={transactionSteps.currentStep}
            isSuccess={isPoolInitialized}
            successActions={
              <VStack spacing="ms" w="full">
                <Button
                  onClick={() => window.open(poolPath, '_blank', 'noopener,noreferrer')}
                  size="lg"
                  variant="primary"
                  w="full"
                >
                  View pool page
                </Button>
                <Button onClick={handleReset} size="lg" variant="secondary" w="full">
                  Create another pool
                </Button>
              </VStack>
            }
            urlTxHash={urlTxHash}
          />
        ) : null}
      </ModalContent>
    </Modal>
  )
}

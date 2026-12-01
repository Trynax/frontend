'use client'

import { Button, Divider, HStack, ModalFooter, VStack } from '@chakra-ui/react'
import { useStepWithTxBatch } from '@repo/lib/modules/transactions/transaction-steps/tx-batch.hooks'
import { AnimatePresence, motion } from 'motion/react'
import { PropsWithChildren, ReactNode } from 'react'
import { CornerDownLeft } from 'lucide-react'
import { TransactionStep } from '../../../modules/transactions/transaction-steps/lib'

export function SuccessActions({
  returnLabel,
  returnAction,
}: {
  returnLabel?: string
  returnAction?: () => void
}) {
  return (
    <VStack w="full">
      <Divider />
      <HStack justify="space-between" w="full">
        <Button
          aria-label={returnLabel}
          leftIcon={<CornerDownLeft size="14" />}
          onClick={returnAction}
          size="xs"
          variant="ghost"
        >
          {returnLabel}
        </Button>
      </HStack>
    </VStack>
  )
}

type BaseProps = {
  isSuccess: boolean
  currentStep?: TransactionStep
  urlTxHash?: string
}

type Props =
  | (BaseProps & {
      returnLabel: string
      returnAction: () => void
      successActions?: never
    })
  | (BaseProps & {
      successActions: ReactNode
      returnLabel?: never
      returnAction?: never
    })

export function ActionModalFooter(props: Props) {
  return (
    <ModalFooter>
      <ActionFooter {...props} />
    </ModalFooter>
  )
}

export function ActionFooter({
  isSuccess,
  currentStep,
  returnLabel,
  returnAction,
  successActions,
  urlTxHash,
}: Props) {
  const successContent = successActions ?? (
    <SuccessActions returnAction={returnAction} returnLabel={returnLabel} />
  )

  // Avoid animations when displaying a historic receipt
  if (urlTxHash) {
    return <>{successContent}</>
  }

  return (
    <AnimatePresence initial={false} mode="wait">
      {isSuccess ? (
        <motion.div
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.95 }}
          initial={{ opacity: 0, scale: 0.95 }}
          key="footer"
          style={{ width: '100%' }}
          transition={{ duration: 0.3 }}
        >
          {successContent}
        </motion.div>
      ) : (
        <motion.div
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.95 }}
          initial={{ opacity: 0, scale: 0.95 }}
          key="action"
          style={{ width: '100%' }}
          transition={{ duration: 0.3 }}
        >
          <VStack w="full">
            {currentStep && <RenderActionButton currentStep={currentStep} key={currentStep.id} />}
          </VStack>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

function RenderActionButton({ currentStep }: PropsWithChildren<{ currentStep: TransactionStep }>) {
  const { isStepWithTxBatch } = useStepWithTxBatch(currentStep)

  if (isStepWithTxBatch) return currentStep?.renderBatchAction?.(currentStep)

  return currentStep?.renderAction()
}

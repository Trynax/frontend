import { ConnectWallet } from '@repo/lib/modules/web3/ConnectWallet'
import { useUserAccount } from '@repo/lib/modules/web3/UserAccountProvider'
import { Button, useToast, VStack } from '@chakra-ui/react'
import { ManagedResult, TransactionLabels, TransactionState, getTransactionState } from './lib'
import { NetworkSwitchButton, useChainSwitch } from '@repo/lib/modules/web3/useChainSwitch'
import { GenericError } from '@repo/lib/shared/components/errors/GenericError'
import { getGqlChain } from '@repo/lib/config/app.config'
import { TransactionTimeoutError } from '@repo/lib/shared/components/errors/TransactionTimeoutError'
import { ReactNode, useEffect, useRef, useState } from 'react'
import { ensureError } from '@repo/lib/shared/utils/errors'
import { LabelWithIcon } from '@repo/lib/shared/components/btns/button-group/LabelWithIcon'
import { getTransactionButtonLabel } from './transaction-button.helpers'
import { useIsSafeAccount, useIsSafeApp } from '../../web3/safe.hooks'
import { MultisigStatus } from './safe/MultisigStatus'
import { GatewayTransactionDetails } from '@safe-global/safe-apps-sdk'
import { getSafeAppsSdk } from './safe/safe.helpers'
import { useRecentTransactions } from '../RecentTransactionsProvider'
import { Address } from 'viem'
import { BalAlert } from '@repo/lib/shared/components/alerts/BalAlert'
import { BalAlertContent } from '@repo/lib/shared/components/alerts/BalAlertContent'

export type TransactionRecoveryAction = {
  label: string
  loadingText?: string
  isLoading?: boolean
  onClick: () => void | Promise<void>
}

interface Props {
  step: {
    labels: TransactionLabels
    isComplete?: () => boolean
  } & ManagedResult
  renderError?: (error: Error) => ReactNode
  recoveryAction?: TransactionRecoveryAction
}

export function TransactionStepButton({ step, renderError, recoveryAction }: Props) {
  const { chainId, simulation, labels, executeAsync } = step
  const [executionError, setExecutionError] = useState<Error>()
  const [isSubmitting, setIsSubmitting] = useState(false)
  const isSubmittingRef = useRef(false)
  const [safeTxDetails, setSafeTxDetails] = useState<GatewayTransactionDetails | undefined>()
  const { isConnected } = useUserAccount()
  const isSafeAccount = useIsSafeAccount()
  const { shouldChangeNetwork } = useChainSwitch(chainId)
  const transactionState = getTransactionState(step)

  const isComplete = step.isComplete
    ? step.isComplete()
    : transactionState === TransactionState.Completed

  // Keep the button locked after a tx confirms while onSuccess (e.g. allowance refetch) settles
  const isFinalizingCompletion = transactionState === TransactionState.Completed && !isComplete

  const isButtonLoading =
    isSubmitting ||
    isFinalizingCompletion ||
    transactionState === TransactionState.Loading ||
    transactionState === TransactionState.Confirming ||
    transactionState === TransactionState.Preparing ||
    step.isSafeTxLoading

  const isPendingExternalConfirmation = Boolean(step.isPendingExternalConfirmation && !isComplete)

  const isAwaitingExternalConfirmation =
    isPendingExternalConfirmation && !isSubmitting && transactionState !== TransactionState.Loading

  const hasSimulationError = simulation.isError
  const isIdle = isConnected && simulation.isStale && !simulation.data

  const isButtonDisabled =
    isButtonLoading ||
    hasSimulationError ||
    isIdle ||
    isComplete ||
    isPendingExternalConfirmation ||
    !executeAsync // no executeAsync is undefined while the txConfig is being built

  const toast = useToast()

  async function handleOnClick() {
    if (isSubmittingRef.current || isButtonDisabled || !executeAsync) return

    isSubmittingRef.current = true
    setIsSubmitting(true)
    setExecutionError(undefined)
    toast.closeAll()

    try {
      return await executeAsync()
    } catch (e: unknown) {
      setExecutionError(ensureError(e))
    } finally {
      isSubmittingRef.current = false
      setIsSubmitting(false)
    }
  }

  function getButtonLabel() {
    if (executionError) return labels.init
    if (isAwaitingExternalConfirmation) return 'Submitted to wallet'

    const effectiveTransactionState =
      isSubmitting &&
      (transactionState === TransactionState.Ready || transactionState === TransactionState.Error)
        ? TransactionState.Loading
        : isFinalizingCompletion
          ? TransactionState.Confirming
          : transactionState

    return getTransactionButtonLabel({
      transactionState: effectiveTransactionState,
      labels,
      isStepComplete: step.isComplete,
      isSmartAccount: isSafeAccount,
    })
  }

  const { isTxTracked, addTrackedTransaction } = useRecentTransactions()
  const isSafeApp = useIsSafeApp()
  const safeTxHash = isSafeApp ? step.execution.data : undefined

  useEffect(() => {
    if (safeTxHash) {
      getSafeAppsSdk()
        .txs.getBySafeTxHash(safeTxHash)
        .then(tx => {
          setSafeTxDetails(tx)

          if (!isTxTracked(safeTxHash)) {
            addTrackedTransaction(
              {
                hash: safeTxHash,
                type: 'safe',
                status: 'confirming',
                chain: getGqlChain(chainId),
                init: 'Safe wallet multisignature',
                label: labels.init,
                description: labels.description,
                timestamp: Date.now(),
                safeTxId: tx.txId,
                safeTxAddress: tx.safeAddress as Address,
              },
              false
            )
          }
        })
    }
  }, [safeTxHash])

  const showRecoveryAction = Boolean(
    transactionState === TransactionState.Error && recoveryAction && !isComplete
  )

  return (
    <VStack width="full">
      {transactionState === TransactionState.Error && (
        <TransactionError renderError={renderError} step={step} />
      )}
      {!isConnected && <ConnectWallet width="full" />}
      {isConnected && shouldChangeNetwork && <NetworkSwitchButton chainId={chainId} />}
      {safeTxHash && safeTxDetails?.txStatus && (
        <MultisigStatus chainId={chainId} details={safeTxDetails} />
      )}
      {isAwaitingExternalConfirmation && (
        <BalAlert
          content={
            <BalAlertContent
              description="Your wallet didn't return an on-chain transaction hash, so this page can't track when it confirms. Check the pending transaction in your wallet before submitting again, and reopen this flow after it executes to continue any remaining steps."
              forceColumnMode
              title="Submitted to your wallet"
              wrapText
            />
          }
          status="info"
        />
      )}

      {!shouldChangeNetwork && isConnected && (
        <Button
          isDisabled={showRecoveryAction ? false : isButtonDisabled}
          isLoading={showRecoveryAction ? recoveryAction?.isLoading : isButtonLoading}
          loadingText={
            showRecoveryAction
              ? recoveryAction?.loadingText || recoveryAction?.label
              : getButtonLabel()
          }
          onClick={
            showRecoveryAction && recoveryAction
              ? () => void recoveryAction.onClick()
              : handleOnClick
          }
          size="lg"
          variant="primary"
          w="full"
          width="full"
        >
          {showRecoveryAction && recoveryAction ? (
            recoveryAction.label
          ) : (
            <LabelWithIcon icon="gas">{getButtonLabel()}</LabelWithIcon>
          )}
        </Button>
      )}
    </VStack>
  )
}

function TransactionError({ step, renderError }: Pick<Props, 'step' | 'renderError'>) {
  const renderResolvedError = (error: Error) => {
    const customError = renderError?.(error)
    return customError ?? <GenericError error={error} />
  }

  if (step.simulation.error) {
    return renderResolvedError(step.simulation.error)
  }

  const executionError = step.execution.error
  if (executionError) return renderResolvedError(executionError)

  if (step.safeTxError) return renderResolvedError(step.safeTxError)

  const resultError = step.result.error

  if (resultError) {
    const isTimeoutError = resultError.name === 'TimeoutError'
    const transactionHash = step.execution.data

    if (isTimeoutError && transactionHash) {
      const chain = getGqlChain(step.chainId)
      return <TransactionTimeoutError chain={chain} transactionHash={transactionHash} />
    }

    return renderResolvedError(resultError)
  }

  return null
}

export function DisabledTransactionButton() {
  return <Button isDisabled isLoading size="lg" variant="primary" w="full" width="full" />
}

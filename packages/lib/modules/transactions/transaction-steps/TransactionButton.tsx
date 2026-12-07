'use client'

import { ReactNode, useEffect } from 'react'
import {
  ManagedErc20TransactionInput,
  useManagedErc20Transaction,
} from '../../web3/contracts/useManagedErc20Transaction'
import {
  ManagedSendTransactionInput,
  useManagedSendTransaction,
} from '../../web3/contracts/useManagedSendTransaction'
import {
  ManagedTransactionInput,
  useManagedTransaction,
} from '../../web3/contracts/useManagedTransaction'
import { TransactionRecoveryAction, TransactionStepButton } from './TransactionStepButton'

export function ManagedTransactionButton({
  id,
  ...params
}: { id: string } & ManagedTransactionInput) {
  const transaction = useManagedTransaction(params)

  useEffect(() => {
    params.onTransactionChange(transaction)
  }, [
    id,
    transaction.execution.status,
    transaction.execution.error,
    transaction.simulation.status,
    transaction.result.status,
    transaction.safeTxError,
    transaction.isPendingExternalConfirmation,
  ])

  return <TransactionStepButton step={{ labels: params.labels, ...transaction }} />
}

export function ManagedSendTransactionButton({
  id,
  renderError,
  recoveryAction,
  ...params
}: {
  id: string
  renderError?: (error: Error) => ReactNode
  recoveryAction?: TransactionRecoveryAction
} & ManagedSendTransactionInput) {
  const transaction = useManagedSendTransaction(params)

  useEffect(() => {
    params.onTransactionChange(transaction)
  }, [
    id,
    transaction.execution.status,
    transaction.execution.error,
    transaction.simulation.status,
    transaction.simulation.error,
    transaction.result.status,
    transaction.safeTxError,
    transaction.isPendingExternalConfirmation,
  ])

  return (
    <TransactionStepButton
      recoveryAction={recoveryAction}
      renderError={renderError}
      step={{ labels: params.labels, ...transaction }}
    />
  )
}

export function ManagedErc20TransactionButton({
  id,
  ...params
}: { id: string } & ManagedErc20TransactionInput) {
  const transaction = useManagedErc20Transaction(params)

  useEffect(() => {
    params.onTransactionChange(transaction)
  }, [
    id,
    transaction.execution.status,
    transaction.execution.error,
    transaction.simulation.status,
    transaction.result.status,
    transaction.safeTxError,
    transaction.isPendingExternalConfirmation,
  ])

  return (
    <TransactionStepButton
      step={{
        labels: params.labels,
        isComplete: params.isComplete,
        ...transaction,
      }}
    />
  )
}

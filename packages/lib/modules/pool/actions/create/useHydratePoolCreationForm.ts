import { useEffect } from 'react'
import { usePoolCreationForm } from './PoolCreationFormProvider'

import { useUninitializedPool } from './useUninitializedPool'

export function useHydratePoolCreationForm() {
  const {
    poolFormData,
    eclpFormData,
    isLoadingPool,
    shouldHydratePoolCreationForm,
    areAllParamsDefined,
    poolAddressParam,
  } = useUninitializedPool()

  const { poolCreationForm, setPoolAddress, eclpConfigForm, goToLastStep } = usePoolCreationForm()

  // allows user to switch between uninitialzed pools
  useEffect(() => {
    if (areAllParamsDefined) setPoolAddress(undefined)
  }, [areAllParamsDefined])

  useEffect(() => {
    if (!isLoadingPool && shouldHydratePoolCreationForm && poolFormData) {
      poolCreationForm.reset(poolFormData)
      if (eclpFormData) eclpConfigForm.reset(eclpFormData)

      setPoolAddress(poolAddressParam)
      goToLastStep()
    }
  }, [isLoadingPool, shouldHydratePoolCreationForm, poolFormData])

  return { isLoadingPool }
}

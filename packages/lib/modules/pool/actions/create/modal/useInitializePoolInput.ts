import {
  type InitPoolInputAmount,
  type ExtendedInitPoolInput,
} from '@repo/lib/modules/pool/actions/create/types'
import { usePoolCreationForm } from '../PoolCreationFormProvider'
import { getNetworkConfig, getGqlChain } from '@repo/lib/config/app.config'
import { useWatch } from 'react-hook-form'
import { parseAmount } from '@repo/lib/shared/utils/numbers'
import { isSameAddress } from '@repo/lib/shared/utils/addresses'

export function useInitializePoolInput(chainId: number): ExtendedInitPoolInput {
  const { poolCreationForm } = usePoolCreationForm()

  const poolTokens = useWatch({
    control: poolCreationForm.control,
    name: 'poolTokens',
  })

  const chain = getGqlChain(chainId)
  const { tokens } = getNetworkConfig(chain)
  const nativeAsset = tokens.nativeAsset.address
  const wNativeAsset = tokens.addresses.wNativeAsset

  const amountsIn: InitPoolInputAmount[] = poolTokens.map(token => {
    const address = token.address
    const decimals = token.data?.decimals
    const symbol = token.data?.symbol
    if (!address) throw new Error('token address missing for amountsIn of pool creation')

    if (decimals === undefined) {
      throw new Error('token decimals missing for amountsIn of pool creation')
    }

    if (!symbol) throw new Error('token symbol missing for amountsIn of pool creation')
    const rawAmount = parseAmount(token.amount, decimals)
    return {
      address: isSameAddress(address, nativeAsset) ? wNativeAsset : address,
      decimals,
      rawAmount,
      symbol,
      weight: token.weight,
    }
  })

  const wethIsEth = poolTokens.some(token => isSameAddress(token.address, nativeAsset))

  return {
    minBptAmountOut: 0n,
    chainId,
    amountsIn,
    wethIsEth,
  }
}

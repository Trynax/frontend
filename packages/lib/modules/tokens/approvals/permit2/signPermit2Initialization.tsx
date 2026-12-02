import {
  getGqlChain,
  getNativeAssetAddress,
  getWrappedNativeAssetAddress,
} from '@repo/lib/config/app.config'
import { isSameAddress } from '@repo/lib/shared/utils/addresses'
import { ensureError } from '@repo/lib/shared/utils/errors'
import { get24HoursFromNowInSecs } from '@repo/lib/shared/utils/time'
import {
  Address,
  Permit2,
  Permit2Helper,
  PublicWalletClient,
  InitPoolInputV3,
} from '@frontier-fi/sdk'
import { getMaxAmountForPermit2 } from './permit2.helpers'

type SignPermit2InitParams = {
  sdkClient?: PublicWalletClient
  account: Address
  initPoolInput: InitPoolInputV3
}

export async function signPermit2Initialization(
  params: SignPermit2InitParams
): Promise<Permit2 | undefined> {
  try {
    const signature = await sign(params)
    return signature
  } catch (e: unknown) {
    const error = ensureError(e)
    console.log(error)
    // When the user explicitly rejects in the wallet we return undefined to ignore the error and do nothing
    if (error.name === 'UserRejectedRequestError') return
    throw error
  }
}

async function sign({
  sdkClient,
  account,
  initPoolInput,
}: SignPermit2InitParams): Promise<Permit2> {
  if (!sdkClient) throw new Error('Missing sdkClient')

  const chain = getGqlChain(initPoolInput.chainId)
  const nativeAssetAddress = getNativeAssetAddress(chain)
  const wrappedNativeAssetAddress = getWrappedNativeAssetAddress(chain)

  const filteredAmountsIn = initPoolInput.amountsIn.filter(amount => {
    if (amount.rawAmount === 0n) return false
    if (isSameAddress(amount.address, nativeAssetAddress)) return false

    if (initPoolInput.wethIsEth && isSameAddress(amount.address, wrappedNativeAssetAddress)) {
      return false
    }

    return true
  })

  const signature = await Permit2Helper.signInitPoolApproval({
    ...initPoolInput,
    amountsIn: filteredAmountsIn.map(amount => ({
      ...amount,
      rawAmount: getMaxAmountForPermit2(amount.rawAmount),
    })),
    // Permit2 allowance expires in 24H (matching signPermit2Add and signPermit2Swap)
    expirations: filteredAmountsIn.map(() => get24HoursFromNowInSecs()),
    client: sdkClient,
    owner: account,
  })

  return signature
}

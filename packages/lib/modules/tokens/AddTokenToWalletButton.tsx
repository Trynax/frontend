'use client'

import { PlusSquareIcon } from '@chakra-ui/icons'
import { IconButton, IconButtonProps, Tooltip } from '@chakra-ui/react'
import { useWalletClient } from 'wagmi'
import { getChainId } from '@repo/lib/config/app.config'
import { useTokens } from './TokensProvider'
import { resolveTokenLogoUri } from './token.helpers'
import type { GqlChain } from '@repo/lib/shared/services/api/generated/graphql'
import { ensureError } from '@repo/lib/shared/utils/errors'

export function AddTokenToWalletButton({
  tokenAddress,
  chain,
  ...rest
}: { tokenAddress: string; chain: GqlChain } & Omit<IconButtonProps, 'aria-label'>) {
  const { data: walletClient } = useWalletClient()
  const { getToken } = useTokens()

  const token = getToken(tokenAddress, chain)
  const isMatchingChain = walletClient?.chain?.id === getChainId(chain)

  const label =
    walletClient && !isMatchingChain ? 'Switch wallet network to add token' : 'Add token to wallet'

  async function addToWallet() {
    if (!token || !walletClient || !isMatchingChain) {
      return
    }

    try {
      const image = resolveTokenLogoUri(token, getToken, chain)

      await walletClient.watchAsset({
        type: 'ERC20',
        options: {
          address: token.address,
          decimals: token.decimals,
          symbol: token.symbol,
          ...(image && { image }),
        },
      })
    } catch (e) {
      const error = ensureError(e)

      /*
        There are edge cases where wallets like MetaMask do not support adding tokens with certain symbols.
        More details: https://ethereum.stackexchange.com/questions/161798/programatically-override-token-symbol-with-metamask-wallet-watchasset
      */
      if (error.name === 'InvalidParamsRpcError') {
        console.log('Your wallet does not support adding this token.', { error })
      }
    }
  }

  return (
    <Tooltip label={label}>
      <IconButton
        aria-label={label}
        h="6"
        icon={<PlusSquareIcon />}
        isDisabled={!walletClient || !isMatchingChain}
        isRound
        onClick={addToWallet}
        size="xs"
        variant="ghost"
        w="6"
        {...rest}
      />
    </Tooltip>
  )
}

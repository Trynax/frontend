import { getNetworkConfig } from '@repo/lib/config/app.config'
import type { GqlChain } from '@repo/lib/shared/services/api/generated/graphql'
import { HStack, Tag, Text, Wrap, WrapItem } from '@chakra-ui/react'
import { useTokens } from '../TokensProvider'
import { useMemo } from 'react'
import { TokenIcon } from '../TokenIcon'
import { nativeAssetFilter } from '../token.helpers'
import { ApiOrCustomToken } from '../token.types'
import { Address } from 'viem'
import { isSameAddress } from '@repo/lib/shared/utils/addresses'

type Props = {
  chain: GqlChain
  tokens?: ApiOrCustomToken[]
  currentToken?: Address
  excludeNativeAsset?: boolean
  onTokenSelect: (token: ApiOrCustomToken) => void
  excludedTokens?: Address[]
}

export function TokenSelectPopular({
  chain,
  tokens: availableTokens,
  currentToken,
  excludeNativeAsset,
  onTokenSelect,
  excludedTokens = [],
}: Props) {
  const {
    tokens: { popularTokens },
  } = getNetworkConfig(chain)

  const { getToken } = useTokens()

  const tokens = useMemo(() => {
    const resolved = Object.keys(popularTokens || {})
      .slice(0, 7)
      .map(
        address =>
          getToken(address, chain) ??
          availableTokens?.find(token => isSameAddress(token.address, address))
      )
      .filter((token): token is ApiOrCustomToken => Boolean(token))

    return excludeNativeAsset
      ? resolved.filter(token => !nativeAssetFilter(chain)(token))
      : resolved
  }, [popularTokens, excludeNativeAsset, chain, getToken, availableTokens])

  const isExcludedToken = (token: ApiOrCustomToken) =>
    (currentToken && isSameAddress(token.address, currentToken)) ||
    excludedTokens.includes(token.address as Address)

  return (
    <Wrap>
      {tokens?.map(token => (
        <WrapItem key={token.address}>
          <Tag
            _hover={isExcludedToken(token) ? {} : { bg: 'background.level4', shadow: 'none' }}
            cursor={isExcludedToken(token) ? 'not-allowed' : 'pointer'}
            key={token.address}
            onClick={() => !isExcludedToken(token) && onTokenSelect(token)}
            opacity={isExcludedToken(token) ? 0.5 : 1}
            pl="xs"
            role="group"
            shadow="sm"
            size="lg"
            transition="all 0.2s var(--ease-out-cubic)"
          >
            <HStack>
              <TokenIcon
                address={token.address}
                alt={token.symbol}
                chain={chain}
                logoURI={token.logoURI}
                size={20}
              />
              <Text fontSize="sm">{token.symbol}</Text>
            </HStack>
          </Tag>
        </WrapItem>
      ))}
    </Wrap>
  )
}

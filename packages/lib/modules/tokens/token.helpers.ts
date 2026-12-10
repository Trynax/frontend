import {
  getNativeAssetAddress,
  getNetworkConfig,
  getWrappedNativeAssetAddress,
} from '@repo/lib/config/app.config'
import { SupportedChainId } from '@repo/lib/config/config.types'
import type { AppChain } from '@repo/lib/shared/services/api/graphql-enums'
import { includesAddress, isSameAddress } from '@repo/lib/shared/utils/addresses'
import { Address } from 'viem'
import { HumanTokenAmountWithSymbol, TokenBase } from './token.types'
import { InputAmount } from '@frontier-fi/sdk'
import { Pool } from '../pool/pool.types'
import { getVaultConfig, isCowAmmPool, isV3Pool } from '../pool/pool.helpers'
import { PoolToken } from '../pool/pool.types'
import { ApiToken, ApiOrCustomToken } from './token.types'
import type { GqlPriceRateProviderData } from '@repo/lib/shared/services/api/graphql-derived-types'

// Viem multicall `batchSize` caps raw inner callData bytes (36 B per ERC-20 `balanceOf(address)`).
// Inside Multicall3 `aggregate3`, each call expands ~12.4x to 448 hex bytes in JSON-RPC.
// 80 calls * 36 B = 2,880 B (~35.2 KiB wire payload), staying safely under `/api/rpc`'s 64 KiB cap.
export const ERC20_BALANCE_MULTICALL_BATCH_SIZE = 80 * 36

export function isNativeAsset(token: TokenBase | string, chain: AppChain | SupportedChainId) {
  return nativeAssetFilter(chain)(token)
}

export function resolveTokenLogoUri<TChain extends AppChain | number>(
  token: Pick<ApiToken, 'logoURI' | 'isErc4626' | 'underlyingTokenAddress'> | undefined,
  getToken: (address: string, chain: TChain) => ApiToken | undefined,
  chain: TChain
): string | undefined {
  if (!token) return undefined
  if (token.logoURI) return token.logoURI

  if (token.isErc4626 && token.underlyingTokenAddress) {
    return getToken(token.underlyingTokenAddress, chain)?.logoURI ?? undefined
  }

  return undefined
}

export function isWrappedNativeAsset(
  token: TokenBase | string,
  chain: AppChain | SupportedChainId
) {
  return wrappedNativeAssetFilter(chain)(token)
}

export function isNativeOrWrappedNative(
  token: TokenBase | string,
  chain: AppChain | SupportedChainId
) {
  return isWrappedNativeAsset(token, chain) || isNativeAsset(token, chain)
}

export function nativeAssetFilter(chain: AppChain | SupportedChainId) {
  return (token: TokenBase | string) => {
    const nativeAssetAddress = getNativeAssetAddress(chain)

    if (typeof token === 'string') {
      return isSameAddress(token, nativeAssetAddress)
    }

    return isSameAddress(token.address, nativeAssetAddress)
  }
}

export function wrappedNativeAssetFilter(chain: AppChain | SupportedChainId) {
  return (token: TokenBase | string) => {
    const wNativeAssetAddress = getWrappedNativeAssetAddress(chain)

    if (typeof token === 'string') {
      return isSameAddress(token, wNativeAssetAddress)
    }

    return isSameAddress(token.address, wNativeAssetAddress)
  }
}

export function exclNativeAssetFilter(chain: AppChain | SupportedChainId) {
  return (token: TokenBase | string) => {
    const nativeAssetAddress = getNativeAssetAddress(chain)

    if (typeof token === 'string') {
      return !isSameAddress(token, nativeAssetAddress)
    }

    return !isSameAddress(token.address, nativeAssetAddress)
  }
}

export function exclWrappedNativeAssetFilter(chain: AppChain | SupportedChainId) {
  return (token: TokenBase | string) => {
    const wNativeAssetAddress = getWrappedNativeAssetAddress(chain)

    if (typeof token === 'string') {
      return !isSameAddress(token, wNativeAssetAddress)
    }

    return !isSameAddress(token.address, wNativeAssetAddress)
  }
}

/*
  If the given array contains the native asset, it is replaced with the wrapped native asset
*/
export function swapNativeWithWrapped(inputAmounts: InputAmount[], chain: AppChain) {
  return inputAmounts.map(inputAmount => {
    if (isNativeAsset(inputAmount.address, chain)) {
      return {
        ...inputAmount,
        address: getWrappedNativeAssetAddress(chain),
      }
    }

    return inputAmount
  })
}

/*
  If the given array contains the wrapped native asset, it is replaced with the native asset
*/
export function swapWrappedWithNative(inputAmounts: HumanTokenAmountWithSymbol[], chain: AppChain) {
  return inputAmounts.map(inputAmount => {
    if (isWrappedNativeAsset(inputAmount.tokenAddress, chain)) {
      return {
        ...inputAmount,
        tokenAddress: getNativeAssetAddress(chain),
      } as HumanTokenAmountWithSymbol
    }

    return inputAmount
  })
}

export function requiresDoubleApproval(
  chainId: AppChain | SupportedChainId,
  tokenAddress: Address
) {
  return includesAddress(
    getNetworkConfig(chainId).tokens.doubleApprovalRequired || [],
    tokenAddress
  )
}

export function getLeafTokens(poolTokens: PoolToken[]) {
  const leafTokens: ApiToken[] = []

  poolTokens.forEach(poolToken => {
    if (poolToken.nestedPool) {
      const nestedTokens = poolToken.nestedPool.tokens.filter(
        // Exclude the pool token itself
        t => !isSameAddress(t.address, poolToken.address)
      ) as PoolToken[]

      const nestedLeafTokens = nestedTokens.map(t => getTokenOrUnderlying(t))
      leafTokens.push(...nestedLeafTokens)
    } else {
      leafTokens.push(getTokenOrUnderlying(poolToken))
    }
  })

  return leafTokens
}

function getTokenOrUnderlying(token: PoolToken): ApiToken {
  return token.isErc4626 && token.useUnderlyingForAddRemove && token.underlyingToken
    ? token.underlyingToken
    : token
}

export function getSpenderForAddLiquidity(pool: Pool): Address {
  if (isCowAmmPool(pool.type)) return pool.address as Address

  if (isV3Pool(pool)) {
    const permit2Address = getNetworkConfig(pool.chain).contracts.permit2

    if (!permit2Address) {
      throw new Error(`Permit2 feature is not yet available for this chain (${pool.chain}) `)
    }

    return permit2Address
  }

  const { vaultAddress } = getVaultConfig(pool)
  return vaultAddress
}

export function getSpenderForCreatePool(chain: AppChain): Address {
  const permit2Address = getNetworkConfig(chain).contracts.permit2

  if (!permit2Address) {
    throw new Error(`Permit2 feature is not yet available for this chain (${chain}) `)
  }

  return permit2Address
}

export const isConstantRateProviderData = (
  provider: Pick<GqlPriceRateProviderData, 'name'> | null | undefined
): boolean => Boolean(provider?.name?.toLowerCase().includes('constant'))

export const isDynamicRateProviderData = (
  provider: Pick<GqlPriceRateProviderData, 'name'> | null | undefined
): boolean => Boolean(provider?.name?.toLowerCase().includes('dynamic'))

export const isMarketRateProviderData = (
  provider: Pick<GqlPriceRateProviderData, 'warnings'> | null | undefined
): boolean => Boolean(provider?.warnings?.includes('market-rate'))

export const isConstantRateProvider = (token: ApiOrCustomToken | undefined): boolean =>
  Boolean(token && isConstantRateProviderData(token.priceRateProviderData))

export const isDynamicRateProvider = (token: ApiOrCustomToken | undefined): boolean =>
  Boolean(token && isDynamicRateProviderData(token.priceRateProviderData))

export const isMarketRateProvider = (token: ApiOrCustomToken | undefined): boolean =>
  Boolean(token && isMarketRateProviderData(token.priceRateProviderData))

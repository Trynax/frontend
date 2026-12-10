'use client'

import { useEffect, useState } from 'react'
import type { AppChain } from '@repo/lib/shared/services/api/graphql-enums'
import { Address } from 'viem'
import { useTokens } from './TokensProvider'
import { Box, Text, Popover, PopoverTrigger, PopoverContent } from '@chakra-ui/react'
import { fNum } from '@repo/lib/shared/utils/numbers'
import { SmartCircularImage } from '@repo/lib/shared/components/image/SmartCircularImage'
import { getTokenColor } from '@repo/lib/styles/token-colors'
import { getNetworkConfig } from '@repo/lib/config/app.config'
import { proxyExternalImageUrl } from '../pool/utils/image-proxy'
import { useOptionalPoolsMetadata } from '../pool/metadata/PoolsMetadataProvider'
import NextImage from 'next/image'
import { Avatar, Style } from '@dicebear/core'
import identicon from '@dicebear/styles/identicon.json'

const identiconStyle = new Style(identicon)

const ERC4626_PROTOCOL_RING_COLORS: Record<string, string> = {
  boosted_aave: '#9896FF',
  boosted_aave_prime: '#F69988',
  boosted_aave_pro: '#9896FF',
  boosted_neverland: '#3B2C7A',
  boosted_blueberry: '#5CB8FF',
  boosted_curvance: '#7B61FF',
  boosted_euler: '#2EE59D',
  boosted_morpho: '#2470FF',
  boosted_fluid: '#3B82F6',
  boosted_spark: '#F59E0B',
  boosted_yearn: '#0657F9',
  boosted_silo: '#94A3B8',
  boosted_extrafi: '#7C3AED',
}

const DEFAULT_ERC4626_RING_COLOR = '#9896FF'
const HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/

function toProxiedImageUrl(src: string | null | undefined): string | undefined {
  if (!src) return undefined
  if (src.startsWith('/')) return src

  try {
    new URL(src)
    // Proxy certain external images to avoid CORS issues
    return proxyExternalImageUrl(src)
  } catch {
    return undefined
  }
}

type Props = {
  address?: Address | string
  chain?: AppChain | number
  logoURI?: string | null
  fallbackSrc?: string
  alt: string
  size?: number
  border?: string
  weight?: string | null
  disablePopover?: boolean
  overflow?: string
}

export function TokenIcon({
  address,
  chain,
  logoURI,
  alt,
  size = 36,
  border,
  weight,
  disablePopover,
  ...rest
}: Props) {
  const [hasError, setHasError] = useState(false)
  const [hasBadgeError, setHasBadgeError] = useState(false)
  const { getToken } = useTokens()
  const poolsMetadata = useOptionalPoolsMetadata()

  const token = address && chain ? getToken(address, chain) : undefined
  const explicitSrc = toProxiedImageUrl(logoURI ?? token?.logoURI)

  const shouldComposeErc4626 = Boolean(
    !explicitSrc && token?.isErc4626 && token.underlyingTokenAddress && chain
  )

  const underlyingToken =
    shouldComposeErc4626 && token?.underlyingTokenAddress && chain
      ? getToken(token.underlyingTokenAddress, chain)
      : undefined

  const underlyingSrc = shouldComposeErc4626
    ? toProxiedImageUrl(underlyingToken?.logoURI)
    : undefined

  const erc4626Protocol =
    shouldComposeErc4626 && address && chain
      ? poolsMetadata?.getErc4626MetadataForToken(chain, address)
      : undefined

  const badgeSrc = shouldComposeErc4626
    ? (toProxiedImageUrl(erc4626Protocol?.iconUrl) ??
      (chain ? toProxiedImageUrl(getNetworkConfig(chain).iconPath) : undefined))
    : undefined

  const resolvedSrc = shouldComposeErc4626 ? underlyingSrc : explicitSrc

  useEffect(() => {
    setHasError(false)
  }, [resolvedSrc])

  useEffect(() => {
    setHasBadgeError(false)
  }, [badgeSrc])

  const tokenColor =
    chain && address
      ? { rowColor: [getTokenColor(chain, address as Address).from.replace('#', '')] }
      : {}

  const fallbackSVG = new Avatar(identiconStyle, {
    seed: address || 'unknown',
    borderRadius: 50,
    scale: 0.8,
    ...tokenColor,
  })

  const tokenImage = shouldComposeErc4626 ? (
    (() => {
      const metadataRingColor =
        erc4626Protocol?.ringColor && HEX_COLOR_PATTERN.test(erc4626Protocol.ringColor)
          ? erc4626Protocol.ringColor
          : undefined

      const ringColor =
        metadataRingColor ||
        (erc4626Protocol?.id && ERC4626_PROTOCOL_RING_COLORS[erc4626Protocol.id]) ||
        DEFAULT_ERC4626_RING_COLOR

      const ringWidth = Math.max(1.5, Math.round(size * 0.075 * 2) / 2)
      const ringGap = size >= 24 ? 1.5 : 1
      const innerSize = Math.max(10, Math.round(size - (ringWidth + ringGap) * 2))
      const badgeSize = Math.max(8, Math.round(size * 0.42))
      const badgeAlt = erc4626Protocol?.name ?? (chain ? getNetworkConfig(chain).shortName : '')

      return (
        <Box
          alignItems="center"
          bg="background.base"
          border={border ?? `${ringWidth}px solid ${ringColor}`}
          borderRadius="full"
          boxSize={`${size}px`}
          data-erc4626-composed="true"
          display="inline-flex"
          flexShrink={0}
          justifyContent="center"
          position="relative"
        >
          <SmartCircularImage
            alt={alt}
            onError={() => !hasError && setHasError(true)}
            size={innerSize}
            src={hasError || !underlyingSrc ? fallbackSVG.toDataUri() : underlyingSrc}
            {...rest}
          />
          {badgeSrc && !hasBadgeError && (
            <Box
              bg="background.base"
              border="1.5px solid"
              borderColor="background.base"
              borderRadius="full"
              bottom="-1px"
              boxSize={`${badgeSize}px`}
              overflow="hidden"
              pointerEvents="none"
              position="absolute"
              right="-1px"
              zIndex={1}
            >
              <NextImage
                alt={badgeAlt}
                fill
                onError={() => setHasBadgeError(true)}
                sizes={`${badgeSize}px`}
                src={badgeSrc}
                style={{ objectFit: 'cover' }}
                unoptimized
              />
            </Box>
          )}
        </Box>
      )
    })()
  ) : (
    <SmartCircularImage
      alt={alt}
      border={border}
      onError={() => !hasError && setHasError(true)}
      size={size}
      src={hasError || !explicitSrc ? fallbackSVG.toDataUri() : explicitSrc}
      {...rest}
    />
  )

  if (disablePopover) {
    return tokenImage
  }

  return (
    <Popover trigger="hover">
      <PopoverTrigger>{tokenImage}</PopoverTrigger>
      <PopoverContent maxW="300px" p="sm" w="auto">
        <Text fontSize="sm" variant="secondary">
          {weight ? `${fNum('weight', weight)} ${alt}` : alt}
        </Text>
      </PopoverContent>
    </Popover>
  )
}

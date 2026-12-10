import { render } from '@testing-library/react'
import { describe, expect, test, vi } from 'vitest'
import { GqlChainValues } from '@repo/lib/shared/services/api/graphql-enums'
import { PoolsMetadataProvider } from '../pool/metadata/PoolsMetadataProvider'
import { Erc4626Metadata } from '../pool/metadata/getErc4626Metadata'
import { TokenIcon } from './TokenIcon'
import { ApiToken } from './token.types'

vi.mock('next/image', () => ({
  default: ({ alt, src }: { alt: string; src: string }) => <img alt={alt} src={src} />,
}))

const USDC_ADDRESS = '0x754704bc059f8c67012fed69bc8a327a5aafb603'
const WAMON_USDC_ADDRESS = '0x5e7109a755fd2b86361f95065cde07fbab50ca1d'
const AAVE_PRIME_VAULT_ADDRESS = '0x775f661b0bd1739349b9a2a3ef60be277c5d2d29'
const INVALID_COLOR_VAULT_ADDRESS = '0x3333333333333333333333333333333333333333'
const UNMAPPED_VAULT_ADDRESS = '0x1111111111111111111111111111111111111111'
const EXPLICIT_ERC4626_ADDRESS = '0x2222222222222222222222222222222222222222'

const mockTokens: Record<string, ApiToken> = {
  [USDC_ADDRESS]: {
    address: USDC_ADDRESS,
    chain: GqlChainValues.Monad,
    chainId: 143,
    decimals: 6,
    name: 'USD Coin',
    symbol: 'USDC',
    logoURI: 'https://assets.coingecko.com/coins/images/6319/large/usdc.png',
    isErc4626: false,
    underlyingTokenAddress: null,
  } as ApiToken,
  [WAMON_USDC_ADDRESS]: {
    address: WAMON_USDC_ADDRESS,
    chain: GqlChainValues.Monad,
    chainId: 143,
    decimals: 6,
    name: 'Wrapped Aave Monad USDC',
    symbol: 'waMonUSDC',
    logoURI: null,
    isErc4626: true,
    underlyingTokenAddress: USDC_ADDRESS,
  } as ApiToken,
  [AAVE_PRIME_VAULT_ADDRESS]: {
    address: AAVE_PRIME_VAULT_ADDRESS,
    chain: GqlChainValues.Monad,
    chainId: 143,
    decimals: 18,
    name: 'Wrapped Aave Ethereum Lido wstETH',
    symbol: 'waEthLidowstETH',
    logoURI: null,
    isErc4626: true,
    underlyingTokenAddress: USDC_ADDRESS,
  } as ApiToken,
  [INVALID_COLOR_VAULT_ADDRESS]: {
    address: INVALID_COLOR_VAULT_ADDRESS,
    chain: GqlChainValues.Monad,
    chainId: 143,
    decimals: 18,
    name: 'Custom Ring Vault',
    symbol: 'cUSDC',
    logoURI: null,
    isErc4626: true,
    underlyingTokenAddress: USDC_ADDRESS,
  } as ApiToken,
  [UNMAPPED_VAULT_ADDRESS]: {
    address: UNMAPPED_VAULT_ADDRESS,
    chain: GqlChainValues.Monad,
    chainId: 143,
    decimals: 6,
    name: 'Custom USDC Vault',
    symbol: 'vUSDC',
    logoURI: null,
    isErc4626: true,
    underlyingTokenAddress: USDC_ADDRESS,
  } as ApiToken,
  [EXPLICIT_ERC4626_ADDRESS]: {
    address: EXPLICIT_ERC4626_ADDRESS,
    chain: GqlChainValues.Monad,
    chainId: 143,
    decimals: 18,
    name: 'Explicit Logo Vault',
    symbol: 'eUSDC',
    logoURI: 'https://raw.githubusercontent.com/frontier-fi/metadata/main/tokens/images/syzUSD.png',
    isErc4626: true,
    underlyingTokenAddress: USDC_ADDRESS,
  } as ApiToken,
}

vi.mock('./TokensProvider', () => ({
  useTokens: () => ({
    getToken: (address: string) => mockTokens[address.toLowerCase()],
  }),
}))

const mockErc4626Metadata: Erc4626Metadata[] = [
  {
    id: 'boosted_aave',
    name: 'Aave Boosted',
    description: 'Wrapped Aave tokens',
    icon: 'aave_boosted.png',
    iconUrl:
      'https://raw.githubusercontent.com/frontier-fi/metadata/main/erc4626/icons/aave_boosted.png',
    addresses: {
      '143': [WAMON_USDC_ADDRESS],
    },
  },
  {
    id: 'boosted_aave_horizon',
    name: 'Aave Horizon Boosted',
    description: 'Wrapped Aave Horizon tokens',
    icon: 'aave_horizon_boosted.png',
    iconUrl:
      'https://raw.githubusercontent.com/frontier-fi/metadata/main/erc4626/icons/aave_horizon_boosted.png',
    ringColor: '#F67035',
    addresses: {
      '143': [AAVE_PRIME_VAULT_ADDRESS],
    },
  },
  {
    id: 'boosted_euler',
    name: 'Euler Boosted',
    description: 'Euler tokens',
    icon: 'euler_boosted.png',
    iconUrl:
      'https://raw.githubusercontent.com/frontier-fi/metadata/main/erc4626/icons/euler_boosted.png',
    ringColor: 'not-a-hex-color',
    addresses: {
      '143': [INVALID_COLOR_VAULT_ADDRESS],
    },
  },
]

describe('TokenIcon ERC4626 composition', () => {
  test('composes underlying icon with protocol badge when ERC4626 token has no logoURI', () => {
    const { container, getByAltText } = render(
      <PoolsMetadataProvider erc4626Metadata={mockErc4626Metadata} poolsMetadata={undefined}>
        <TokenIcon
          address={WAMON_USDC_ADDRESS}
          alt="waMonUSDC"
          chain={GqlChainValues.Monad}
          disablePopover
        />
      </PoolsMetadataProvider>
    )

    expect(container.querySelector('[data-erc4626-composed="true"]')).not.toBeNull()

    const underlyingImg = getByAltText('waMonUSDC')

    expect(underlyingImg.getAttribute('src')).toBe(
      `/api/proxy/image?url=${encodeURIComponent(
        'https://assets.coingecko.com/coins/images/6319/large/usdc.png'
      )}`
    )

    const badgeImg = getByAltText('Aave Boosted')

    expect(badgeImg.getAttribute('src')).toBe(
      'https://raw.githubusercontent.com/frontier-fi/metadata/main/erc4626/icons/aave_boosted.png'
    )
  })

  test('uses valid metadata ringColor and ignores malformed values', () => {
    const { container: primeContainer, getByAltText: getPrimeByAlt } = render(
      <PoolsMetadataProvider erc4626Metadata={mockErc4626Metadata} poolsMetadata={undefined}>
        <TokenIcon
          address={AAVE_PRIME_VAULT_ADDRESS}
          alt="waEthLidowstETH"
          chain={GqlChainValues.Monad}
          disablePopover
        />
      </PoolsMetadataProvider>
    )

    const primeWrapper = primeContainer.querySelector('[data-erc4626-composed="true"]')
    expect(primeWrapper).not.toBeNull()
    expect(getComputedStyle(primeWrapper!).borderColor).toBe('#F67035')

    expect(getPrimeByAlt('Aave Horizon Boosted').getAttribute('src')).toBe(
      'https://raw.githubusercontent.com/frontier-fi/metadata/main/erc4626/icons/aave_horizon_boosted.png'
    )

    const { container: invalidColorContainer } = render(
      <PoolsMetadataProvider erc4626Metadata={mockErc4626Metadata} poolsMetadata={undefined}>
        <TokenIcon
          address={INVALID_COLOR_VAULT_ADDRESS}
          alt="cUSDC"
          chain={GqlChainValues.Monad}
          disablePopover
        />
      </PoolsMetadataProvider>
    )

    const fallbackWrapper = invalidColorContainer.querySelector('[data-erc4626-composed="true"]')
    expect(fallbackWrapper).not.toBeNull()
    expect(getComputedStyle(fallbackWrapper!).borderColor).toBe('#2EE59D')
  })

  test('falls back to chain icon badge when ERC4626 token is not mapped in protocol metadata', () => {
    const { container, getByAltText } = render(
      <PoolsMetadataProvider erc4626Metadata={mockErc4626Metadata} poolsMetadata={undefined}>
        <TokenIcon
          address={UNMAPPED_VAULT_ADDRESS}
          alt="vUSDC"
          chain={GqlChainValues.Monad}
          disablePopover
        />
      </PoolsMetadataProvider>
    )

    expect(container.querySelector('[data-erc4626-composed="true"]')).not.toBeNull()
    expect(getByAltText('Monad').getAttribute('src')).toBe('/images/chains/MONAD.svg')
  })

  test('renders safely outside PoolsMetadataProvider using chain icon fallback', () => {
    const { container, getByAltText } = render(
      <TokenIcon
        address={WAMON_USDC_ADDRESS}
        alt="waMonUSDC"
        chain={GqlChainValues.Monad}
        disablePopover
      />
    )

    expect(container.querySelector('[data-erc4626-composed="true"]')).not.toBeNull()
    expect(getByAltText('Monad').getAttribute('src')).toBe('/images/chains/MONAD.svg')
  })

  test('renders explicit logoURI directly without composing an ERC4626 overlay', () => {
    const { container, getByAltText } = render(
      <PoolsMetadataProvider erc4626Metadata={mockErc4626Metadata} poolsMetadata={undefined}>
        <TokenIcon
          address={EXPLICIT_ERC4626_ADDRESS}
          alt="eUSDC"
          chain={GqlChainValues.Monad}
          disablePopover
        />
      </PoolsMetadataProvider>
    )

    expect(container.querySelector('[data-erc4626-composed="true"]')).toBeNull()

    expect(getByAltText('eUSDC').getAttribute('src')).toBe(
      'https://raw.githubusercontent.com/frontier-fi/metadata/main/tokens/images/syzUSD.png'
    )
  })

  test('renders regular non-ERC4626 token without composition', () => {
    const { container, getByAltText } = render(
      <TokenIcon address={USDC_ADDRESS} alt="USDC" chain={GqlChainValues.Monad} disablePopover />
    )

    expect(container.querySelector('[data-erc4626-composed="true"]')).toBeNull()

    expect(getByAltText('USDC').getAttribute('src')).toBe(
      `/api/proxy/image?url=${encodeURIComponent(
        'https://assets.coingecko.com/coins/images/6319/large/usdc.png'
      )}`
    )
  })
})

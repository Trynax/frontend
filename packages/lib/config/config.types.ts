import { Address } from 'viem'
import type { GqlChain } from '../shared/services/api/generated/graphql'
import type { AppChain } from '../shared/services/api/graphql-enums'
import { chains } from '@repo/lib/modules/web3/ChainConfig'
import { PoolIssue } from '../modules/pool/alerts/pool-issues/PoolIssue.type'
import { SupportedWrapHandler } from '../modules/swap/swap.types'
import { PartnerVariant, PoolDisplayType, PoolFilterType } from '../modules/pool/pool.types'
import { AppLink } from '../shared/components/navs/useNav'
import { FooterAttribution, LinkSection } from '../shared/components/navs/footer.types'
import { NetworkConfigs } from './networks'

type TokenInfo = {
  name: string
  address: Address
  symbol: string
  decimals: number
}
export interface TokensConfig {
  addresses: {
    bal: Address
    wNativeAsset: Address
    auraBal?: Address
    veBalBpt?: Address
  }
  nativeAsset: TokenInfo
  stakedAsset?: TokenInfo
  loopedAsset?: TokenInfo
  supportedWrappers?: {
    baseToken: Address
    wrappedToken: Address
    swapHandler: SupportedWrapHandler
  }[]
  doubleApprovalRequired?: string[]
  defaultSwapTokens?: {
    tokenIn?: Address
    tokenOut?: Address
  }
  popularTokens?: Record<Address, string>
}

export interface ContractsConfig {
  multicall2: Address
  multicall3?: Address
  balancer: {
    vaultV2: Address
    // TODO: make it required when v3 is deployed in all networks
    vaultV3?: Address
    vaultAdminV3?: Address
    /*
      TODO: make it required when v3 is deployed in all networks
      IDEAL: remove this config completely and use the SDK build "to" to get the required router
      */
    router?: Address
    batchRouter?: Address
    compositeLiquidityRouterBoosted?: Address
    relayerV6: Address
    minter: Address
    WeightedPool2TokensFactory?: Address
    bCoWFactory?: Address
  }
  merkl?: {
    claims: Address
  }
  feeDistributor?: Address
  veDelegationProxy?: Address
  veBAL?: Address
  permit2?: Address
  omniVotingEscrow?: Address
  gaugeWorkingBalanceHelper?: Address
  gaugeController?: Address
}

export interface PoolsConfig {
  issues: Partial<Record<PoolIssue, string[]>>
  supportsNestedActions?: boolean
  disallowNestedActions?: string[] // pool ids
}

export interface BlockExplorerConfig {
  baseUrl: string
  name: string
}

export type SupportedChainId = (typeof chains)[number]['id']

export interface NetworkConfig {
  chainId: SupportedChainId
  name: string
  shortName: string
  /** App chain id (network configs). Superset of Frontier API `GqlChain`. */
  chain: AppChain
  isTestnet?: boolean
  iconPath: string
  rpcUrl?: string
  blockExplorer: BlockExplorerConfig
  tokens: TokensConfig
  contracts: ContractsConfig
  minConfirmations?: number
  pools: PoolsConfig
  layerZeroChainId?: number
  supportsVeBalSync?: boolean
  lbps?: {
    collateralTokens: string[]
  }
  hasAura?: boolean
  snapshot?: {
    contractAddress: Address
    delegateAddress: Address
    id: `0x${string}`
  }
}

export interface Config {
  appEnv: 'dev' | 'test' | 'prod'
  apiUrl: string
  networks: NetworkConfigs
}

export interface Banners {
  headerSrc: string
  footerSrc: string
}

type VariantConfig = {
  [key in PartnerVariant]: {
    banners?: Banners
  }
}

type OptionsConfig = {
  poolDisplayType: PoolDisplayType
  hidePoolTags: string[]
  hidePoolTypes: PoolFilterType[]
  hideProtocolVersion: string[]
  /** When true, omit the Hooks filter section from the pools Filters popover. */
  hideHooksFilters?: boolean
  /** When false, treat hooks that omit reviewData in the API schema as N/A instead of unreviewed. */
  requireHookReview?: boolean
  showPoolName: boolean
  allowCreateWallet: boolean
  isOnSafeAppList: boolean
}

type Links = {
  appLinks: AppLink[]
  ecosystemLinks: AppLink[]
  socialLinks: AppLink[]
  legalLinks: AppLink[]
}

type PartnerCard = {
  backgroundImage: string
  bgColor: string
  ctaText: string
  ctaUrl: string
  description: string
  iconName: string
  title: string
  externalLink?: boolean
}

export type PromoItem = {
  id: number
  icon: string
  label: string
  title: string
  description: string
  buttonText?: string
  buttonLink?: string
  linkText?: string
  linkURL?: string
  linkExternal?: boolean
  bgImageActive?: {
    directory: string
    imgName: string
  }
  bgImageInactive?: {
    directory: string
    imgName: string
  }
}

export interface ProjectConfig {
  projectId: 'frontier'
  projectUrl: string
  appUrl: string
  projectName: string
  /** Subtitle displayed beneath the Pools page heading. */
  poolsTagline?: string
  announcement?: string
  /** Registered legal entity users contract with (Terms of Use, Privacy Policy). */
  legalEntityName: string
  projectLogo: string
  /** Prefix prepended to suggested pool token symbols in the pool creator (e.g. '0xFF-'). */
  poolSymbolPrefix: string
  acceptedPoliciesVersion: number | undefined
  supportedNetworks: GqlChain[]
  corePoolId: string // this prop is used to adjust the color of the SparklesIcon
  variantConfig?: VariantConfig
  defaultNetwork: GqlChain
  ensNetwork: GqlChain
  delegateOwner: Address
  options: OptionsConfig
  links: Links
  footer: {
    linkSections: LinkSection[]
    attribution?: FooterAttribution
  }
  cowSupportedNetworks: AppChain[]
  networksForProtocolStats?: GqlChain[]
  partnerCards?: PartnerCard[]
  merklRewardsChains: GqlChain[]
  promoItems?: PromoItem[]
  /** KyberSwap Aggregator API integration (used by the Add Liquidity Zap tab) */
  kyberswap?: {
    /** Sent as the onchain `source` tag (and `x-client-id` only on the keyless public fallback; omitted alongside `X-Api-Key`) */
    clientId: string
    /** Optional override/extension for allowlisted KyberSwap aggregator router addresses */
    allowedRouters?: Address[]
  }
}

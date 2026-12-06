import { ProjectConfig } from '@repo/lib/config/config.types'
import { PartnerVariant, PoolDisplayType, PoolFilterType } from '@repo/lib/modules/pool/pool.types'
import { GqlChainValues, GqlPoolTypeValues } from '@repo/lib/shared/services/api/graphql-enums'

const hiddenPoolTypes: PoolFilterType[] = [
  GqlPoolTypeValues.Fx,
  GqlPoolTypeValues.CowAmm,
  GqlPoolTypeValues.QuantAmmWeighted,
  'AUTORANGE',
]

export const ProjectConfigFrontier: ProjectConfig = {
  projectId: 'frontier',
  projectName: 'Frontier Finance',
  announcement:
    'Welcome to the frontier of finance. Please enjoy zero protocol fees while it lasts!',
  poolsTagline:
    'The official fork of the Balancer V3 protocol. New smart contract addresses, same audited bytecode',
  legalEntityName: 'Frontier Finance',
  projectUrl: 'https://frontier.fi',
  appUrl: 'https://app.frontier.fi',
  projectLogo: '/images/icons/0xff.png',
  poolSymbolPrefix: '0xFF-',
  acceptedPoliciesVersion: undefined,
  supportedNetworks: [
    GqlChainValues.Mainnet,
    GqlChainValues.Base,
    GqlChainValues.Monad,
    GqlChainValues.Sepolia,
  ],
  variantConfig: {
    [PartnerVariant.cow]: {
      banners: {
        headerSrc: '/images/partners/cow-header.svg',
        footerSrc: '/images/partners/cow-footer.svg',
      },
    },
  },
  corePoolId: '0x5c6ee304399dbdb9c8ef030ab642b10820db8f56000200000000000000000014', // veBAL BAL8020 (Balancer 80 BAL 20 WETH) pool on Ethereum
  defaultNetwork: GqlChainValues.Mainnet,
  ensNetwork: GqlChainValues.Mainnet,
  delegateOwner: '0xba1ba1ba1ba1ba1ba1ba1ba1ba1ba1ba1ba1ba1b',
  // Merkl supports Mainnet, Base, and Monad; Sepolia is unsupported (api.merkl.xyz returns 400).
  merklRewardsChains: [GqlChainValues.Mainnet, GqlChainValues.Base, GqlChainValues.Monad],
  kyberswap: {
    clientId: 'frontier-finance',
  },
  options: {
    poolDisplayType: PoolDisplayType.TokenPills,
    hidePoolTags: ['DYNAMIC_ECLP', 'VE8020'],
    hidePoolTypes: hiddenPoolTypes,
    hideProtocolVersion: ['v2', 'v3', 'cow'],
    hideHooksFilters: true,
    requireHookReview: false,
    showPoolName: false,
    allowCreateWallet: true,
    isOnSafeAppList: true,
  },
  links: {
    appLinks: [],
    ecosystemLinks: [
      { label: 'Pool creator', href: '/create' },
      { label: 'Blog', href: 'https://medium.com/balancer-protocol' },
      { label: 'Docs', href: 'https://docs.balancer.fi/' },
    ],
    socialLinks: [
      {
        iconType: 'x',
        label: 'X',
        href: 'https://x.com/frontier_fi',
      },
      {
        iconType: 'github',
        label: 'GitHub',
        href: 'https://github.com/frontier-fi/',
      },
      {
        iconType: 'defillama',
        label: 'DefiLlama',
        href: 'https://defillama.com/protocol/frontier-finance',
      },
      {
        iconType: 'debank',
        label: 'DeBank',
        href: 'https://debank.com/profile/0xFF00009C1A83Ec25434522ef355b99e9a70000FF',
      },
    ],
    legalLinks: [],
  },
  footer: {
    linkSections: [
      {
        title: 'Build',
        links: [
          { label: 'Home', href: '/' },
          { label: 'Docs', href: 'https://docs.balancer.fi', isExternal: true },
          {
            label: 'Code & Contracts',
            href: 'https://github.com/frontier-fi/',
            isExternal: true,
          },
        ],
      },
      {
        title: 'Use',
        links: [
          { label: 'Explore pools', href: '/pools' },
          { label: 'Swap tokens', href: '/swap' },
          { label: 'View portfolio', href: '/portfolio' },
        ],
      },
      {
        title: 'Info',
        links: [
          { label: 'Status', href: 'https://status.frontier.fi', isExternal: true },
          { label: '3rd party services', href: '/3rd-party-services' },
          { label: 'Risks', href: '/risks' },
        ],
      },
    ],
    attribution: {
      label: 'Built by',
      name: 'MAXYZ',
      href: 'https://maxyz.xyz',
    },
  },
  cowSupportedNetworks: [],
  partnerCards: [],
  promoItems: [],
}

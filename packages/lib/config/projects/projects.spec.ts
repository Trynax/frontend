import { describe, expect, test } from 'vitest'
import { ProjectConfigFrontier } from './frontier'

describe('Project configs', () => {
  test('frontier project config has required identity fields', () => {
    expect(ProjectConfigFrontier.projectId).toBeTypeOf('string')
    expect(ProjectConfigFrontier.projectName).toBeTypeOf('string')
    expect(ProjectConfigFrontier.projectUrl).toBeTypeOf('string')
    expect(ProjectConfigFrontier.appUrl).toBeTypeOf('string')
    expect(ProjectConfigFrontier.projectLogo).toBeTypeOf('string')
  })

  test('frontier options match Frontier deploy', () => {
    expect(ProjectConfigFrontier.projectId).toBe('frontier')
    expect(ProjectConfigFrontier.options.allowCreateWallet).toBe(true)
    expect(ProjectConfigFrontier.options.isOnSafeAppList).toBe(true)
    expect(ProjectConfigFrontier.supportedNetworks).toContain('MAINNET')
    expect(ProjectConfigFrontier.supportedNetworks).toContain('BASE')
    expect(ProjectConfigFrontier.supportedNetworks).toContain('MONAD')
    expect(ProjectConfigFrontier.supportedNetworks).toContain('SEPOLIA')
    expect(ProjectConfigFrontier.defaultNetwork).toBe('MAINNET')
    expect(ProjectConfigFrontier.ensNetwork).toBe('MAINNET')
    expect(ProjectConfigFrontier.corePoolId).toBeUndefined()
  })

  test('frontier footer columns, attribution, and social links include DefiLlama, DeBank, Status, and MAXYZ', () => {
    expect(ProjectConfigFrontier.footer.linkSections.map(s => s.title)).toEqual([
      'Build',
      'Use',
      'Info',
    ])

    const infoSection = ProjectConfigFrontier.footer.linkSections.find(s => s.title === 'Info')

    expect(infoSection?.links).toEqual([
      {
        label: 'Status',
        href: 'https://status.frontier.fi',
        isExternal: true,
      },
      {
        label: '3rd party services',
        href: '/3rd-party-services',
      },
      {
        label: 'Risks',
        href: '/risks',
      },
    ])

    expect(ProjectConfigFrontier.links.legalLinks).toEqual([])

    expect(ProjectConfigFrontier.footer.attribution).toEqual({
      label: 'Built by',
      name: 'MAXYZ',
      href: 'https://maxyz.xyz',
    })

    expect(ProjectConfigFrontier.links.socialLinks).toContainEqual({
      iconType: 'defillama',
      label: 'DefiLlama',
      href: 'https://defillama.com/protocol/frontier-finance',
    })

    expect(ProjectConfigFrontier.links.socialLinks).toContainEqual({
      iconType: 'debank',
      label: 'DeBank',
      href: 'https://debank.com/profile/0xFF00009C1A83Ec25434522ef355b99e9a70000FF',
    })
  })
})

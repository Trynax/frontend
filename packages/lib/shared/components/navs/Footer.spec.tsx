import { ChakraProvider } from '@chakra-ui/react'
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { MaxyzLogo } from '../icons/logos/MaxyzLogo'
import { Footer } from './Footer'

describe('Footer', () => {
  it('renders Build, Use, and Info columns, DefiLlama and DeBank social buttons, and MAXYZ attribution', () => {
    render(
      <Footer
        attributionLogo={<MaxyzLogo height={18} />}
        logoType={<span>Logo</span>}
        subTitle="Footer subtitle"
        title="The Frontier AMM"
      />,
      { wrapper: ChakraProvider }
    )

    expect(screen.getByText('Build')).toBeVisible()
    expect(screen.getByText('Use')).toBeVisible()
    expect(screen.getByText('Info')).toBeVisible()

    const statusLink = screen.getByRole('link', { name: 'Status' })
    expect(statusLink).toHaveAttribute('href', 'https://status.frontier.fi')
    expect(statusLink).toHaveAttribute('target', '_blank')

    const thirdPartyLink = screen.getByRole('link', { name: '3rd party services' })
    expect(thirdPartyLink).toHaveAttribute('href', '/3rd-party-services')

    const risksLink = screen.getByRole('link', { name: 'Risks' })
    expect(risksLink).toHaveAttribute('href', '/risks')

    const defiLlamaLink = screen.getByRole('link', { name: 'DefiLlama' })
    expect(defiLlamaLink).toHaveAttribute('href', 'https://defillama.com/protocol/frontier-finance')
    expect(defiLlamaLink).toHaveAttribute('target', '_blank')
    expect(defiLlamaLink.querySelector('svg')).not.toBeNull()

    const deBankLink = screen.getByRole('link', { name: 'DeBank' })

    expect(deBankLink).toHaveAttribute(
      'href',
      'https://debank.com/profile/0xFF00009C1A83Ec25434522ef355b99e9a70000FF'
    )

    expect(deBankLink).toHaveAttribute('target', '_blank')
    expect(deBankLink.querySelector('svg')).not.toBeNull()

    const attributionLink = screen.getByRole('link', { name: 'Built by MAXYZ' })
    expect(attributionLink).toHaveAttribute('href', 'https://maxyz.xyz')
    expect(attributionLink).toHaveAttribute('target', '_blank')
    expect(attributionLink.querySelector('svg')).not.toBeNull()
  })
})

import { PROJECT_CONFIG } from '@repo/lib/config/getProjectConfig'
import { DefaultPageContainer } from '@repo/lib/shared/components/containers/DefaultPageContainer'
import { ZapPage } from '@repo/lib/modules/zap/ZapPage'
import { Metadata } from 'next'

export const metadata: Metadata = {
  title: `Zap into a pool on ${PROJECT_CONFIG.projectName}`,
  description: `Add liquidity to any ${PROJECT_CONFIG.projectName} V3 pool with a single token.`,
}

export default function Page() {
  return (
    <DefaultPageContainer minH="100vh">
      <ZapPage />
    </DefaultPageContainer>
  )
}

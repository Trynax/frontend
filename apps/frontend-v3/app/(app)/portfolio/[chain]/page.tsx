import { notFound } from 'next/navigation'
import { tryGetSupportedChainSlug } from '@repo/lib/modules/pool/pool.utils'
import { TransactionStateProvider } from '@repo/lib/modules/transactions/transaction-steps/TransactionStateProvider'
import ClaimNetworkPoolsLayoutWrapper from '@repo/lib/modules/portfolio/PortfolioClaim/ClaimNetworkPools/ClaimNetworkPoolsLayoutWrapper'

type Props = {
  params: Promise<{ chain: string }>
}

export default async function NetworkClaim({ params }: Props) {
  const { chain } = await params

  if (!tryGetSupportedChainSlug(chain)) {
    notFound()
  }

  return (
    <TransactionStateProvider>
      <ClaimNetworkPoolsLayoutWrapper />
    </TransactionStateProvider>
  )
}

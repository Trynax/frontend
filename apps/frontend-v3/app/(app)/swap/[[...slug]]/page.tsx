import { SwapForm } from '@repo/lib/modules/swap/SwapForm'
import { Metadata } from 'next'

export const metadata: Metadata = {
  title: 'Swap tokens on Frontier Finance',
  description:
    'Swap tokens on networks like Ethereum, Base, and Monad via the Frontier Finance decentralized exchange',
}

export default function SwapPage() {
  return <SwapForm />
}

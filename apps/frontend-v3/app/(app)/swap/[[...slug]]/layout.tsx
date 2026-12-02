import { PropsWithChildren } from 'react'
import { notFound } from 'next/navigation'
import { tryGetSupportedChainSlug } from '@repo/lib/modules/pool/pool.utils'
import { getSwapPathParams } from '@repo/lib/modules/swap/getSwapPathParams'
import SwapLayout from '@repo/lib/modules/swap/SwapLayout'
import { DefaultPageContainer } from '@repo/lib/shared/components/containers/DefaultPageContainer'
import { SwapProviderProps } from '@repo/lib/modules/swap/SwapProvider'

type Props = PropsWithChildren<{
  params: Promise<{ slug?: string[] }>
}>

export default async function Layout({ params, children }: Props) {
  const resolvedParams = await params
  const pathParams = getSwapPathParams(resolvedParams.slug)

  if (pathParams.chain && !tryGetSupportedChainSlug(pathParams.chain)) {
    notFound()
  }

  const swapProps: SwapProviderProps = {
    pathParams,
  }

  return (
    <DefaultPageContainer minH="100vh">
      <SwapLayout props={swapProps}>{children}</SwapLayout>
    </DefaultPageContainer>
  )
}

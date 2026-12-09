import { ApolloClient } from '@apollo/client'
import { ChainSlug, tryGetSupportedChainSlug } from '../pool.utils'
import { GetPoolDocument } from '@repo/lib/shared/services/api/generated/graphql'
import { ensureError } from '@repo/lib/shared/utils/errors'

export async function getPoolQuery(apolloClient: ApolloClient, chain: ChainSlug, id: string) {
  const _chain = tryGetSupportedChainSlug(chain)
  if (!_chain) return { data: null, error: new Error(`Unsupported chain: ${chain}`) }
  const variables = { id: id.toLowerCase(), chain: _chain }

  try {
    const result = await apolloClient.query({
      query: GetPoolDocument,
      variables,
      context: {
        fetchOptions: {
          next: { revalidate: 30 },
        },
      },
    })

    return { data: result.data, error: null }
  } catch (error: unknown) {
    return { data: null, error: ensureError(error) }
  }
}

import { base, mainnet, monad, sepolia } from 'viem/chains'
import { Address, Hex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { drpcUrlByChainId } from '@repo/lib/shared/utils/rpc'
import { PROJECT_CONFIG } from '@repo/lib/config/getProjectConfig'
import type { GqlChain } from '@repo/lib/shared/services/api/generated/graphql'
import { GqlChainValues } from '@repo/lib/shared/services/api/graphql-enums'

type NetworksWithFork = readonly [typeof mainnet, typeof sepolia, typeof base, typeof monad]
export type ChainIdWithFork = NetworksWithFork[number]['id']

const gqlChainToForkChainId: Partial<Record<GqlChain, ChainIdWithFork>> = {
  [GqlChainValues.Mainnet]: mainnet.id,
  [GqlChainValues.Sepolia]: sepolia.id,
  [GqlChainValues.Base]: base.id,
  [GqlChainValues.Monad]: monad.id,
}

export function getForkChainId(chain: GqlChain): ChainIdWithFork {
  return gqlChainToForkChainId[chain] ?? sepolia.id
}

export function isChainSupported(chain: GqlChain): boolean {
  return (PROJECT_CONFIG.supportedNetworks as readonly GqlChain[]).includes(chain)
}

export function getSupportedForkChainIds(): ChainIdWithFork[] {
  return PROJECT_CONFIG.supportedNetworks
    .map(chain => gqlChainToForkChainId[chain])
    .filter((chainId): chainId is ChainIdWithFork => chainId !== undefined)
}

export type NetworkSetup = {
  chainId: ChainIdWithFork
  fallBackRpc: string | undefined
  port: number
  forkBlockNumber?: bigint
  /**
   * Blocks behind latest head to fork from when `forkBlockNumber` is omitted.
   * Avoids both dRPC cross-node tip lag (forking raw `latest`) and historical
   * state pruning on non-archive upstreams (pinning an aging block).
   */
  forkBlockLag?: bigint
}

export const defaultAnvilTestPrivateKey =
  '0x7dab599bf65d431bbe35d626d2c479f90b024c4981ec034c8b229468a05ea3d3'

export const defaultTestUserAccount = privateKeyToAccount(defaultAnvilTestPrivateKey as Hex).address
export const alternativeTestUserAccount = '0x625Ac6ECB5FE349398368e468cA037E3cC19592A'
export const userStakedInNonPreferentialGauge = '0x8163A459AC37f79D7E6845D4A3839AAa7F7f1bAd'

export const testAccounts: Address[] = [
  // Wagmi accounts
  defaultTestUserAccount,
  alternativeTestUserAccount,
  // Real accounts
  userStakedInNonPreferentialGauge,
]

export function testAccountIndex(account: Address) {
  const index = testAccounts.indexOf(account)

  if (index < 0) {
    throw Error(`Account ${account} not found in test accounts.`)
  }

  return index
}

const ANVIL_PORTS: Record<ChainIdWithFork, number> = {
  //Ports separated by 100 to avoid port collision when running tests in parallel
  [mainnet.id]: 8645,
  [sepolia.id]: 8845,
  [base.id]: 8945,
  [monad.id]: 9245,
}

/*
 * Set forkBlockNumber for chains whose integration tests assert pinned historical state.
 * For chains that only need recent state, set forkBlockLag to fork at `latest - forkBlockLag`
 * so tests stay behind cross-node tip lag while remaining inside non-archive state retention.
 */
export const ANVIL_NETWORKS: Record<ChainIdWithFork, NetworkSetup> = {
  [mainnet.id]: {
    chainId: mainnet.id,
    fallBackRpc: 'https://mainnet.gateway.tenderly.co',
    port: ANVIL_PORTS[mainnet.id],
    forkBlockNumber: 26488000n,
  },
  [sepolia.id]: {
    chainId: sepolia.id,
    fallBackRpc: 'https://sepolia.gateway.tenderly.co',
    port: ANVIL_PORTS[sepolia.id],
    forkBlockNumber: 12099000n,
  },
  [base.id]: {
    chainId: base.id,
    fallBackRpc: 'https://base.gateway.tenderly.co',
    port: ANVIL_PORTS[base.id],
    forkBlockLag: 10n,
  },
  [monad.id]: {
    chainId: monad.id,
    fallBackRpc: 'https://monad.gateway.tenderly.co',
    port: ANVIL_PORTS[monad.id],
    forkBlockLag: 100n,
  },
}

/*
    In vitest, each thread is assigned a unique numerical id (`process.env.VITEST_POOL_ID`).
    When jobId is provided, the fork proxy uses this id to create a different local rpc url (e.g. `http://127.0.0.1:/port/jobId>/`
    so that tests can be run in parallel (depending on the number of threads of the host machine)
*/
export const pool = Number(process.env.VITEST_POOL_ID ?? 1)

export function getTestRpcSetup(networkName: ChainIdWithFork) {
  const network = ANVIL_NETWORKS[networkName]
  const port = network.port
  const rpcUrl = `http://127.0.0.1:${port}/${pool}`
  return { port, rpcUrl }
}

/*
 *  We currently use Drpc for all integration tests
 */
export function getForkUrl(chainId: ChainIdWithFork, verbose = false): string {
  const network = ANVIL_NETWORKS[chainId]
  const privateKey = process.env['DRPC_API_KEY']

  if (!privateKey) {
    throw Error(`Please set the DRPC_API_KEY environment variable.`)
  }

  if (privateKey) {
    return drpcUrlByChainId(chainId, privateKey)
  }

  if (!network.fallBackRpc) {
    throw Error(`Please add a fallback RPC for ${network.chainId} network.`)
  }

  if (verbose) {
    console.warn(`Falling back to \`${network.fallBackRpc}\`.`)
  }

  return network.fallBackRpc
}

const FORK_BLOCK_FETCH_TIMEOUT_MS = 10_000
const FORK_BLOCK_MAX_ATTEMPTS = 3

export async function resolveForkBlockNumber(
  forkUrl: string,
  network: Pick<NetworkSetup, 'chainId' | 'forkBlockNumber' | 'forkBlockLag'>,
  fetchImpl: typeof fetch = fetch
): Promise<bigint | undefined> {
  if (network.forkBlockNumber !== undefined) {
    return network.forkBlockNumber
  }

  if (network.forkBlockLag === undefined) {
    return undefined
  }

  if (network.forkBlockLag < 0n) {
    throw new Error(
      `Invalid negative forkBlockLag (${network.forkBlockLag}) for chain ${network.chainId}`
    )
  }

  let lastError: unknown

  for (let attempt = 1; attempt <= FORK_BLOCK_MAX_ATTEMPTS; attempt++) {
    try {
      const response = await fetchImpl(forkUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_blockNumber', params: [] }),
        signal: AbortSignal.timeout(FORK_BLOCK_FETCH_TIMEOUT_MS),
      })

      if (!response.ok) {
        throw new Error(`HTTP ${response.status} ${response.statusText}`)
      }

      const payload = (await response.json()) as {
        result?: unknown
        error?: { code?: number; message?: string }
      }

      if (payload.error) {
        throw new Error(
          `RPC error ${payload.error.code ?? 'unknown'}: ${payload.error.message ?? 'unknown error'}`
        )
      }

      if (typeof payload.result !== 'string' || !/^0x[0-9a-fA-F]+$/.test(payload.result)) {
        throw new Error(`Unexpected eth_blockNumber result: ${String(payload.result)}`)
      }

      const headBlock = BigInt(payload.result)

      return headBlock > network.forkBlockLag ? headBlock - network.forkBlockLag : 0n
    } catch (error) {
      lastError = error

      if (attempt < FORK_BLOCK_MAX_ATTEMPTS) {
        await new Promise(resolve => setTimeout(resolve, 250 * attempt))
      }
    }
  }

  throw new Error(
    `Failed to resolve dynamic fork block for chain ${network.chainId} after ${FORK_BLOCK_MAX_ATTEMPTS} attempts: ${
      lastError instanceof Error ? lastError.message : String(lastError)
    }`
  )
}

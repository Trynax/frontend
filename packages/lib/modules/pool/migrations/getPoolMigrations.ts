import { ChainId, vaultAdminAbi_V3, vaultExtensionAbi_V3 } from '@frontier-fi/sdk'
import { getChainId } from '@repo/lib/config/app.config'
import { chainToSlugMap } from '@repo/lib/modules/pool/pool.utils'
import { balancerV2VaultAbi } from '@repo/lib/modules/web3/contracts/abi/generated'
import { AppChain, GqlChainValues } from '@repo/lib/shared/services/api/graphql-enums'
import { abbreviateAddress, isSameAddress } from '@repo/lib/shared/utils/addresses'
import { drpcUrlByChainId } from '@repo/lib/shared/utils/rpc'
import { logServerEvent, stripServerSecrets } from '@repo/lib/shared/utils/server-log'
import { mins } from '@repo/lib/shared/utils/time'
import {
  Address,
  Chain,
  createPublicClient,
  erc20Abi,
  fallback,
  Hex,
  http,
  zeroAddress,
} from 'viem'
import { base, mainnet, monad } from 'viem/chains'
import {
  BALANCER_MAINNET_GAUGE_FACTORY_V2,
  BALANCER_V2_CONTRACTS,
  balancerV2GaugeFactoryAbi,
  balancerV2PoolReadAbi,
  isBalV2SupportedChain,
} from './balv2.constants'
import { BALANCER_V3_CONTRACTS, isBalV3SupportedChain } from './balv3.constants'

const POOL_MIGRATIONS_URL =
  'https://raw.githubusercontent.com/frontier-fi/metadata/main/pools/migration.json'

const FETCH_TIMEOUT_MS = 5_000
const RPC_REQUEST_TIMEOUT_MS = 3_500
export const HYDRATION_DEADLINE_MS = 8_000
const MIGRATIONS_CACHE_TTL_MS = mins(5).toMs()
const PARTIAL_MIGRATIONS_CACHE_TTL_MS = mins(1).toMs()
const NEGATIVE_MIGRATIONS_CACHE_TTL_MS = 30_000

const VIEM_CHAINS_BY_ID: Record<number, Chain> = {
  [ChainId.MAINNET]: mainnet,
  [ChainId.BASE]: base,
  [ChainId.MONAD]: monad,
}

// Mirrors ChainConfig.tsx rpcFallbacks: dRPC primary (when DRPC_API_KEY is set), Tenderly gateway fallback only.
const SERVER_RPC_FALLBACKS: Record<number, readonly string[]> = {
  [ChainId.MAINNET]: ['https://mainnet.gateway.tenderly.co'],
  [ChainId.BASE]: ['https://base.gateway.tenderly.co'],
  [ChainId.MONAD]: ['https://monad.gateway.tenderly.co'],
}

export type BalV3MigrationToken = {
  index: number
  address: Address
  symbol: string
  decimals: number
  isErc4626?: boolean
  /** True ONLY when exiting via CompositeLiquidityRouter AND target Frontier pool does NOT accept `address` directly */
  unwrapOnExit?: boolean
  underlyingToken?: {
    address: Address
    symbol: string
    decimals: number
  }
}

export type SourceBalV3PoolInfo = {
  protocol: 3
  chainId: number
  id: Address
  name: string
  symbol: string
  type: 'STABLE' | 'WEIGHTED' | 'GYROE' | (string & {})
  gaugeAddress?: Address
  gaugeAddresses?: Address[]
  isPaused?: boolean
  isInRecoveryMode?: boolean
  isVaultPaused?: boolean
  tokens: BalV3MigrationToken[]
}

export type BalV2PoolKind = 'composableStable' | 'standard'

export type SourceBalV2PoolInfo = {
  protocol: 2
  chainId: number
  /** 20-byte pool/BPT contract address (lowercase) */
  id: Address
  /** 32-byte Balancer V2 poolId returned by `pool.getPoolId()` */
  poolId: Hex
  name: string
  symbol: string
  type: 'COMPOSABLE_STABLE' | 'WEIGHTED' | 'GYROE' | 'STABLE' | (string & {})
  v2PoolKind: BalV2PoolKind
  /** Index of the pool's own BPT inside `VaultV2.getPoolTokens(poolId)` (ComposableStable only) */
  bptIndex?: number
  /** Exact ordered token list returned by `VaultV2.getPoolTokens(poolId)` (includes BPT for ComposableStable) */
  vaultAssets: Address[]
  gaugeAddress?: Address
  gaugeAddresses?: Address[]
  /** Optional Aave Safety Module StakeToken contract wrapping this BPT (e.g. stkABPTv2) */
  aaveStakeToken?: Address
  isPaused?: boolean
  isInRecoveryMode?: boolean
  /** Non-BPT pool tokens in Vault order */
  tokens: BalV3MigrationToken[]
}

export type SourceMigrationPoolInfo = SourceBalV3PoolInfo | SourceBalV2PoolInfo

export type TargetFrontierPoolInfo = {
  protocol: 3
  chainId: number
  id: Address
  name?: string
  symbol?: string
}

export type PoolInfo = {
  protocol: number
  chainId: number
  id: string
}

export type PoolMigration = {
  old: SourceMigrationPoolInfo
  new: TargetFrontierPoolInfo
}

export type CompactPoolMigration = {
  old: string
  new: string
  gauges?: string[]
  aaveStakeToken?: string
}

export type RawPoolMigrationEntry = PoolMigration | CompactPoolMigration

export type ParsedPoolRef = {
  protocol: 2 | 3
  gqlChain: AppChain
  chainId: number
  id: Address
}

export type CompactMigrationPair = {
  old: ParsedPoolRef
  new: ParsedPoolRef
  gauges?: Address[]
  aaveStakeToken?: Address
}

export type OnChainMulticallClient = {
  multicall: (params: {
    allowFailure: true
    contracts: readonly any[]
  }) => Promise<
    Array<{ status: 'success'; result: unknown } | { status: 'failure'; error: unknown }>
  >
}

export type HydrateCompactMigrationsOptions = {
  getClient?: (chainId: number, signal?: AbortSignal) => OnChainMulticallClient | undefined
  hydrationDeadlineMs?: number
  enableCacheInTests?: boolean
}

type HydratedUnderlyingToken = {
  address: Address
  symbol: string
  decimals: number
}

type HydratedSourceToken = {
  index?: number | null
  address: Address
  symbol: string
  decimals: number
  isErc4626?: boolean | null
  underlyingToken?: HydratedUnderlyingToken | null
}

type HydratedOnChainV3SourcePool = {
  protocol: 3
  id: Address
  chain: AppChain
  chainId: number
  name: string
  symbol: string
  type: string
  isPaused: boolean
  isInRecoveryMode: boolean
  isVaultPaused: boolean
  gaugeAddresses: Address[]
  poolTokens: HydratedSourceToken[]
}

type HydratedOnChainV2SourcePool = {
  protocol: 2
  id: Address
  poolId: Hex
  chain: AppChain
  chainId: number
  name: string
  symbol: string
  type: string
  v2PoolKind: BalV2PoolKind
  bptIndex?: number
  vaultAssets: Address[]
  isPaused: boolean
  isInRecoveryMode: boolean
  gaugeAddresses: Address[]
  poolTokens: HydratedSourceToken[]
}

type HydratedOnChainSourcePool = HydratedOnChainV3SourcePool | HydratedOnChainV2SourcePool

type HydratedTargetToken = {
  index?: number | null
  address: string
  useUnderlyingForAddRemove?: boolean | null
  underlyingToken?: {
    address: string
  } | null
}

type HydratedTargetPool = {
  id: string
  chain: AppChain
  protocolVersion?: number | null
  name?: string | null
  symbol?: string | null
  poolTokens: HydratedTargetToken[]
}

const SLUG_TO_GQL_CHAIN: Record<string, AppChain> = {
  ...Object.fromEntries(
    Object.entries(chainToSlugMap).map(([gqlChain, slug]) => [slug, gqlChain as AppChain])
  ),
  mainnet: GqlChainValues.Mainnet,
}

function getFrontierApiUrl(): string {
  return process.env.NEXT_PUBLIC_API_URL || 'https://api.frontier.fi/graphql'
}

export function isBalV2SourcePool(
  oldPool: SourceMigrationPoolInfo
): oldPool is SourceBalV2PoolInfo {
  return oldPool.protocol === 2
}

export function isBalV3SourcePool(
  oldPool: SourceMigrationPoolInfo
): oldPool is SourceBalV3PoolInfo {
  return oldPool.protocol === 3
}

/**
 * Returns true when a Balancer V3 source pool must exit via `Router.removeLiquidityRecovery`
 * (and therefore cannot unwrap ERC-4626 tokens via `CompositeLiquidityRouter`).
 * Covers pool pause, pool recovery mode, and Vault-wide pause (`Vault.isVaultPaused()`).
 */
export function isBalV3RecoveryOnly(
  oldPool: Pick<SourceBalV3PoolInfo, 'isPaused' | 'isInRecoveryMode' | 'isVaultPaused'>,
  isVaultPaused?: boolean
): boolean {
  return Boolean(
    oldPool.isPaused || oldPool.isInRecoveryMode || oldPool.isVaultPaused || isVaultPaused
  )
}

function normalizeAddressList(values: readonly unknown[]): Address[] {
  const seen = new Set<string>()
  const result: Address[] = []

  for (const candidate of values) {
    if (!isAddressLike(candidate) || isSameAddress(candidate, zeroAddress)) continue
    const normalized = candidate.toLowerCase() as Address
    if (seen.has(normalized)) continue
    seen.add(normalized)
    result.push(normalized)
  }

  return result
}

/**
 * Returns deduplicated, normalized non-zero Balancer gauge addresses configured for a source pool,
 * accepting both the newer `gaugeAddresses[]` list and legacy singular `gaugeAddress`.
 */
export function getSourcePoolGaugeAddresses(oldPool: SourceMigrationPoolInfo): Address[] {
  return normalizeAddressList([...(oldPool.gaugeAddresses ?? []), oldPool.gaugeAddress])
}

const HYDRATE_TARGET_POOLS_QUERY = `
  query HydrateMigrationTargetPools($idIn: [String!], $chainIn: [GqlChain!]) {
    poolGetPools(where: { idIn: $idIn, chainIn: $chainIn, protocolVersionIn: [3] }) {
      id
      chain
      name
      symbol
      poolTokens {
        index
        address
        useUnderlyingForAddRemove
        underlyingToken {
          address
        }
      }
    }
  }
`

const HYDRATE_TARGET_POOL_SINGLE_QUERY = `
  query HydrateMigrationTargetPool($id: String!, $chain: GqlChain!) {
    poolGetPool(id: $id, chain: $chain) {
      id
      chain
      protocolVersion
      name
      symbol
      poolTokens {
        index
        address
        useUnderlyingForAddRemove
        underlyingToken {
          address
        }
      }
    }
  }
`

function getServerRpcUrls(chainId: number): string[] {
  const urls: string[] = []
  const drpcKey = process.env.DRPC_API_KEY

  if (drpcKey) {
    try {
      urls.push(drpcUrlByChainId(chainId, drpcKey))
    } catch {
      // Ignore unsupported dRPC chain id
    }
  }

  for (const fallbackUrl of SERVER_RPC_FALLBACKS[chainId] ?? []) {
    urls.push(fallbackUrl)
  }

  return [...new Set(urls)]
}

function createServerPublicClient(
  chainId: number,
  signal?: AbortSignal
): OnChainMulticallClient | undefined {
  const chain = VIEM_CHAINS_BY_ID[chainId]
  const urls = getServerRpcUrls(chainId)

  if (!chain || urls.length === 0) return undefined

  const client = createPublicClient({
    chain,
    transport: fallback(
      urls.map(url =>
        http(url, {
          timeout: RPC_REQUEST_TIMEOUT_MS,
          retryCount: 0,
          ...(signal ? { fetchOptions: { signal } } : {}),
        })
      ),
      { rank: false }
    ),
  })

  return {
    multicall: params =>
      client.multicall({
        allowFailure: true,
        contracts: params.contracts as any,
      }) as Promise<
        Array<{ status: 'success'; result: unknown } | { status: 'failure'; error: unknown }>
      >,
  }
}

function createScopedFetchSignal(
  timeoutMs: number,
  parentSignal?: AbortSignal
): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)

  const onParentAbort = () => controller.abort()

  if (parentSignal) {
    if (parentSignal.aborted) {
      controller.abort()
    } else {
      parentSignal.addEventListener('abort', onParentAbort, { once: true })
    }
  }

  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer)
      parentSignal?.removeEventListener('abort', onParentAbort)
    },
  }
}

function raceWithAbortSignal<T>(
  promise: Promise<T>,
  signal?: AbortSignal
): Promise<{ timedOut: false; value: T } | { timedOut: true }> {
  if (!signal) {
    return promise.then(value => ({ timedOut: false as const, value }))
  }

  if (signal.aborted) {
    // Suppress late rejections from already-started work after deadline expiry.
    void promise.catch(() => undefined)
    return Promise.resolve({ timedOut: true as const })
  }

  return new Promise((resolve, reject) => {
    const onAbort = () => {
      void promise.catch(() => undefined)
      resolve({ timedOut: true })
    }

    signal.addEventListener('abort', onAbort, { once: true })

    promise.then(
      value => {
        signal.removeEventListener('abort', onAbort)
        resolve({ timedOut: false, value })
      },
      error => {
        signal.removeEventListener('abort', onAbort)

        if (signal.aborted) {
          resolve({ timedOut: true })
        } else {
          reject(error)
        }
      }
    )
  })
}

export function parseCompactPoolRef(raw: string): ParsedPoolRef | undefined {
  const stripped = raw
    .trim()
    .replace(/^\/+/, '')
    .replace(/^pools\//i, '')

  const parts = stripped.split('/').filter(Boolean)

  if (parts.length !== 3) return undefined

  const [chainPart, variantPart, idPart] = parts

  if (!chainPart || !variantPart || !idPart) return undefined

  const normalizedVariant = variantPart.toLowerCase()
  const protocol = normalizedVariant === 'v3' ? 3 : normalizedVariant === 'v2' ? 2 : undefined

  if (!protocol) return undefined

  const normalizedId = idPart.trim().toLowerCase()

  if (!/^0x[a-f0-9]{40}$/.test(normalizedId)) return undefined

  const gqlChain = SLUG_TO_GQL_CHAIN[chainPart.trim().toLowerCase()]

  if (!gqlChain) return undefined

  const chainId = getChainId(gqlChain)

  if (protocol === 2 && !isBalV2SupportedChain(chainId)) return undefined
  if (protocol === 3 && !isBalV3SupportedChain(chainId)) return undefined

  return {
    protocol,
    gqlChain,
    chainId,
    id: normalizedId as Address,
  }
}

function normalizeOptionalAddressList(raw: unknown): Address[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const addresses = normalizeAddressList(raw)
  return addresses.length > 0 ? addresses : undefined
}

function normalizeOptionalAddress(raw: unknown): Address | undefined {
  if (!isAddressLike(raw) || isSameAddress(raw, zeroAddress)) return undefined
  return raw.toLowerCase() as Address
}

export function parseCompactMigrationItem(
  entry: RawPoolMigrationEntry
): CompactMigrationPair | undefined {
  if (!entry || typeof entry !== 'object') return undefined
  if (typeof entry.old !== 'string' || typeof entry.new !== 'string') return undefined

  const oldRef = parseCompactPoolRef(entry.old)
  const newRef = parseCompactPoolRef(entry.new)

  if (!oldRef || !newRef) return undefined
  if (newRef.protocol !== 3) return undefined
  if (oldRef.chainId !== newRef.chainId) return undefined

  if (oldRef.protocol === 3 && !isBalV3SupportedChain(oldRef.chainId)) return undefined
  if (oldRef.protocol === 2 && !isBalV2SupportedChain(oldRef.chainId)) return undefined

  const gauges = normalizeOptionalAddressList((entry as CompactPoolMigration).gauges)
  const aaveStakeToken = normalizeOptionalAddress((entry as CompactPoolMigration).aaveStakeToken)

  return {
    old: oldRef,
    new: newRef,
    ...(gauges ? { gauges } : {}),
    ...(aaveStakeToken ? { aaveStakeToken } : {}),
  }
}

export function shouldUnwrapSourceToken(
  sourceToken: HydratedSourceToken,
  targetTokens: HydratedTargetToken[]
): boolean {
  if (!sourceToken.isErc4626 || !sourceToken.underlyingToken?.address) {
    return false
  }

  const hasDirectWrapperMatch = targetTokens.some(targetToken =>
    isSameAddress(targetToken.address, sourceToken.address)
  )

  if (hasDirectWrapperMatch) return false

  const underlyingAddress = sourceToken.underlyingToken.address

  return targetTokens.some(targetToken => {
    if (isSameAddress(targetToken.address, underlyingAddress)) return true

    return (
      Boolean(targetToken.underlyingToken?.address) &&
      targetToken.useUnderlyingForAddRemove !== false &&
      targetToken.useUnderlyingForAddRemove !== null &&
      isSameAddress(targetToken.underlyingToken!.address, underlyingAddress)
    )
  })
}

export function hasCompatibleMigrationTokenOverlap(
  sourceTokens: HydratedSourceToken[],
  targetTokens: HydratedTargetToken[],
  isRecoveryOnly = false
): boolean {
  if (sourceTokens.length === 0 || targetTokens.length === 0) {
    return false
  }

  const matchedTargetIndices = new Set<number>()

  for (const sourceToken of sourceTokens) {
    const shouldUnwrap = !isRecoveryOnly && shouldUnwrapSourceToken(sourceToken, targetTokens)

    const exitAddress =
      shouldUnwrap && sourceToken.underlyingToken?.address
        ? sourceToken.underlyingToken.address
        : sourceToken.address

    const matchedIndex = targetTokens.findIndex((targetToken, index) => {
      if (matchedTargetIndices.has(index)) return false

      if (isSameAddress(exitAddress, targetToken.address)) return true

      return (
        Boolean(targetToken.underlyingToken?.address) &&
        targetToken.useUnderlyingForAddRemove !== false &&
        targetToken.useUnderlyingForAddRemove !== null &&
        isSameAddress(exitAddress, targetToken.underlyingToken!.address)
      )
    })

    if (matchedIndex >= 0) {
      matchedTargetIndices.add(matchedIndex)
    }
  }

  return (
    matchedTargetIndices.size === targetTokens.length &&
    matchedTargetIndices.size * 2 >= sourceTokens.length
  )
}

function getPoolLookupKey(chain: AppChain, id: string): string {
  return `${chain}:${id.toLowerCase()}`
}

function getSourceLookupKey(protocol: 2 | 3, chain: AppChain, id: string): string {
  return `${protocol}:${chain}:${id.toLowerCase()}`
}

async function fetchSingleTargetHydrationPool(
  apiUrl: string,
  ref: ParsedPoolRef,
  parentSignal?: AbortSignal
): Promise<{ pool?: HydratedTargetPool; hadError: boolean }> {
  if (parentSignal?.aborted) return { hadError: true }
  const { signal, cleanup } = createScopedFetchSignal(FETCH_TIMEOUT_MS, parentSignal)

  try {
    const response = await fetch(apiUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        query: HYDRATE_TARGET_POOL_SINGLE_QUERY,
        variables: {
          id: ref.id.toLowerCase(),
          chain: ref.gqlChain,
        },
      }),
      signal,
      next: { revalidate: mins(5).toSecs() },
    })

    if (!response.ok) return { hadError: true }

    const json = (await response.json()) as {
      data?: { poolGetPool?: HydratedTargetPool | null } | null
    }

    const pool = json.data?.poolGetPool

    if (!pool) return { hadError: false }
    if (pool.protocolVersion != null && pool.protocolVersion !== 3) return { hadError: false }

    return { pool, hadError: false }
  } catch {
    return { hadError: true }
  } finally {
    cleanup()
  }
}

async function fetchTargetHydrationPools(
  apiUrl: string,
  refs: ParsedPoolRef[],
  parentSignal?: AbortSignal
): Promise<{ pools: HydratedTargetPool[]; hadError: boolean }> {
  if (refs.length === 0) return { pools: [], hadError: false }
  if (parentSignal?.aborted) return { pools: [], hadError: true }

  const byKey = new Map<string, HydratedTargetPool>()
  const { signal, cleanup } = createScopedFetchSignal(FETCH_TIMEOUT_MS, parentSignal)
  let hadError = false

  try {
    const idIn = Array.from(new Set(refs.map(ref => ref.id.toLowerCase())))
    const chainIn = Array.from(new Set(refs.map(ref => ref.gqlChain)))

    const response = await fetch(apiUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        query: HYDRATE_TARGET_POOLS_QUERY,
        variables: { idIn, chainIn },
      }),
      signal,
      next: { revalidate: mins(5).toSecs() },
    })

    if (response.ok) {
      const json = (await response.json()) as {
        data?: { poolGetPools?: HydratedTargetPool[] }
      }

      for (const pool of json.data?.poolGetPools ?? []) {
        byKey.set(getPoolLookupKey(pool.chain, pool.id), pool)
      }
    }
  } catch {
    // Fall back to individual poolGetPool queries below when the batch call fails.
  } finally {
    cleanup()
  }

  if (parentSignal?.aborted) {
    return { pools: Array.from(byKey.values()), hadError: true }
  }

  const missingByKey = new Map<string, ParsedPoolRef>()

  for (const ref of refs) {
    const key = getPoolLookupKey(ref.gqlChain, ref.id)

    if (!byKey.has(key) && !missingByKey.has(key)) {
      missingByKey.set(key, ref)
    }
  }

  if (missingByKey.size > 0) {
    const fallbackResults = await Promise.all(
      Array.from(missingByKey.values()).map(ref =>
        fetchSingleTargetHydrationPool(apiUrl, ref, parentSignal)
      )
    )

    for (const outcome of fallbackResults) {
      if (outcome.hadError) hadError = true

      if (outcome.pool) {
        byKey.set(getPoolLookupKey(outcome.pool.chain, outcome.pool.id), outcome.pool)
      }
    }
  }

  return { pools: Array.from(byKey.values()), hadError }
}

function readSuccessString(
  item: { status: string; result?: unknown } | undefined
): string | undefined {
  return item?.status === 'success' && typeof item.result === 'string' && item.result.trim()
    ? item.result.trim()
    : undefined
}

function readSuccessBoolean(
  item: { status: string; result?: unknown } | undefined,
  fallbackValue = false
): boolean {
  return item?.status === 'success' && typeof item.result === 'boolean'
    ? item.result
    : fallbackValue
}

function readSuccessDecimals(
  item: { status: string; result?: unknown } | undefined
): number | undefined {
  if (item?.status !== 'success') return undefined
  const raw = typeof item.result === 'bigint' ? Number(item.result) : Number(item.result)
  return Number.isInteger(raw) && raw >= 0 && raw <= 255 ? raw : undefined
}

function readSuccessAddress(
  item: { status: string; result?: unknown } | undefined
): Address | undefined {
  if (item?.status !== 'success' || !isAddressLike(item.result)) return undefined
  if (isSameAddress(item.result, zeroAddress)) return undefined
  return item.result.toLowerCase() as Address
}

function readSuccessBytes32(
  item: { status: string; result?: unknown } | undefined
): Hex | undefined {
  if (item?.status !== 'success' || typeof item.result !== 'string') return undefined
  return /^0x[a-fA-F0-9]{64}$/.test(item.result) ? (item.result.toLowerCase() as Hex) : undefined
}

function logMulticallAllFailed(
  chainId: number,
  stage: string,
  results: ReadonlyArray<{ status: string; error?: unknown }>
): boolean {
  if (results.length === 0 || !results.every(entry => entry.status === 'failure')) {
    return false
  }

  const firstError = results[0]?.error
  const rawMessage = firstError instanceof Error ? firstError.message : String(firstError ?? '')

  logServerEvent({
    level: 'error',
    source: 'nextjs-server',
    category: 'rpc',
    flow: 'migrations-hydration',
    chain: String(chainId),
    errorName: firstError instanceof Error ? firstError.name : undefined,
    message: stripServerSecrets(
      `All ${results.length} calls failed in ${stage} multicall on chain ${chainId}${rawMessage ? `: ${rawMessage}` : ''}`
    ),
  })

  return true
}

async function hydrateOnChainSourcePoolsForChain(
  chainId: number,
  pairs: CompactMigrationPair[],
  client: OnChainMulticallClient,
  signal?: AbortSignal
): Promise<{ pools: HydratedOnChainSourcePool[]; hasIncompletePools: boolean }> {
  if (signal?.aborted) return { pools: [], hasIncompletePools: true }
  const uniqueSources = new Map<string, { ref: ParsedPoolRef; explicitGauges?: Address[] }>()

  for (const pair of pairs) {
    const key = getSourceLookupKey(pair.old.protocol, pair.old.gqlChain, pair.old.id)
    const existing = uniqueSources.get(key)

    if (!existing) {
      uniqueSources.set(key, {
        ref: pair.old,
        explicitGauges: pair.gauges ? [...pair.gauges] : undefined,
      })
    } else if (pair.gauges && pair.gauges.length > 0) {
      existing.explicitGauges = normalizeAddressList([
        ...(existing.explicitGauges ?? []),
        ...pair.gauges,
      ])
    }
  }

  const v3Items = Array.from(uniqueSources.values()).filter(item => item.ref.protocol === 3)
  const v2Items = Array.from(uniqueSources.values()).filter(item => item.ref.protocol === 2)

  const vaultV3 = isBalV3SupportedChain(chainId) ? BALANCER_V3_CONTRACTS[chainId].vault : undefined
  const vaultV2 = isBalV2SupportedChain(chainId) ? BALANCER_V2_CONTRACTS[chainId].vault : undefined
  // Mainnet LiquidityGaugeFactory exposes getPoolGauge(pool); L2 ChildChainGaugeFactory does not,
  // so non-Mainnet pools with gauges must declare them via `gauges` in migration.json.
  const canQueryMainnetGaugeFactory = chainId === ChainId.MAINNET

  // Multicall 1: pool-level metadata across V3 and V2 on this chain
  const poolContracts: any[] = []

  const v3IndexMap: Array<{
    item: { ref: ParsedPoolRef; explicitGauges?: Address[] }
    nameIdx: number
    symbolIdx: number
    tokenInfoIdx: number
    pausedIdx: number
    recoveryIdx: number
    factoryGaugeIdx?: number
  }> = []

  let vaultV3PausedIdx: number | undefined

  if (vaultV3 && v3Items.length > 0) {
    vaultV3PausedIdx = poolContracts.length

    poolContracts.push({
      address: vaultV3,
      abi: vaultAdminAbi_V3,
      functionName: 'isVaultPaused',
    })

    for (const item of v3Items) {
      const nameIdx = poolContracts.length
      poolContracts.push({ address: item.ref.id, abi: erc20Abi, functionName: 'name' })

      const symbolIdx = poolContracts.length
      poolContracts.push({ address: item.ref.id, abi: erc20Abi, functionName: 'symbol' })

      const tokenInfoIdx = poolContracts.length

      poolContracts.push({
        address: vaultV3,
        abi: vaultExtensionAbi_V3,
        functionName: 'getPoolTokenInfo',
        args: [item.ref.id],
      })

      const pausedIdx = poolContracts.length

      poolContracts.push({
        address: vaultV3,
        abi: vaultExtensionAbi_V3,
        functionName: 'isPoolPaused',
        args: [item.ref.id],
      })

      const recoveryIdx = poolContracts.length

      poolContracts.push({
        address: vaultV3,
        abi: vaultExtensionAbi_V3,
        functionName: 'isPoolInRecoveryMode',
        args: [item.ref.id],
      })

      let factoryGaugeIdx: number | undefined

      if (
        canQueryMainnetGaugeFactory &&
        (!item.explicitGauges || item.explicitGauges.length === 0)
      ) {
        factoryGaugeIdx = poolContracts.length

        poolContracts.push({
          address: BALANCER_MAINNET_GAUGE_FACTORY_V2,
          abi: balancerV2GaugeFactoryAbi,
          functionName: 'getPoolGauge',
          args: [item.ref.id],
        })
      }

      v3IndexMap.push({
        item,
        nameIdx,
        symbolIdx,
        tokenInfoIdx,
        pausedIdx,
        recoveryIdx,
        factoryGaugeIdx,
      })
    }
  }

  const v2IndexMap: Array<{
    item: { ref: ParsedPoolRef; explicitGauges?: Address[] }
    nameIdx: number
    symbolIdx: number
    poolIdIdx: number
    pausedStateIdx: number
    recoveryIdx: number
    actualSupplyIdx: number
    factoryGaugeIdx?: number
  }> = []

  if (vaultV2) {
    for (const item of v2Items) {
      const nameIdx = poolContracts.length
      poolContracts.push({ address: item.ref.id, abi: balancerV2PoolReadAbi, functionName: 'name' })

      const symbolIdx = poolContracts.length

      poolContracts.push({
        address: item.ref.id,
        abi: balancerV2PoolReadAbi,
        functionName: 'symbol',
      })

      const poolIdIdx = poolContracts.length

      poolContracts.push({
        address: item.ref.id,
        abi: balancerV2PoolReadAbi,
        functionName: 'getPoolId',
      })

      const pausedStateIdx = poolContracts.length

      poolContracts.push({
        address: item.ref.id,
        abi: balancerV2PoolReadAbi,
        functionName: 'getPausedState',
      })

      const recoveryIdx = poolContracts.length

      poolContracts.push({
        address: item.ref.id,
        abi: balancerV2PoolReadAbi,
        functionName: 'inRecoveryMode',
      })

      const actualSupplyIdx = poolContracts.length

      poolContracts.push({
        address: item.ref.id,
        abi: balancerV2PoolReadAbi,
        functionName: 'getActualSupply',
      })

      let factoryGaugeIdx: number | undefined

      if (
        canQueryMainnetGaugeFactory &&
        (!item.explicitGauges || item.explicitGauges.length === 0)
      ) {
        factoryGaugeIdx = poolContracts.length

        poolContracts.push({
          address: BALANCER_MAINNET_GAUGE_FACTORY_V2,
          abi: balancerV2GaugeFactoryAbi,
          functionName: 'getPoolGauge',
          args: [item.ref.id],
        })
      }

      v2IndexMap.push({
        item,
        nameIdx,
        symbolIdx,
        poolIdIdx,
        pausedStateIdx,
        recoveryIdx,
        actualSupplyIdx,
        factoryGaugeIdx,
      })
    }
  }

  if (poolContracts.length === 0) return { pools: [], hasIncompletePools: false }

  const poolResults = await client.multicall({
    allowFailure: true,
    contracts: poolContracts,
  })

  if (signal?.aborted) return { pools: [], hasIncompletePools: true }

  // viem's multicall({ allowFailure: true }) resolves rejected RPC batches as per-call `failure`
  // entries instead of throwing. Flag the chain incomplete so callers do not cache an outage for 5m.
  if (logMulticallAllFailed(chainId, 'pool-metadata', poolResults)) {
    return { pools: [], hasIncompletePools: true }
  }

  let hasIncompletePools = false

  // Multicall 1b: V2 Vault.getPoolTokens(poolId) for resolved V2 poolIds
  const v2ResolvedMeta: Array<{
    entry: (typeof v2IndexMap)[number]
    poolId: Hex
    name: string
    symbol: string
    isPaused: boolean
    isInRecoveryMode: boolean
    supportsActualSupply: boolean
    gaugeAddresses: Address[]
  }> = []

  for (const entry of v2IndexMap) {
    const poolId = readSuccessBytes32(poolResults[entry.poolIdIdx])

    if (!poolId) {
      hasIncompletePools = true
      continue
    }

    const symbol =
      readSuccessString(poolResults[entry.symbolIdx]) ?? abbreviateAddress(entry.item.ref.id)

    const name = readSuccessString(poolResults[entry.nameIdx]) ?? symbol
    const pausedTuple = poolResults[entry.pausedStateIdx]

    const isPaused =
      pausedTuple?.status === 'success' && Array.isArray(pausedTuple.result)
        ? Boolean(pausedTuple.result[0])
        : false

    const isInRecoveryMode = readSuccessBoolean(poolResults[entry.recoveryIdx], false)
    const actualSupplyRes = poolResults[entry.actualSupplyIdx]

    const supportsActualSupply =
      actualSupplyRes?.status === 'success' && typeof actualSupplyRes.result === 'bigint'

    const factoryGauge =
      entry.factoryGaugeIdx !== undefined
        ? readSuccessAddress(poolResults[entry.factoryGaugeIdx])
        : undefined

    v2ResolvedMeta.push({
      entry,
      poolId,
      name,
      symbol,
      isPaused,
      isInRecoveryMode,
      supportsActualSupply,
      gaugeAddresses: normalizeAddressList([...(entry.item.explicitGauges ?? []), factoryGauge]),
    })
  }

  const v2TokenListResults =
    vaultV2 && v2ResolvedMeta.length > 0
      ? await client.multicall({
          allowFailure: true,
          contracts: v2ResolvedMeta.map(meta => ({
            address: vaultV2,
            abi: balancerV2VaultAbi,
            functionName: 'getPoolTokens',
            args: [meta.poolId],
          })),
        })
      : []

  if (signal?.aborted) return { pools: [], hasIncompletePools: true }

  if (logMulticallAllFailed(chainId, 'v2-pool-tokens', v2TokenListResults)) {
    hasIncompletePools = true
  }

  // Collect all unique token addresses across V3 and V2 pools
  const v3RawTokensByPool = new Map<string, Address[]>()
  const v3TokensNeedingBufferCheck = new Set<Address>()
  const allTokenAddresses = new Set<Address>()

  for (const entry of v3IndexMap) {
    const tokenInfoRes = poolResults[entry.tokenInfoIdx]

    if (
      tokenInfoRes?.status !== 'success' ||
      !Array.isArray(tokenInfoRes.result) ||
      !Array.isArray(tokenInfoRes.result[0])
    ) {
      hasIncompletePools = true
      continue
    }

    const rawTokens = (tokenInfoRes.result[0] as unknown[])
      .filter(isAddressLike)
      .map(addr => addr.toLowerCase() as Address)

    if (rawTokens.length === 0) continue

    v3RawTokensByPool.set(entry.item.ref.id, rawTokens)

    for (const tokenAddr of rawTokens) {
      if (isSameAddress(tokenAddr, entry.item.ref.id)) continue
      allTokenAddresses.add(tokenAddr)
      v3TokensNeedingBufferCheck.add(tokenAddr)
    }
  }

  const v2VaultAssetsByPool = new Map<string, Address[]>()

  v2ResolvedMeta.forEach((meta, idx) => {
    const res = v2TokenListResults[idx]

    if (res?.status !== 'success' || !Array.isArray(res.result) || !Array.isArray(res.result[0])) {
      hasIncompletePools = true
      return
    }

    const vaultAssets = (res.result[0] as unknown[])
      .filter(isAddressLike)
      .map(addr => addr.toLowerCase() as Address)

    if (vaultAssets.length === 0) return

    v2VaultAssetsByPool.set(meta.entry.item.ref.id, vaultAssets)

    for (const tokenAddr of vaultAssets) {
      if (isSameAddress(tokenAddr, meta.entry.item.ref.id)) continue
      allTokenAddresses.add(tokenAddr)
    }
  })

  // Multicall 2: symbol + decimals for all tokens, plus VaultV3.getBufferAsset for V3 pool tokens
  const uniqueTokens = Array.from(allTokenAddresses)
  const tokenMetaContracts: any[] = []

  const tokenMetaIdx = new Map<
    Address,
    { symbolIdx: number; decimalsIdx: number; bufferAssetIdx?: number }
  >()

  for (const tokenAddr of uniqueTokens) {
    const symbolIdx = tokenMetaContracts.length
    tokenMetaContracts.push({ address: tokenAddr, abi: erc20Abi, functionName: 'symbol' })

    const decimalsIdx = tokenMetaContracts.length
    tokenMetaContracts.push({ address: tokenAddr, abi: erc20Abi, functionName: 'decimals' })

    let bufferAssetIdx: number | undefined

    if (vaultV3 && v3TokensNeedingBufferCheck.has(tokenAddr)) {
      bufferAssetIdx = tokenMetaContracts.length

      tokenMetaContracts.push({
        address: vaultV3,
        abi: vaultAdminAbi_V3,
        functionName: 'getBufferAsset',
        args: [tokenAddr],
      })
    }

    tokenMetaIdx.set(tokenAddr, { symbolIdx, decimalsIdx, bufferAssetIdx })
  }

  const tokenMetaResults =
    tokenMetaContracts.length > 0
      ? await client.multicall({
          allowFailure: true,
          contracts: tokenMetaContracts,
        })
      : []

  if (signal?.aborted) return { pools: [], hasIncompletePools: true }

  if (logMulticallAllFailed(chainId, 'token-metadata', tokenMetaResults)) {
    hasIncompletePools = true
  }

  // Collect non-zero V3 buffer underlying assets to fetch their symbol + decimals
  const bufferAssetByWrapped = new Map<Address, Address>()
  const underlyingAddresses = new Set<Address>()

  for (const tokenAddr of uniqueTokens) {
    const indices = tokenMetaIdx.get(tokenAddr)
    if (!indices || indices.bufferAssetIdx === undefined) continue

    const bufferResult = tokenMetaResults[indices.bufferAssetIdx]

    if (bufferResult?.status === 'failure') {
      hasIncompletePools = true
    }

    const underlying = readSuccessAddress(bufferResult)

    if (underlying && !isSameAddress(underlying, tokenAddr)) {
      bufferAssetByWrapped.set(tokenAddr, underlying)

      if (!tokenMetaIdx.has(underlying)) {
        underlyingAddresses.add(underlying)
      }
    }
  }

  // Multicall 3: symbol + decimals for newly discovered V3 underlying assets
  const underlyingList = Array.from(underlyingAddresses)
  const underlyingContracts: any[] = []
  const underlyingIdx = new Map<Address, { symbolIdx: number; decimalsIdx: number }>()

  for (const addr of underlyingList) {
    const symbolIdx = underlyingContracts.length
    underlyingContracts.push({ address: addr, abi: erc20Abi, functionName: 'symbol' })

    const decimalsIdx = underlyingContracts.length
    underlyingContracts.push({ address: addr, abi: erc20Abi, functionName: 'decimals' })

    underlyingIdx.set(addr, { symbolIdx, decimalsIdx })
  }

  const underlyingResults =
    underlyingContracts.length > 0
      ? await client.multicall({
          allowFailure: true,
          contracts: underlyingContracts,
        })
      : []

  if (logMulticallAllFailed(chainId, 'underlying-token-metadata', underlyingResults)) {
    hasIncompletePools = true
  }

  const getTokenDisplayMeta = (addr: Address): { symbol: string; decimals: number | undefined } => {
    const direct = tokenMetaIdx.get(addr)

    if (direct) {
      return {
        symbol: readSuccessString(tokenMetaResults[direct.symbolIdx]) ?? abbreviateAddress(addr),
        decimals: readSuccessDecimals(tokenMetaResults[direct.decimalsIdx]),
      }
    }

    const underlying = underlyingIdx.get(addr)

    if (underlying) {
      return {
        symbol:
          readSuccessString(underlyingResults[underlying.symbolIdx]) ?? abbreviateAddress(addr),
        decimals: readSuccessDecimals(underlyingResults[underlying.decimalsIdx]),
      }
    }

    return { symbol: abbreviateAddress(addr), decimals: undefined }
  }

  const hydrated: HydratedOnChainSourcePool[] = []

  const vaultV3PausedResult =
    vaultV3PausedIdx !== undefined ? poolResults[vaultV3PausedIdx] : undefined

  if (vaultV3PausedResult?.status === 'failure') {
    hasIncompletePools = true
  }

  const isVaultPaused = readSuccessBoolean(vaultV3PausedResult, false)

  for (const entry of v3IndexMap) {
    const rawTokens = v3RawTokensByPool.get(entry.item.ref.id)
    if (!rawTokens || rawTokens.length === 0) continue

    const symbol =
      readSuccessString(poolResults[entry.symbolIdx]) ?? abbreviateAddress(entry.item.ref.id)

    const name = readSuccessString(poolResults[entry.nameIdx]) ?? symbol

    if (
      poolResults[entry.pausedIdx]?.status === 'failure' ||
      poolResults[entry.recoveryIdx]?.status === 'failure'
    ) {
      hasIncompletePools = true
    }

    const isPaused = readSuccessBoolean(poolResults[entry.pausedIdx], false)
    const isInRecoveryMode = readSuccessBoolean(poolResults[entry.recoveryIdx], false)

    const factoryGauge =
      entry.factoryGaugeIdx !== undefined
        ? readSuccessAddress(poolResults[entry.factoryGaugeIdx])
        : undefined

    const gaugeAddresses = normalizeAddressList([
      ...(entry.item.explicitGauges ?? []),
      factoryGauge,
    ])

    const poolTokens: HydratedSourceToken[] = []
    let missingDecimals = false

    for (let index = 0; index < rawTokens.length; index++) {
      const tokenAddr = rawTokens[index]!
      if (isSameAddress(tokenAddr, entry.item.ref.id)) continue

      const { symbol: tokenSymbol, decimals } = getTokenDisplayMeta(tokenAddr)
      const underlyingAddr = bufferAssetByWrapped.get(tokenAddr)
      const underlyingMeta = underlyingAddr ? getTokenDisplayMeta(underlyingAddr) : undefined

      if (decimals === undefined || (underlyingAddr && underlyingMeta?.decimals === undefined)) {
        missingDecimals = true
        break
      }

      poolTokens.push({
        index,
        address: tokenAddr,
        symbol: tokenSymbol,
        decimals,
        isErc4626: Boolean(underlyingAddr),
        ...(underlyingAddr && underlyingMeta && underlyingMeta.decimals !== undefined
          ? {
              underlyingToken: {
                address: underlyingAddr,
                symbol: underlyingMeta.symbol,
                decimals: underlyingMeta.decimals,
              },
            }
          : {}),
      })
    }

    if (missingDecimals) {
      hasIncompletePools = true

      logServerEvent({
        level: 'warn',
        source: 'nextjs-server',
        category: 'rpc',
        flow: 'migrations-hydration',
        chain: String(chainId),
        message: `Skipping V3 source pool ${entry.item.ref.id} because token decimals could not be resolved`,
      })

      continue
    }

    if (poolTokens.length === 0) continue

    hydrated.push({
      protocol: 3,
      id: entry.item.ref.id,
      chain: entry.item.ref.gqlChain,
      chainId,
      name,
      symbol,
      type: 'V3',
      isPaused,
      isInRecoveryMode,
      isVaultPaused,
      gaugeAddresses,
      poolTokens,
    })
  }

  for (const meta of v2ResolvedMeta) {
    const vaultAssets = v2VaultAssetsByPool.get(meta.entry.item.ref.id)
    if (!vaultAssets || vaultAssets.length === 0) continue

    const bptIndexRaw = vaultAssets.findIndex(tokenAddr =>
      isSameAddress(tokenAddr, meta.entry.item.ref.id)
    )

    const v2PoolKind: BalV2PoolKind = bptIndexRaw >= 0 ? 'composableStable' : 'standard'

    // ComposableStable V1 pools lack getActualSupply() and do not support proportional exitKind = 2.
    // Only allow them when in recovery mode (exitKind = 255).
    if (v2PoolKind === 'composableStable' && !meta.supportsActualSupply && !meta.isInRecoveryMode) {
      logServerEvent({
        level: 'warn',
        source: 'nextjs-server',
        category: 'rpc',
        flow: 'migrations-hydration',
        chain: String(chainId),
        message: `Skipping non-recovery V2 ComposableStable V1 pool ${meta.entry.item.ref.id} (missing getActualSupply / exitKind=2 support)`,
      })

      continue
    }

    const poolTokens: HydratedSourceToken[] = []
    let missingDecimals = false

    for (let index = 0; index < vaultAssets.length; index++) {
      const tokenAddr = vaultAssets[index]!
      if (isSameAddress(tokenAddr, meta.entry.item.ref.id)) continue

      const { symbol: tokenSymbol, decimals } = getTokenDisplayMeta(tokenAddr)

      if (decimals === undefined) {
        missingDecimals = true
        break
      }

      poolTokens.push({
        index,
        address: tokenAddr,
        symbol: tokenSymbol,
        decimals,
        isErc4626: false,
      })
    }

    if (missingDecimals) {
      hasIncompletePools = true

      logServerEvent({
        level: 'warn',
        source: 'nextjs-server',
        category: 'rpc',
        flow: 'migrations-hydration',
        chain: String(chainId),
        message: `Skipping V2 source pool ${meta.entry.item.ref.id} because token decimals could not be resolved`,
      })

      continue
    }

    if (poolTokens.length === 0) continue

    hydrated.push({
      protocol: 2,
      id: meta.entry.item.ref.id,
      poolId: meta.poolId,
      chain: meta.entry.item.ref.gqlChain,
      chainId,
      name: meta.name,
      symbol: meta.symbol,
      type: v2PoolKind === 'composableStable' ? 'COMPOSABLE_STABLE' : 'WEIGHTED',
      v2PoolKind,
      ...(bptIndexRaw >= 0 ? { bptIndex: bptIndexRaw } : {}),
      vaultAssets,
      isPaused: meta.isPaused,
      isInRecoveryMode: meta.isInRecoveryMode,
      gaugeAddresses: meta.gaugeAddresses,
      poolTokens,
    })
  }

  return { pools: hydrated, hasIncompletePools }
}

async function hydrateOnChainSourcePools(
  compactPairs: CompactMigrationPair[],
  options?: HydrateCompactMigrationsOptions,
  deadlineSignal?: AbortSignal
): Promise<{ sourcePools: HydratedOnChainSourcePool[]; hadTimeout: boolean }> {
  const pairsByChain = new Map<number, CompactMigrationPair[]>()

  for (const pair of compactPairs) {
    const list = pairsByChain.get(pair.old.chainId) ?? []
    list.push(pair)
    pairsByChain.set(pair.old.chainId, list)
  }

  const getClient = options?.getClient ?? createServerPublicClient
  let hadPartialFailure = false

  const results = await Promise.all(
    Array.from(pairsByChain.entries()).map(async ([chainId, chainPairs]) => {
      const client = getClient(chainId, deadlineSignal)
      if (!client) return []

      try {
        const outcome = await raceWithAbortSignal(
          hydrateOnChainSourcePoolsForChain(chainId, chainPairs, client, deadlineSignal),
          deadlineSignal
        )

        if (outcome.timedOut) {
          hadPartialFailure = true

          logServerEvent({
            level: 'warn',
            source: 'nextjs-server',
            category: 'rpc',
            flow: 'migrations-hydration',
            chain: String(chainId),
            message: `Migration source pool hydration timed out on chain ${chainId}; continuing with partial results`,
          })

          return []
        }

        if (outcome.value.hasIncompletePools) {
          hadPartialFailure = true
        }

        return outcome.value.pools
      } catch (error) {
        hadPartialFailure = true

        if (deadlineSignal?.aborted) {
          return []
        }

        const rawMessage = error instanceof Error ? error.message : String(error)

        logServerEvent({
          level: 'error',
          source: 'nextjs-server',
          category: 'rpc',
          flow: 'migrations-hydration',
          chain: String(chainId),
          errorName: error instanceof Error ? error.name : undefined,
          message: stripServerSecrets(
            `Unable to hydrate migration source pools on chain ${chainId}: ${rawMessage}`
          ),
        })

        return []
      }
    })
  )

  return {
    sourcePools: results.flat(),
    hadTimeout: hadPartialFailure,
  }
}

async function hydrateCompactMigrationsWithStatus(
  compactPairs: CompactMigrationPair[],
  options?: HydrateCompactMigrationsOptions,
  externalSignal?: AbortSignal
): Promise<{ migrations: Array<PoolMigration | undefined>; isPartial: boolean }> {
  if (compactPairs.length === 0) return { migrations: [], isPartial: false }

  const deadlineMs = options?.hydrationDeadlineMs ?? HYDRATION_DEADLINE_MS

  const { signal: deadlineSignal, cleanup } = createScopedFetchSignal(deadlineMs, externalSignal)

  try {
    const targetRefs = compactPairs.map(pair => pair.new)

    const [{ sourcePools, hadTimeout }, targetOutcome] = await Promise.all([
      hydrateOnChainSourcePools(compactPairs, options, deadlineSignal),
      raceWithAbortSignal(
        fetchTargetHydrationPools(getFrontierApiUrl(), targetRefs, deadlineSignal),
        deadlineSignal
      ),
    ])

    const targetPools = targetOutcome.timedOut ? [] : targetOutcome.value.pools

    const isPartial =
      hadTimeout ||
      targetOutcome.timedOut ||
      (!targetOutcome.timedOut && targetOutcome.value.hadError)

    const sourceByKey = new Map<string, HydratedOnChainSourcePool>(
      sourcePools.map(pool => [getSourceLookupKey(pool.protocol, pool.chain, pool.id), pool])
    )

    const targetByKey = new Map<string, HydratedTargetPool>(
      targetPools.map(pool => [getPoolLookupKey(pool.chain, pool.id), pool])
    )

    const migrations = compactPairs.map<PoolMigration | undefined>(pair => {
      const sourcePool = sourceByKey.get(
        getSourceLookupKey(pair.old.protocol, pair.old.gqlChain, pair.old.id)
      )

      const targetPool = targetByKey.get(getPoolLookupKey(pair.new.gqlChain, pair.new.id))

      if (!sourcePool || !targetPool) return undefined

      const sortedSourceTokens = sourcePool.poolTokens
        .filter(token => !isSameAddress(token.address, sourcePool.id))
        .slice()
        .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))

      if (sortedSourceTokens.length === 0) return undefined

      const targetTokens = targetPool.poolTokens
        .filter(token => !isSameAddress(token.address, targetPool.id))
        .slice()
        .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))

      const isPaused = Boolean(sourcePool.isPaused)
      const isInRecoveryMode = Boolean(sourcePool.isInRecoveryMode)
      const isVaultPaused = sourcePool.protocol === 3 ? Boolean(sourcePool.isVaultPaused) : false

      const isV3RecoveryOnly =
        sourcePool.protocol === 3 &&
        isBalV3RecoveryOnly({ isPaused, isInRecoveryMode, isVaultPaused })

      if (
        targetTokens.length === 0 ||
        !hasCompatibleMigrationTokenOverlap(sortedSourceTokens, targetTokens, isV3RecoveryOnly)
      ) {
        return undefined
      }

      const allGauges = normalizeAddressList([...(pair.gauges ?? []), ...sourcePool.gaugeAddresses])
      const primaryGaugeAddress = allGauges[0]

      const tokens: BalV3MigrationToken[] = sortedSourceTokens.map((token, index) => {
        const isErc4626 = sourcePool.protocol === 3 && Boolean(token.isErc4626)

        return {
          index: token.index ?? index,
          address: token.address.toLowerCase() as Address,
          symbol: token.symbol,
          decimals: token.decimals,
          isErc4626,
          unwrapOnExit:
            sourcePool.protocol === 3 && !isV3RecoveryOnly
              ? shouldUnwrapSourceToken(token, targetTokens)
              : false,
          ...(token.underlyingToken
            ? {
                underlyingToken: {
                  address: token.underlyingToken.address.toLowerCase() as Address,
                  symbol: token.underlyingToken.symbol,
                  decimals: token.underlyingToken.decimals,
                },
              }
            : {}),
        }
      })

      const targetInfo: TargetFrontierPoolInfo = {
        protocol: 3,
        chainId: pair.new.chainId,
        id: pair.new.id,
        ...(targetPool.name ? { name: targetPool.name } : {}),
        ...(targetPool.symbol ? { symbol: targetPool.symbol } : {}),
      }

      if (sourcePool.protocol === 2) {
        return {
          old: {
            protocol: 2,
            chainId: pair.old.chainId,
            id: sourcePool.id,
            poolId: sourcePool.poolId,
            name: sourcePool.name,
            symbol: sourcePool.symbol,
            type: sourcePool.type,
            v2PoolKind: sourcePool.v2PoolKind,
            ...(sourcePool.bptIndex !== undefined ? { bptIndex: sourcePool.bptIndex } : {}),
            vaultAssets: sourcePool.vaultAssets,
            ...(primaryGaugeAddress ? { gaugeAddress: primaryGaugeAddress } : {}),
            ...(allGauges.length > 0 ? { gaugeAddresses: allGauges } : {}),
            ...(pair.aaveStakeToken ? { aaveStakeToken: pair.aaveStakeToken } : {}),
            isPaused,
            isInRecoveryMode,
            tokens,
          },
          new: targetInfo,
        }
      }

      return {
        old: {
          protocol: 3,
          chainId: pair.old.chainId,
          id: sourcePool.id,
          name: sourcePool.name,
          symbol: sourcePool.symbol,
          type: sourcePool.type,
          ...(primaryGaugeAddress ? { gaugeAddress: primaryGaugeAddress } : {}),
          ...(allGauges.length > 0 ? { gaugeAddresses: allGauges } : {}),
          isPaused,
          isInRecoveryMode,
          isVaultPaused,
          tokens,
        },
        new: targetInfo,
      }
    })

    return { migrations, isPartial }
  } finally {
    cleanup()
  }
}

export async function hydrateCompactMigrations(
  compactPairs: CompactMigrationPair[],
  options?: HydrateCompactMigrationsOptions
): Promise<Array<PoolMigration | undefined>> {
  const { migrations } = await hydrateCompactMigrationsWithStatus(compactPairs, options)
  return migrations
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isAddressLike(value: unknown): value is Address {
  return typeof value === 'string' && /^0x[a-fA-F0-9]{40}$/.test(value)
}

function isBytes32Like(value: unknown): value is Hex {
  return typeof value === 'string' && /^0x[a-fA-F0-9]{64}$/.test(value)
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function isTokenDecimals(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 255
}

function isOptionalBoolean(value: unknown): boolean {
  return value === undefined || typeof value === 'boolean'
}

function isOptionalString(value: unknown): boolean {
  return value === undefined || typeof value === 'string'
}

function isOptionalAddressArray(value: unknown): boolean {
  return value === undefined || (Array.isArray(value) && value.every(isAddressLike))
}

function isValidUnderlyingToken(value: unknown): boolean {
  return (
    isRecord(value) &&
    isAddressLike(value.address) &&
    isNonEmptyString(value.symbol) &&
    isTokenDecimals(value.decimals)
  )
}

function isValidMigrationToken(value: unknown): value is BalV3MigrationToken {
  if (!isRecord(value)) return false

  // An unwrapping exit pays out the underlying token, so its address and decimals must be known
  const describesUnwrappedToken =
    value.isErc4626 !== true || value.unwrapOnExit !== true || value.underlyingToken !== undefined

  return (
    typeof value.index === 'number' &&
    Number.isInteger(value.index) &&
    value.index >= 0 &&
    isAddressLike(value.address) &&
    isNonEmptyString(value.symbol) &&
    isTokenDecimals(value.decimals) &&
    isOptionalBoolean(value.isErc4626) &&
    isOptionalBoolean(value.unwrapOnExit) &&
    (value.underlyingToken === undefined || isValidUnderlyingToken(value.underlyingToken)) &&
    describesUnwrappedToken
  )
}

function isValidSourcePool(value: unknown): value is SourceMigrationPoolInfo {
  if (!isRecord(value) || !Array.isArray(value.tokens) || value.tokens.length === 0) return false
  if (!value.tokens.every(isValidMigrationToken)) return false

  const hasUniqueTokenIndexes =
    new Set(value.tokens.map(token => token.index)).size === value.tokens.length

  if (!hasUniqueTokenIndexes) return false

  const hasCommonFields =
    typeof value.chainId === 'number' &&
    isAddressLike(value.id) &&
    typeof value.name === 'string' &&
    isNonEmptyString(value.symbol) &&
    isNonEmptyString(value.type) &&
    (value.gaugeAddress === undefined || isAddressLike(value.gaugeAddress)) &&
    isOptionalAddressArray(value.gaugeAddresses) &&
    isOptionalBoolean(value.isPaused) &&
    isOptionalBoolean(value.isInRecoveryMode)

  if (!hasCommonFields) return false

  if (value.protocol === 3) {
    return isBalV3SupportedChain(value.chainId as number) && isOptionalBoolean(value.isVaultPaused)
  }

  if (value.protocol === 2) {
    if (!isBalV2SupportedChain(value.chainId as number)) return false
    if (!isBytes32Like(value.poolId)) return false
    if (value.v2PoolKind !== 'composableStable' && value.v2PoolKind !== 'standard') return false

    if (
      !Array.isArray(value.vaultAssets) ||
      value.vaultAssets.length === 0 ||
      !value.vaultAssets.every(isAddressLike)
    ) {
      return false
    }

    if (value.aaveStakeToken !== undefined && !isAddressLike(value.aaveStakeToken)) return false

    if (value.v2PoolKind === 'composableStable') {
      return (
        typeof value.bptIndex === 'number' &&
        Number.isInteger(value.bptIndex) &&
        value.bptIndex >= 0 &&
        value.bptIndex < value.vaultAssets.length
      )
    }

    return value.bptIndex === undefined
  }

  return false
}

function isValidTargetPool(value: unknown): value is TargetFrontierPoolInfo {
  return (
    isRecord(value) &&
    value.protocol === 3 &&
    typeof value.chainId === 'number' &&
    isAddressLike(value.id) &&
    isOptionalString(value.name) &&
    isOptionalString(value.symbol)
  )
}

/**
 * Entries written out in full skip the on-chain/API hydration that compact `<chain>/v[23]/<address>`
 * entries go through, so nothing else checks them before the migration flow reads their fields.
 */
export function isValidExpandedPoolMigration(entry: unknown): entry is PoolMigration {
  if (!isRecord(entry)) return false
  if (!isValidSourcePool(entry.old) || !isValidTargetPool(entry.new)) return false

  return entry.old.chainId === entry.new.chainId
}

function isExpandedEntry(entry: unknown): boolean {
  return isRecord(entry) && isRecord(entry.old) && isRecord(entry.new)
}

/**
 * Verified local fallback migrations used when `migration.json` is empty and
 * `NEXT_PUBLIC_MIGRATIONS_FALLBACK === 'true'` in dev/test environments.
 */
export const BALV3_MIGRATION_FALLBACKS: Array<{
  old: SourceBalV3PoolInfo
  new: TargetFrontierPoolInfo
}> = [
  {
    old: {
      protocol: 3,
      chainId: 1,
      id: '0x85b2b559bc2d21104c4defdd6efca8a20343361d',
      name: 'Balancer Aave GHO/USDT/USDC',
      symbol: 'Aave GHO/USDT/USDC',
      type: 'STABLE',
      gaugeAddress: '0x9fdd52efeb601e4bc78b89c6490505b8ac637e9f',
      isPaused: true,
      isInRecoveryMode: true,
      tokens: [
        {
          index: 0,
          address: '0x7bc3485026ac48b6cf9baf0a377477fff5703af8',
          symbol: 'waEthUSDT',
          decimals: 6,
          isErc4626: true,
          unwrapOnExit: false,
          underlyingToken: {
            address: '0xdac17f958d2ee523a2206206994597c13d831ec7',
            symbol: 'USDT',
            decimals: 6,
          },
        },
        {
          index: 1,
          address: '0xc71ea051a5f82c67adcf634c36ffe6334793d24c',
          symbol: 'Aave Prime GHO',
          decimals: 18,
          isErc4626: true,
          unwrapOnExit: false,
          underlyingToken: {
            address: '0x40d16fc0246ad3160ccc09b8d0d3a2cd28ae6c2f',
            symbol: 'GHO',
            decimals: 18,
          },
        },
        {
          index: 2,
          address: '0xd4fa2d31b7968e448877f69a96de69f5de8cd23e',
          symbol: 'waEthUSDC',
          decimals: 6,
          isErc4626: true,
          unwrapOnExit: false,
          underlyingToken: {
            address: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
            symbol: 'USDC',
            decimals: 6,
          },
        },
      ],
    },
    new: {
      protocol: 3,
      chainId: 1,
      id: '0x0a22eae1008c218d22c27a00b6f712483e32229a',
    },
  },
  {
    old: {
      protocol: 3,
      chainId: 143,
      id: '0x2daa146dfb7eaef0038f9f15b2ec1e4de003f72b',
      name: 'wnAUSD / wnUSDC / wnUSDT0',
      symbol: 'wnAUSD-wnUSDC-wnUSDT0',
      type: 'STABLE',
      isPaused: false,
      isInRecoveryMode: false,
      tokens: [
        {
          index: 0,
          address: '0x4e8aaecce10ad9394e96fe5f2bd4e587a7b04298',
          symbol: 'wnUSDT0',
          decimals: 6,
          isErc4626: true,
          unwrapOnExit: false,
          underlyingToken: {
            address: '0xe7cd86e13ac4309349f30b3435a9d337750fc82d',
            symbol: 'USDT0',
            decimals: 6,
          },
        },
        {
          index: 1,
          address: '0x82c370ba90e38ef6acd8b1b078d34fd86fc6bac9',
          symbol: 'wnAUSD',
          decimals: 6,
          isErc4626: true,
          unwrapOnExit: true,
          underlyingToken: {
            address: '0x00000000efe302beaa2b3e6e1b18d08d69a9012a',
            symbol: 'AUSD',
            decimals: 6,
          },
        },
        {
          index: 2,
          address: '0x8d5c2df3eef09088fcccf3376d8ecd0dd505f642',
          symbol: 'wnUSDC',
          decimals: 6,
          isErc4626: true,
          unwrapOnExit: true,
          underlyingToken: {
            address: '0x754704bc059f8c67012fed69bc8a327a5aafb603',
            symbol: 'USDC',
            decimals: 6,
          },
        },
      ],
    },
    new: {
      protocol: 3,
      chainId: 143,
      id: '0xdcf3c45696cc9e81ecc48330f7f0e764dae27c44',
    },
  },
  {
    old: {
      protocol: 3,
      chainId: 8453,
      id: '0x2be9d6899432e988a8b71eb80ee29a49521e2cba',
      name: 'tETH waBaswstETH',
      symbol: 'tETH-waBaswstETH',
      type: 'STABLE',
      gaugeAddress: '0x5b0ceddf480846b123a61732297aaa2e4388e93e',
      isPaused: false,
      isInRecoveryMode: false,
      tokens: [
        {
          index: 0,
          address: '0x0830820d1a9aa1554364752d6d8f55c836871b74',
          symbol: 'waBaswstETH',
          decimals: 18,
          isErc4626: true,
          unwrapOnExit: false,
          underlyingToken: {
            address: '0xc1cba3fcea344f92d9239c08c0568f6f2f0ee452',
            symbol: 'wstETH',
            decimals: 18,
          },
        },
        {
          index: 1,
          address: '0xd09acb80c1e8f2291862c4978a008791c9167003',
          symbol: 'tETH',
          decimals: 18,
          isErc4626: false,
          unwrapOnExit: false,
        },
      ],
    },
    new: {
      protocol: 3,
      chainId: 8453,
      id: '0xc1d4d6608d346a3acbf1614881a8c11564143970',
    },
  },
]

function getFallbackMigrations(): PoolMigration[] {
  return process.env.NEXT_PUBLIC_MIGRATIONS_FALLBACK === 'true' ? BALV3_MIGRATION_FALLBACKS : []
}

let cachedMigrations: { value: PoolMigration[]; expiresAt: number; isFallback: boolean } | undefined

let inFlightMigrations: Promise<PoolMigration[]> | undefined

export function resetPoolMigrationsCacheForTests(): void {
  cachedMigrations = undefined
  inFlightMigrations = undefined
}

function getMigrationRouteKey(migration: {
  old: { protocol: 2 | 3; chainId: number; id: Address }
  new: { chainId: number; id: Address }
}): string {
  return `${migration.old.chainId}:${migration.old.protocol}:${migration.old.id.toLowerCase()}->${migration.new.chainId}:${migration.new.id.toLowerCase()}`
}

function mergePartialMigrations(
  fresh: PoolMigration[],
  previous: PoolMigration[],
  configuredRouteKeys?: string[]
): PoolMigration[] {
  const freshByKey = new Map<string, PoolMigration>(
    fresh.map(migration => [getMigrationRouteKey(migration), migration])
  )

  const previousByKey = new Map<string, PoolMigration>(
    previous.map(migration => [getMigrationRouteKey(migration), migration])
  )

  if (configuredRouteKeys && configuredRouteKeys.length > 0) {
    const merged: PoolMigration[] = []
    const seen = new Set<string>()

    for (const key of configuredRouteKeys) {
      if (seen.has(key)) continue
      seen.add(key)
      const entry = freshByKey.get(key) ?? previousByKey.get(key)
      if (entry) merged.push(entry)
    }

    for (const migration of fresh) {
      const key = getMigrationRouteKey(migration)
      if (seen.has(key)) continue
      seen.add(key)
      merged.push(migration)
    }

    return merged
  }

  const merged = [...fresh]

  for (const migration of previous) {
    const key = getMigrationRouteKey(migration)
    if (!freshByKey.has(key)) merged.push(migration)
  }

  return merged
}

type FetchPoolMigrationsResult = {
  migrations: PoolMigration[]
  isPartial: boolean
  isFallback: boolean
  configuredRouteKeys?: string[]
}

async function fetchAndHydratePoolMigrations(
  options?: HydrateCompactMigrationsOptions
): Promise<FetchPoolMigrationsResult> {
  const overallDeadlineMs = options?.hydrationDeadlineMs ?? HYDRATION_DEADLINE_MS
  const { signal: overallSignal, cleanup } = createScopedFetchSignal(overallDeadlineMs)

  try {
    const { signal: metadataSignal, cleanup: cleanupMetadata } = createScopedFetchSignal(
      Math.min(FETCH_TIMEOUT_MS, overallDeadlineMs),
      overallSignal
    )

    let res: Response

    try {
      res = await fetch(POOL_MIGRATIONS_URL, {
        signal: metadataSignal,
        next: { revalidate: mins(5).toSecs() },
      })
    } finally {
      cleanupMetadata()
    }

    if (!res.ok) return { migrations: getFallbackMigrations(), isPartial: true, isFallback: true }

    const rawEntries = (await res.json()) as RawPoolMigrationEntry[]

    if (!Array.isArray(rawEntries) || rawEntries.length === 0) {
      return { migrations: getFallbackMigrations(), isPartial: false, isFallback: true }
    }

    const expandedByIndex = new Map<number, PoolMigration>()
    const compactEntries: Array<{ index: number; pair: CompactMigrationPair }> = []
    const configuredRouteKeys: string[] = []

    rawEntries.forEach((entry, index) => {
      if (isExpandedEntry(entry)) {
        if (isValidExpandedPoolMigration(entry)) {
          expandedByIndex.set(index, entry)
          configuredRouteKeys.push(getMigrationRouteKey(entry))
        }

        return
      }

      const pair = parseCompactMigrationItem(entry)

      if (pair) {
        compactEntries.push({ index, pair })
        configuredRouteKeys.push(getMigrationRouteKey(pair))
      }
    })

    let isPartial = false

    if (compactEntries.length > 0) {
      const hydrated = await hydrateCompactMigrationsWithStatus(
        compactEntries.map(item => item.pair),
        options,
        overallSignal
      )

      isPartial = hydrated.isPartial

      compactEntries.forEach((item, hydratedIndex) => {
        const resolved = hydrated.migrations[hydratedIndex]
        if (resolved) expandedByIndex.set(item.index, resolved)
      })
    }

    const migrations: PoolMigration[] = []

    rawEntries.forEach((_, index) => {
      const resolved = expandedByIndex.get(index)
      if (resolved) migrations.push(resolved)
    })

    if (migrations.length === 0) {
      return {
        migrations: getFallbackMigrations(),
        isPartial: true,
        isFallback: true,
        configuredRouteKeys,
      }
    }

    return { migrations, isPartial, isFallback: false, configuredRouteKeys }
  } catch (error) {
    const rawMessage = error instanceof Error ? error.message : String(error)

    logServerEvent({
      level: 'error',
      source: 'nextjs-server',
      category: 'api',
      flow: 'migrations-hydration',
      errorName: error instanceof Error ? error.name : undefined,
      message: stripServerSecrets(`Unable to fetch pool migrations: ${rawMessage}`),
    })

    return { migrations: getFallbackMigrations(), isPartial: true, isFallback: true }
  } finally {
    cleanup()
  }
}

export async function getPoolMigrations(
  options?: HydrateCompactMigrationsOptions
): Promise<PoolMigration[]> {
  const shouldCache =
    (process.env.NODE_ENV !== 'test' || Boolean(options?.enableCacheInTests)) &&
    (!options?.getClient || Boolean(options?.enableCacheInTests))

  if (shouldCache && cachedMigrations && Date.now() < cachedMigrations.expiresAt) {
    return cachedMigrations.value
  }

  const startRefresh = () => {
    if (shouldCache && inFlightMigrations) {
      return inFlightMigrations
    }

    const promise = fetchAndHydratePoolMigrations(options).then(
      ({ migrations, isPartial, isFallback, configuredRouteKeys }) => {
        if (!shouldCache) {
          return migrations
        }

        const previousGood =
          cachedMigrations && !cachedMigrations.isFallback && cachedMigrations.value.length > 0
            ? cachedMigrations.value
            : undefined

        if (!isFallback && migrations.length > 0) {
          // On a partial refresh (e.g. one chain timed out or its multicall returned all failures),
          // preserve previously cached routes still listed in migration.json while retrying in 1m.
          const resolvedValue =
            isPartial && previousGood
              ? mergePartialMigrations(migrations, previousGood, configuredRouteKeys)
              : migrations

          const ttl = isPartial ? PARTIAL_MIGRATIONS_CACHE_TTL_MS : MIGRATIONS_CACHE_TTL_MS

          cachedMigrations = {
            value: resolvedValue,
            expiresAt: Date.now() + ttl,
            isFallback: false,
          }

          return resolvedValue
        }

        if (previousGood) {
          // Preserve last known good data during an outage while backing off retries for 30s
          const preserved =
            configuredRouteKeys && configuredRouteKeys.length > 0
              ? mergePartialMigrations([], previousGood, configuredRouteKeys)
              : previousGood

          const resolvedValue = preserved.length > 0 ? preserved : previousGood

          cachedMigrations = {
            value: resolvedValue,
            expiresAt: Date.now() + NEGATIVE_MIGRATIONS_CACHE_TTL_MS,
            isFallback: false,
          }

          return resolvedValue
        }

        // Short negative/fallback cache prevents repeated cold-start deadline stalls during outages
        cachedMigrations = {
          value: migrations,
          expiresAt: Date.now() + NEGATIVE_MIGRATIONS_CACHE_TTL_MS,
          isFallback: true,
        }

        return migrations
      }
    )

    if (!shouldCache) {
      return promise
    }

    inFlightMigrations = promise.finally(() => {
      inFlightMigrations = undefined
    })

    return inFlightMigrations
  }

  // Serve stale cache immediately while refreshing in background so cache expiry never blocks SSR
  if (shouldCache && cachedMigrations) {
    void startRefresh()
    return cachedMigrations.value
  }

  return startRefresh()
}

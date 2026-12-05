import { ANVIL_NETWORKS, resolveForkBlockNumber } from '@repo/test/anvil/anvil-setup'
import { base, mainnet, monad, sepolia } from 'viem/chains'
import { describe, expect, test, vi } from 'vitest'

describe('resolveForkBlockNumber', () => {
  test('uses pinned blocks for Mainnet/Sepolia and dynamic lag for Base (-10) and Monad (-100)', () => {
    expect(ANVIL_NETWORKS[mainnet.id].forkBlockNumber).toBeDefined()
    expect(ANVIL_NETWORKS[sepolia.id].forkBlockNumber).toBeDefined()
    expect(ANVIL_NETWORKS[base.id].forkBlockNumber).toBeUndefined()
    expect(ANVIL_NETWORKS[base.id].forkBlockLag).toBe(10n)
    expect(ANVIL_NETWORKS[monad.id].forkBlockNumber).toBeUndefined()
    expect(ANVIL_NETWORKS[monad.id].forkBlockLag).toBe(100n)
  })

  test('returns pinned forkBlockNumber without querying RPC', async () => {
    const fetchMock = vi.fn()

    const block = await resolveForkBlockNumber(
      'https://rpc.example/mainnet',
      { chainId: mainnet.id, forkBlockNumber: 26488000n, forkBlockLag: 10n },
      fetchMock as unknown as typeof fetch
    )

    expect(block).toBe(26488000n)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  test('returns undefined when neither forkBlockNumber nor forkBlockLag is set', async () => {
    const fetchMock = vi.fn()

    const block = await resolveForkBlockNumber(
      'https://rpc.example/base',
      { chainId: base.id },
      fetchMock as unknown as typeof fetch
    )

    expect(block).toBeUndefined()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  test('computes latest minus forkBlockLag from eth_blockNumber and retries transient failures', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response('upstream error', { status: 503 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: '0x7a05000' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      )

    const block = await resolveForkBlockNumber(
      'https://rpc.example/monad',
      { chainId: monad.id, forkBlockLag: 100n },
      fetchMock as unknown as typeof fetch
    )

    expect(block).toBe(BigInt('0x7a05000') - 100n)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  test('clamps to 0n when lag exceeds head block and rejects negative lag', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: '0x10' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    )

    const clamped = await resolveForkBlockNumber(
      'https://rpc.example/monad',
      { chainId: monad.id, forkBlockLag: 100n },
      fetchMock as unknown as typeof fetch
    )

    expect(clamped).toBe(0n)

    await expect(
      resolveForkBlockNumber(
        'https://rpc.example/monad',
        { chainId: monad.id, forkBlockLag: -1n },
        fetchMock as unknown as typeof fetch
      )
    ).rejects.toThrow(/negative forkBlockLag/i)
  })
})

import { execFileSync } from 'node:child_process'
import { loadEnvFile } from 'node:process'
import { dirname, resolve } from 'path'
import { Instance, Server } from 'prool'
import { fileURLToPath } from 'url'

import { ANVIL_NETWORKS, getForkUrl, resolveForkBlockNumber } from './anvil-setup'
import { activeTestChains } from './testWagmiConfig'

const PINNED_ANVIL_VERSION = '1.9.0'

function assertAnvilVersion() {
  const output = execFileSync('anvil', ['--version'], { encoding: 'utf8' }).trim()

  if (!output.includes(`Version: ${PINNED_ANVIL_VERSION}`)) {
    throw new Error(
      `Anvil version mismatch: expected ${PINNED_ANVIL_VERSION} (matching CI checks.yml), got "${output}". Run "foundryup --install v${PINNED_ANVIL_VERSION}" or update Homebrew foundry.`
    )
  }
}

const currentDir = dirname(fileURLToPath(import.meta.url))

function loadEnvFileIfExists(path: string) {
  try {
    loadEnvFile(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
}

loadEnvFileIfExists(resolve(currentDir, '../../../.env.local'))
loadEnvFileIfExists(resolve(currentDir, '../../../apps/frontend-v3/.env.local'))

async function sleep(time: number) {
  return new Promise(resolve => {
    setTimeout(resolve, time)
  })
}

async function waitForAnvilReady(port: number, chainName: string, maxAttempts = 90) {
  for (let i = 0; i < maxAttempts; i++) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/1`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_blockNumber', params: [] }),
      })

      if (response.ok) {
        console.log(`Anvil instance for ${chainName} (port ${port}) is ready`)
        return
      }
    } catch {
      // Proxy or anvil not yet listening
    }

    if (i > 0 && i % 10 === 0) {
      console.log(`Waiting for anvil ${chainName} (port ${port})... ${i}s`)
    }

    await sleep(1000)
  }

  throw new Error(`Anvil instance for ${chainName} (port ${port}) did not become ready in time`)
}

export async function setup() {
  assertAnvilVersion()

  const promises = []

  const forkConfigs = await Promise.all(
    activeTestChains.map(async chain => {
      const forkUrl = getForkUrl(chain.id, false)
      const forkBlockNumber = await resolveForkBlockNumber(forkUrl, ANVIL_NETWORKS[chain.id])

      return { chain, forkUrl, forkBlockNumber }
    })
  )

  for (const { chain, forkUrl, forkBlockNumber } of forkConfigs) {
    console.log('Starting proxy ', {
      port: chain.port,
      forkUrl,
      forkBlockNumber,
    })

    const server = Server.create({
      port: chain.port,
      host: '::',
      instance: Instance.anvil({
        chainId: chain.id,
        forkUrl,
        forkBlockNumber,
        mnemonic: 'have doctor foam invite bottom elevator cream bulb pigeon holiday razor castle',
        // viem only re-checks a receipt when the block number changes, and anvil can report a new
        // block number before its receipt is queryable. With automine alone no later block arrives,
        // so receipt waits time out. Mixed mining still mines each tx immediately and adds a block
        // every second. prool's types lack `mixedMining`; it is passed through as `--mixed-mining`.
        blockTime: 1,
        ...({ mixedMining: true } as object),
      }),
    })

    promises.push(server.start().then(() => server.stop.bind(server)))
  }

  const results = await Promise.all(promises)

  // Warm up each anvil instance so the first test using a chain doesn't hit a cold fork
  await Promise.all(activeTestChains.map(chain => waitForAnvilReady(chain.port, chain.name)))

  return async () => {
    await Promise.all(results.map(shutdown => shutdown()))
  }
}

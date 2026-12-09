'use client'
import { HStack, Heading, VStack, Text } from '@chakra-ui/react'
import NextLink from 'next/link'
import { Link } from '@chakra-ui/react'
import FadeInOnView from '@repo/lib/shared/components/containers/FadeInOnView'
import { boostedPoolExamples } from '@repo/lib/modules/pool/__mocks__/pool-examples/boosted'
import { flatPoolExamples } from '@repo/lib/modules/pool/__mocks__/pool-examples/flat'
import { nestedPoolExamples } from '@repo/lib/modules/pool/__mocks__/pool-examples/nested'
import { getPoolExampleUri } from '@repo/lib/modules/pool/__mocks__/pool-examples/pool-example-helpers'
import { PoolExample } from '@repo/lib/modules/pool/__mocks__/pool-examples/pool-examples.types'

export default function DebugPools() {
  return (
    <FadeInOnView>
      <HStack align="start" margin="xs" mx="auto" spacing="24px" width="90%">
        <VStack align="start" margin="xs" padding="0" width="40%">
          <Heading size="md">Flat pool examples</Heading>
          <PoolExampleLinks poolExamples={flatPoolExamples} />

          <Heading size="md">rehyped examples</Heading>
          <PoolExampleLinks poolExamples={boostedPoolExamples} />

          <Heading size="md">Nested pool examples</Heading>
          <PoolExampleLinks poolExamples={nestedPoolExamples} />
        </VStack>
        <VStack align="start" margin="xs" padding="0">
          <Heading size="md">V3 reference pools</Heading>
          <Link as={NextLink} href="/pools/sepolia/v3/0xe69b70a86a4e1fd33da95693a1ae12be1c26c8ea">
            Sepolia WEIGHTED (Frontier Finance 50 BAL 50 DAI-aave)
          </Link>
          <Link as={NextLink} href="/pools/sepolia/v3/0xa8c18ce5e987d7d82ccaccb93223e9bb5df4a3c0">
            Sepolia WEIGHTED with Proportional joins (Frontier Finance 50 BAL 50 WETH -ExitFee Hook)
          </Link>
          <Link as={NextLink} href="/pools/sepolia/v3/0xd63db0b88dca565633fb8d70a70b9b8093d34a7e">
            Sepolia reference BOOSTED pool (Frontier Finance USDC/USDT)
          </Link>
          <Link as={NextLink} href="/pools/sepolia/v3/0xc9233cc69435591b193b50f702ac31e404a08b10">
            Sepolia reference NESTED pool (Frontier Finance 50 WETH 50 USD)
          </Link>
          <Link as={NextLink} href="/pools/sepolia/v3/0x42de4fa875126fdbaf590b2fc3802adbca58acee">
            Sepolia reference STABLE NESTED pool (Frontier Finance DAI/USDC/USDT)
          </Link>
          <Link as={NextLink} href="/pools/sepolia/v3/0xe69b70a86a4e1fd33da95693a1ae12be1c26c8ea">
            Sepolia reference STABLE NON-NESTED pool (Frontier Finance 50 BAL 50 DAI)
          </Link>
        </VStack>
      </HStack>
    </FadeInOnView>
  )
}

function PoolExampleLinks({ poolExamples }: { poolExamples: PoolExample[] }) {
  return poolExamples.map(pool => (
    <Link as={NextLink} href={getPoolExampleUri(pool)} key={pool.poolId} margin="sm">
      <Text align="start" w="full">
        <Text color="font.highlight" fontSize="md" fontStyle="italic">
          {pool.name}
        </Text>
        <Text fontSize="sm">{pool.description}</Text>
      </Text>
    </Link>
  ))
}

'use client'

import { Text, VStack, HStack } from '@chakra-ui/react'
import { usePool } from '../PoolProvider'
import { usePoolAlerts } from './usePoolAlerts'
import { BalAlert } from '@repo/lib/shared/components/alerts/BalAlert'
import { usePoolMigrations } from '../migrations/PoolMigrationsProvider'
import { getChainId, getChainName } from '@repo/lib/config/app.config'
import { PROJECT_CONFIG } from '@repo/lib/config/getProjectConfig'
import { isSameAddress } from '@repo/lib/shared/utils/addresses'
import { useUserAccount } from '../../web3/UserAccountProvider'
import { MigrationAlert } from '../migrations/MigrationAlert'
import type { GqlChain } from '@repo/lib/shared/services/api/generated/graphql'
import { isChainDeprecated } from '../../chains/chain.utils'
import { isEmpty } from '@repo/lib/shared/utils/array'

export function PoolAlerts() {
  const { pool } = usePool()
  const { poolAlerts, dismissAlert } = usePoolAlerts(pool)
  const { migratablePositions } = usePoolMigrations()
  const { isConnected } = useUserAccount()

  const chainDeprecated = isChainDeprecated(pool.chain)
  const chainId = getChainId(pool.chain)

  const shouldShowMigrationAlert =
    isConnected &&
    migratablePositions.some(
      position =>
        position.totalBptBalance > 0n &&
        position.migration.new.chainId === chainId &&
        isSameAddress(position.migration.new.id, pool.id)
    )

  if (isEmpty(poolAlerts) && !shouldShowMigrationAlert && !chainDeprecated) {
    return null
  }

  return (
    <VStack width="full">
      {poolAlerts.map(alert => (
        <BalAlert
          key={alert.identifier}
          onClose={e => {
            e.preventDefault()
            dismissAlert(alert.identifier)
          }}
          {...alert}
        />
      ))}

      {chainDeprecated && (
        <BalAlert content={<DeprecatedChainWarningContent chain={pool.chain} />} status="warning" />
      )}

      {shouldShowMigrationAlert && <MigrationAlert pool={pool} />}
    </VStack>
  )
}

function DeprecatedChainWarningContent({ chain }: { chain: GqlChain }) {
  const chainName = getChainName(chain)
  const problem = `The ${chainName} network is being sunset on ${PROJECT_CONFIG.projectName}.`

  return (
    <HStack>
      <Text color="#000" fontWeight="bold">
        {problem}
      </Text>
      <Text color="#000">{`Remove any liquidity you have in ${chainName} pools.`}</Text>
    </HStack>
  )
}

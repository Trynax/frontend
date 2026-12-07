import { testHook } from '@repo/lib/test/utils/custom-renderers'
import { usePoolAlerts } from './usePoolAlerts'
import { recoveryPoolMock } from '../__mocks__/recoveryPoolMock'
import { HooksProvider } from '../../hooks/HooksProvider'
import { PoolsMetadataProvider } from '../metadata/PoolsMetadataProvider'

describe('Creates pool alerts for', () => {
  test('a pool in recovery mode', () => {
    const { result } = testHook(() => usePoolAlerts(recoveryPoolMock), {
      wrapper: ({ children }) => (
        <PoolsMetadataProvider erc4626Metadata={[]} poolsMetadata={{}}>
          <HooksProvider data={[]}>{children}</HooksProvider>
        </PoolsMetadataProvider>
      ),
    })

    expect(result.current.poolAlerts).toMatchInlineSnapshot(`
      [
        {
          "content": "This pool is in recovery mode",
          "identifier": "poolIsInRecoveryMode",
          "isSoftWarning": false,
          "status": "warning",
        },
      ]
    `)
  })
})

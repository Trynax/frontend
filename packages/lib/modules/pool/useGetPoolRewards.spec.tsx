import { getApiPoolMock } from '@repo/lib/modules/pool/__mocks__/api-mocks/api-mocks'
import { boostedCoinshiftUsdcUsdl } from '@repo/lib/modules/pool/__mocks__/pool-examples/boosted'
import { testHook } from '@repo/lib/test/utils/custom-renderers'
import { Pool } from './pool.types'
import { useGetPoolRewards } from './useGetPoolRewards'
import { waitFor } from '@testing-library/react'

function testUseGetPoolRewards(pool: Pool) {
  const { result } = testHook(() => useGetPoolRewards(pool))
  return result
}

describe('useGetPoolRewards', () => {
  test('returns empty gauge rewards in Frontier', async () => {
    const pool = getApiPoolMock(boostedCoinshiftUsdcUsdl)
    const result = testUseGetPoolRewards(pool)

    await waitFor(() => expect(result.current.isLoading).toBe(false))

    expect(result.current.tokens).toEqual([])
    expect(result.current.weeklyRewards).toBe(0)
    expect(result.current.weeklyRewardsByToken).toEqual({})
  })

  test('calculates potential weekly yield', async () => {
    const pool = getApiPoolMock(boostedCoinshiftUsdcUsdl)
    const result = testUseGetPoolRewards(pool)

    await waitFor(() => expect(result.current.isLoading).toBe(false))

    const totalUsdValueIn = '100'
    expect(result.current.calculatePotentialYield(totalUsdValueIn)).toBe('0.1058745857835509593')
  })
})

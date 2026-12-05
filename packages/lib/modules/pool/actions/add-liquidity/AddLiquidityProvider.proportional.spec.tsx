import { balAddress, wETHAddress } from '@repo/lib/debug-helpers'
import {
  DefaultAddLiquidityTestProvider,
  buildDefaultPoolTestProvider,
  testHook,
} from '@repo/lib/test/utils/custom-renderers'
import { aBalWethPoolElementMock } from '@repo/lib/test/msw/builders/gqlPoolElement.builders'
import { act } from '@testing-library/react'
import { PropsWithChildren } from 'react'
import { Address } from 'viem'
import { useAddLiquidityLogic } from './AddLiquidityProvider'
import { AddLiquidityHandler } from './handlers/AddLiquidity.handler'
import { useAddLiquidityPriceImpactQuery } from './queries/useAddLiquidityPriceImpactQuery'
import { useAddLiquiditySimulationQuery } from './queries/useAddLiquiditySimulationQuery'
import { AddLiquidityStepsParams } from './useAddLiquiditySteps'

vi.mock('./queries/useAddLiquiditySimulationQuery', () => ({
  useAddLiquiditySimulationQuery: vi.fn(() => ({
    data: undefined,
    error: null,
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  })),
}))

vi.mock('./queries/useAddLiquidityPriceImpactQuery', () => ({
  useAddLiquidityPriceImpactQuery: vi.fn(() => ({
    data: undefined,
    error: null,
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  })),
}))

vi.mock('./useIsMinimumDepositMet', () => ({
  useIsMinimumDepositMet: () => ({ isMinimumDepositMet: true, errors: [] }),
}))

test('quotes and approval steps receive complete proportional inputs together', () => {
  const pool = aBalWethPoolElementMock()
  const PoolProvider = buildDefaultPoolTestProvider(pool)

  const handler: AddLiquidityHandler = {
    simulate: vi.fn(),
    getPriceImpact: vi.fn(),
    buildCallData: vi.fn(),
  }

  const useAddLiquiditySteps = vi.fn((_params: AddLiquidityStepsParams) => ({
    steps: [],
    isLoadingSteps: false,
  }))

  function Providers({ children }: PropsWithChildren) {
    return (
      <PoolProvider>
        <DefaultAddLiquidityTestProvider>{children}</DefaultAddLiquidityTestProvider>
      </PoolProvider>
    )
  }

  const { result } = testHook(
    () => useAddLiquidityLogic(undefined, () => handler, useAddLiquiditySteps),
    { wrapper: Providers }
  )

  const balInput = { tokenAddress: balAddress as Address, humanAmount: '5' as const, symbol: 'BAL' }

  const wethInput = {
    tokenAddress: wETHAddress as Address,
    humanAmount: '2' as const,
    symbol: 'WETH',
  }

  act(() => {
    result.current.setWantsProportional(true)
    result.current.setHumanAmountsIn([balInput])
  })

  expect(vi.mocked(useAddLiquiditySimulationQuery).mock.lastCall?.[0]).toMatchObject({
    enabled: false,
    humanAmountsIn: [],
  })

  expect(useAddLiquiditySteps.mock.lastCall?.[0].humanAmountsIn).toEqual([])
  expect(result.current.isDisabled).toBe(true)

  act(() =>
    result.current.setHumanAmountsIn([balInput, { ...wethInput, humanAmount: '' as const }])
  )

  expect(vi.mocked(useAddLiquiditySimulationQuery).mock.lastCall?.[0]).toMatchObject({
    enabled: false,
    humanAmountsIn: [],
  })

  expect(useAddLiquiditySteps.mock.lastCall?.[0].humanAmountsIn).toEqual([])

  act(() => result.current.setHumanAmountsIn([balInput, wethInput]))

  expect(vi.mocked(useAddLiquiditySimulationQuery).mock.lastCall?.[0]).toMatchObject({
    enabled: true,
    humanAmountsIn: [balInput, wethInput],
  })

  expect(vi.mocked(useAddLiquidityPriceImpactQuery).mock.lastCall?.[0].humanAmountsIn).toEqual([
    balInput,
    wethInput,
  ])

  expect(useAddLiquiditySteps.mock.lastCall?.[0].humanAmountsIn).toEqual([balInput, wethInput])

  act(() => {
    result.current.setWantsProportional(false)
    result.current.setHumanAmountsIn([balInput])
  })

  expect(vi.mocked(useAddLiquiditySimulationQuery).mock.lastCall?.[0].humanAmountsIn).toEqual([
    balInput,
  ])

  expect(useAddLiquiditySteps.mock.lastCall?.[0].humanAmountsIn).toEqual([balInput])
})

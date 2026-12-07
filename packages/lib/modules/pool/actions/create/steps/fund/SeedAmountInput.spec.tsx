import { describe, expect, test, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { useForm } from 'react-hook-form'
import { parseUnits, zeroAddress } from 'viem'
import { PoolType } from '@frontier-fi/sdk'
import { GqlChainValues } from '@repo/lib/shared/services/api/graphql-enums'
import { INITIAL_POOL_CREATION_FORM } from '../../constants'
import { PoolCreationForm, PoolCreationToken } from '../../types'
import { calculateGyroEclpInitAmountsRatio } from './useGyroEclpInitAmountsRatio'
import { calculateEclpAutofillAmount, SeedAmountInput } from './SeedAmountInput'

const waEthWethAddress = '0x0bfc9d54Fc184518A81162F8fB99c2eACa081202' as const
const wbtcAddress = '0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599' as const
const waEthWethRateProvider = '0xBe7bE04807762Bc433911dD927fD54a385Fa91d6' as const

const mockState = vi.hoisted(() => ({
  ratio: undefined as number | undefined,
  updatePoolToken: vi.fn(),
  poolTokens: [] as PoolCreationToken[],
}))

vi.mock('./useGyroEclpInitAmountsRatio', async importOriginal => {
  const actual = await importOriginal<typeof import('./useGyroEclpInitAmountsRatio')>()
  return {
    ...actual,
    useGyroEclpInitAmountsRatio: () => mockState.ratio,
  }
})

vi.mock('../../PoolCreationFormProvider', () => ({
  usePoolCreationForm: () => {
    const poolCreationForm = useForm<PoolCreationForm>({
      values: {
        ...INITIAL_POOL_CREATION_FORM,
        network: GqlChainValues.Mainnet,
        poolType: PoolType.GyroE,
        poolTokens: mockState.poolTokens,
      },
    })

    return {
      poolCreationForm,
      updatePoolToken: mockState.updatePoolToken,
    }
  },
}))

vi.mock('@repo/lib/modules/tokens/TokenInputsValidationProvider', () => ({
  useTokenInputsValidation: () => ({
    setValidationError: vi.fn(),
    removeValidationErrors: vi.fn(),
  }),
}))

vi.mock('@repo/lib/modules/tokens/TokenInput/TokenInput', () => ({
  TokenInput: ({
    onChange,
    value,
    'aria-label': ariaLabel,
  }: {
    onChange: (e: { currentTarget: { value: string } }) => void
    value: string
    'aria-label': string
  }) => <input aria-label={ariaLabel} onChange={onChange} value={value} />,
}))

function createToken(
  address: `0x${string}`,
  symbol: string,
  decimals: number,
  rateProvider: `0x${string}`
): PoolCreationToken {
  return {
    address,
    rateProvider,
    paysYieldFees: rateProvider !== zeroAddress,
    weight: '',
    amount: '',
    data: {
      address,
      symbol,
      name: symbol,
      decimals,
      chain: GqlChainValues.Mainnet,
      chainId: 1,
    } as PoolCreationToken['data'],
  }
}

describe('calculateEclpAutofillAmount', () => {
  const sortedRatio = calculateGyroEclpInitAmountsRatio({
    alpha: 1 / 52,
    beta: 1 / 23,
    peakPrice: 1 / 35,
    lambda: 260,
    spotPriceWithoutRate: 1 / 35.916098,
    rateTokenA: 1.0738642366,
    rateTokenB: 1.0,
  })!

  const invertedRatio = calculateGyroEclpInitAmountsRatio({
    alpha: 23,
    beta: 52,
    peakPrice: 35,
    lambda: 260,
    spotPriceWithoutRate: 35.916098,
    rateTokenA: 1.0,
    rateTokenB: 1.0738642366,
  })!

  test('computes both autofill directions accurately in sorted and inverted token orders', () => {
    // Sorted [waEthWETH, WBTC]: edit WBTC (idx 1) -> autofill waEthWETH (18 dec)
    const waEthWethFromWbtc = calculateEclpAutofillAmount({
      amount: '0.0006183',
      idx: 1,
      eclpInitAmountsRatio: sortedRatio,
      otherTokenDecimals: 18,
    })

    expect(Number(waEthWethFromWbtc)).toBeCloseTo(0.0353691, 6)

    // Sorted [waEthWETH, WBTC]: edit waEthWETH (idx 0) -> autofill WBTC (8 dec)
    const wbtcFromWaEthWeth = calculateEclpAutofillAmount({
      amount: waEthWethFromWethOrFallback(waEthWethFromWbtc),
      idx: 0,
      eclpInitAmountsRatio: sortedRatio,
      otherTokenDecimals: 8,
    })

    expect(wbtcFromWaEthWeth).toBe('0.0006183')

    // Inverted [WBTC, waEthWETH]: edit WBTC (idx 0) -> autofill waEthWETH (18 dec)
    const invertedWaEthWeth = calculateEclpAutofillAmount({
      amount: '0.0006183',
      idx: 0,
      eclpInitAmountsRatio: invertedRatio,
      otherTokenDecimals: 18,
    })

    expect(Number(invertedWaEthWeth)).toBeCloseTo(0.0353691, 6)

    // Inverted [WBTC, waEthWETH]: edit waEthWETH (idx 1) -> autofill WBTC (8 dec)
    const invertedWbtc = calculateEclpAutofillAmount({
      amount: waEthWethFromWethOrFallback(invertedWaEthWeth),
      idx: 1,
      eclpInitAmountsRatio: invertedRatio,
      otherTokenDecimals: 8,
    })

    expect(invertedWbtc).toBe('0.0006183')
  })

  test('formats very small amounts in fixed-point notation instead of scientific notation', () => {
    // 0.00001 waEthWETH / ~57.2038 = ~1.748e-7 WBTC
    const smallWbtc = calculateEclpAutofillAmount({
      amount: '0.00001',
      idx: 0,
      eclpInitAmountsRatio: sortedRatio,
      otherTokenDecimals: 8,
    })

    expect(smallWbtc).toBe('0.00000017')
    expect(smallWbtc).not.toContain('e')
    expect(() => parseUnits(smallWbtc!, 8)).not.toThrow()
    expect(parseUnits(smallWbtc!, 8)).toBe(17n)
  })

  test('handles empty, zero, and transient unparseable inputs cleanly', () => {
    expect(
      calculateEclpAutofillAmount({
        amount: '',
        idx: 1,
        eclpInitAmountsRatio: sortedRatio,
        otherTokenDecimals: 18,
      })
    ).toBe('')

    expect(
      calculateEclpAutofillAmount({
        amount: '0',
        idx: 1,
        eclpInitAmountsRatio: sortedRatio,
        otherTokenDecimals: 18,
      })
    ).toBe('0')

    expect(
      calculateEclpAutofillAmount({
        amount: '.',
        idx: 1,
        eclpInitAmountsRatio: sortedRatio,
        otherTokenDecimals: 18,
      })
    ).toBeUndefined()
  })
})

function waEthWethFromWethOrFallback(val: string | undefined): string {
  return val ?? '0'
}

describe('SeedAmountInput component autofill', () => {
  const waEthWeth = createToken(waEthWethAddress, 'waEthWETH', 18, waEthWethRateProvider)
  const wbtc = createToken(wbtcAddress, 'WBTC', 8, zeroAddress)

  beforeEach(() => {
    mockState.updatePoolToken.mockClear()
  })

  test('autofills the correct rate-adjusted waEthWETH amount when editing WBTC in sorted order', () => {
    mockState.poolTokens = [waEthWeth, wbtc]

    mockState.ratio = calculateGyroEclpInitAmountsRatio({
      alpha: 1 / 52,
      beta: 1 / 23,
      peakPrice: 1 / 35,
      lambda: 260,
      spotPriceWithoutRate: 1 / 35.916098,
      rateTokenA: 1.0738642366,
      rateTokenB: 1.0,
    })

    render(
      <SeedAmountInput
        idx={1}
        poolTokens={mockState.poolTokens}
        poolType={PoolType.GyroE}
        token={wbtc}
      />
    )

    fireEvent.change(screen.getByLabelText('Token 2'), { target: { value: '0.0006183' } })

    expect(mockState.updatePoolToken).toHaveBeenCalledTimes(2)
    const [otherIdx, otherUpdate] = mockState.updatePoolToken.mock.calls[0]!
    expect(otherIdx).toBe(0)
    expect(Number(otherUpdate.amount)).toBeCloseTo(0.0353691, 6)
    expect(mockState.updatePoolToken).toHaveBeenNthCalledWith(2, 1, { amount: '0.0006183' })
  })

  test('autofills the correct rate-adjusted waEthWETH amount when form tokens are in inverted address order', () => {
    mockState.poolTokens = [wbtc, waEthWeth]

    mockState.ratio = calculateGyroEclpInitAmountsRatio({
      alpha: 23,
      beta: 52,
      peakPrice: 35,
      lambda: 260,
      spotPriceWithoutRate: 35.916098,
      rateTokenA: 1.0,
      rateTokenB: 1.0738642366,
    })

    render(
      <SeedAmountInput
        idx={0}
        poolTokens={mockState.poolTokens}
        poolType={PoolType.GyroE}
        token={wbtc}
      />
    )

    fireEvent.change(screen.getByLabelText('Token 1'), { target: { value: '0.0006183' } })

    expect(mockState.updatePoolToken).toHaveBeenCalledTimes(2)
    const [otherIdx, otherUpdate] = mockState.updatePoolToken.mock.calls[0]!
    expect(otherIdx).toBe(1)
    expect(Number(otherUpdate.amount)).toBeCloseTo(0.0353691, 6)
    expect(mockState.updatePoolToken).toHaveBeenNthCalledWith(2, 0, { amount: '0.0006183' })
  })

  test('clears the other token input when the user clears the current amount', () => {
    mockState.poolTokens = [waEthWeth, wbtc]
    mockState.ratio = 57.20378

    render(
      <SeedAmountInput
        idx={1}
        poolTokens={mockState.poolTokens}
        poolType={PoolType.GyroE}
        token={{ ...wbtc, amount: '0.0006183' }}
      />
    )

    fireEvent.change(screen.getByLabelText('Token 2'), { target: { value: '' } })

    expect(mockState.updatePoolToken).toHaveBeenNthCalledWith(1, 0, { amount: '' })
    expect(mockState.updatePoolToken).toHaveBeenNthCalledWith(2, 1, { amount: '' })
  })
})

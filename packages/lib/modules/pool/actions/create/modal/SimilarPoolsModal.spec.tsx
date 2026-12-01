import { ChakraProvider } from '@chakra-ui/react'
import { PoolType } from '@frontier-fi/sdk'
import { render, screen } from '@testing-library/react'
import { useForm } from 'react-hook-form'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GqlChainValues, GqlPoolTypeValues } from '@repo/lib/shared/services/api/graphql-enums'
import { INITIAL_POOL_CREATION_FORM } from '../constants'
import type { PoolCreationForm } from '../types'
import { SimilarPoolsModal } from './SimilarPoolsModal'

const { mockUseCheckForSimilarPools, mockResetPoolCreationForm } = vi.hoisted(() => ({
  mockUseCheckForSimilarPools: vi.fn(),
  mockResetPoolCreationForm: vi.fn(),
}))

vi.mock('./useCheckForSimilarPools', () => ({
  useCheckForSimilarPools: () => mockUseCheckForSimilarPools(),
}))

vi.mock('../PoolCreationFormProvider', () => ({
  usePoolCreationForm: () => {
    const poolCreationForm = useForm<PoolCreationForm>({
      defaultValues: {
        ...INITIAL_POOL_CREATION_FORM,
        network: GqlChainValues.Mainnet,
        poolType: PoolType.GyroE,
        hasAcceptedSimilarPoolsWarning: false,
      },
    })

    return {
      poolCreationForm,
      resetPoolCreationForm: mockResetPoolCreationForm,
    }
  },
}))

vi.mock('@repo/lib/modules/tokens/TokenIcon', () => ({
  TokenIcon: () => null,
}))

vi.mock('@repo/lib/shared/components/icons/NetworkIcon', () => ({
  NetworkIcon: () => null,
}))

describe('SimilarPoolsModal', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('displays human-readable pool type labels instead of raw enum values', () => {
    mockUseCheckForSimilarPools.mockReturnValue({
      similarPools: [
        {
          address: '0x1111111111111111111111111111111111111111',
          chain: GqlChainValues.Mainnet,
          type: GqlPoolTypeValues.GyroE,
          protocolVersion: 3,
          symbol: 'ECLP-ETH-USDC',
          poolTokens: [
            {
              address: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
              symbol: 'WETH',
              weight: null,
            },
            {
              address: '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
              symbol: 'USDC',
              weight: null,
            },
          ],
          dynamicData: {
            totalLiquidity: '10000',
            swapFee: '0.001',
          },
        },
        {
          address: '0x2222222222222222222222222222222222222222',
          chain: GqlChainValues.Mainnet,
          type: GqlPoolTypeValues.Weighted,
          protocolVersion: 3,
          symbol: '80WETH-20USDC',
          poolTokens: [
            {
              address: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
              symbol: 'WETH',
              weight: '0.8',
            },
          ],
          dynamicData: {
            totalLiquidity: '25000',
            swapFee: '0.003',
          },
        },
      ],
    })

    render(
      <ChakraProvider>
        <SimilarPoolsModal />
      </ChakraProvider>
    )

    expect(screen.getByText('Type: Concentrated')).toBeInTheDocument()
    expect(screen.getByText('Type: Weighted')).toBeInTheDocument()
    expect(screen.queryByText(/gyroe/i)).toBeNull()
  })
})

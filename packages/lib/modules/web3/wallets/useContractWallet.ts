import { usePublicClient } from 'wagmi'
import { useUserAccount } from '../UserAccountProvider'
import { Address, Hex, PublicClient } from 'viem'
import { useQuery } from '@tanstack/react-query'

export function isSmartContractBytecode(bytecode?: Hex): boolean {
  if (!bytecode || bytecode.length <= 2) return false
  // EIP-7702 delegated EOAs have a 23-byte 0xef0100<20-byte delegate> designator.
  return !(bytecode.length === 48 && bytecode.toLowerCase().startsWith('0xef0100'))
}

export function useContractWallet(targetChainId?: number) {
  const { userAddress, chainId, isConnected, isLoading: isUserLoading } = useUserAccount()
  const resolvedChainId = targetChainId ?? chainId
  const publicClient = usePublicClient({ chainId: resolvedChainId })

  const {
    data,
    isLoading: isBytecodeLoading,
    isError,
  } = useQuery({
    queryKey: ['address-bytecode', resolvedChainId, userAddress],
    queryFn: () => fetchBytecode(publicClient, userAddress),
    enabled: !isUserLoading && !!userAddress && !!publicClient?.getCode,
  })

  if (!isConnected) return { isContractWallet: false, isLoading: isUserLoading, isError: false }

  return {
    isContractWallet: isSmartContractBytecode(data?.bytecode),
    isLoading: isUserLoading || isBytecodeLoading,
    isError,
  }
}

async function fetchBytecode(client: PublicClient | undefined, address: Address) {
  if (!client?.getCode) return { bytecode: undefined }
  const bytecode = await client.getCode({ address })
  return { bytecode }
}

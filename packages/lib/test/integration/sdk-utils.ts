import { ChainId, HumanAmount } from '@frontier-fi/sdk'
import { getNetworkConfig } from '@repo/lib/config/app.config'
import {
  Address,
  PublicActions,
  TestActions,
  WalletClient,
  concat,
  erc20Abi,
  getAbiItem,
  keccak256,
  maxUint256,
  pad,
  parseUnits,
  toBytes,
  toHex,
} from 'viem'

type SetUserTokenBalanceParams = {
  client: TestActions
  account: Address
  tokenAddress: Address
  slot?: number
  balance: bigint
  isVyperMapping?: boolean
}

export async function setUserTokenBalance({
  client,
  account,
  tokenAddress,
  slot,
  balance,
  isVyperMapping = false,
}: SetUserTokenBalanceParams): Promise<void> {
  // Get storage slot index
  const slotBytes = pad(toBytes(slot || 0))
  const accountAddressBytes = pad(toBytes(account))

  let index: Address

  if (isVyperMapping) {
    index = keccak256(concat([slotBytes, accountAddressBytes])) // slot, key
  } else {
    index = keccak256(concat([accountAddressBytes, slotBytes])) // key, slot
  }

  // Manipulate local balance (needs to be bytes32 string)
  await client.setStorageAt({
    address: tokenAddress,
    index,
    value: toHex(balance, { size: 32 }),
  })
}

type GetUserBalanceParams = {
  client: WalletClient & PublicActions
  account: Address
  tokenAddress: Address
}

export async function getTokenUserBalance({
  client,
  account,
  tokenAddress,
}: GetUserBalanceParams): Promise<bigint> {
  return client.readContract({
    account,
    address: tokenAddress,
    abi: [getAbiItem({ abi: erc20Abi, name: 'balanceOf' })],
    functionName: 'balanceOf',
    args: [account],
  })
}

type ApproveTokenParams = {
  client: WalletClient & PublicActions
  account: Address
  token: Address
  spender: Address
  amount?: bigint // approve max by default
}

export async function approveToken({
  client,
  account,
  token,
  spender,
  amount = maxUint256,
}: ApproveTokenParams) {
  const hash = await client.writeContract({
    account,
    chain: client.chain,
    address: token,
    abi: erc20Abi,
    functionName: 'approve',
    args: [spender, amount],
  })

  const txReceipt = await client.waitForTransactionReceipt({
    hash,
  })

  return txReceipt.status === 'success'
}

export async function resetBlock({
  client,
  chain,
}: {
  client: WalletClient & PublicActions & TestActions
  chain: ChainId
}) {
  await client.reset({
    jsonRpcUrl: getNetworkConfig(chain).rpcUrl,
  })
}

export async function setNativeUserBalance({
  client,
  account,
  humanAmount,
}: {
  client: WalletClient & PublicActions & TestActions
  account: Address
  humanAmount: HumanAmount
}) {
  await client.setBalance({
    address: account,
    value: parseUnits(humanAmount, 18),
  })
}

export async function getNativeUserBalance({
  client,
  account,
}: {
  client: WalletClient & PublicActions & TestActions
  account: Address
}) {
  return client.getBalance({ address: account })
}

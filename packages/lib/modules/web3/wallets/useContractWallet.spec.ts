import { Hex } from 'viem'
import { describe, expect, it } from 'vitest'
import { isSmartContractBytecode } from './useContractWallet'

describe('isSmartContractBytecode', () => {
  it('returns false for empty bytecode and EIP-7702 delegated EOAs', () => {
    expect(isSmartContractBytecode(undefined)).toBe(false)
    expect(isSmartContractBytecode('0x')).toBe(false)
    expect(isSmartContractBytecode(`0xef0100${'12'.repeat(20)}` as Hex)).toBe(false)
    expect(isSmartContractBytecode(`0xEF0100${'ab'.repeat(20)}` as Hex)).toBe(false)
  })

  it('returns true for smart contract wallets', () => {
    expect(isSmartContractBytecode('0x6080604052' as Hex)).toBe(true)
    expect(isSmartContractBytecode(`0xef0100${'12'.repeat(21)}` as Hex)).toBe(true)
  })
})

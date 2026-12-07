export const hookFlagsAbi = [
  {
    type: 'function',
    inputs: [],
    name: 'getHookFlags',
    outputs: [
      {
        name: 'hookFlags',
        internalType: 'struct HookFlags',
        type: 'tuple',
        components: [
          { name: 'enableHookAdjustedAmounts', internalType: 'bool', type: 'bool' },
          { name: 'shouldCallBeforeInitialize', internalType: 'bool', type: 'bool' },
          { name: 'shouldCallAfterInitialize', internalType: 'bool', type: 'bool' },
          { name: 'shouldCallComputeDynamicSwapFee', internalType: 'bool', type: 'bool' },
          { name: 'shouldCallBeforeSwap', internalType: 'bool', type: 'bool' },
          { name: 'shouldCallAfterSwap', internalType: 'bool', type: 'bool' },
          { name: 'shouldCallBeforeAddLiquidity', internalType: 'bool', type: 'bool' },
          { name: 'shouldCallAfterAddLiquidity', internalType: 'bool', type: 'bool' },
          { name: 'shouldCallBeforeRemoveLiquidity', internalType: 'bool', type: 'bool' },
          { name: 'shouldCallAfterRemoveLiquidity', internalType: 'bool', type: 'bool' },
        ],
      },
    ],
    stateMutability: 'view',
  },
] as const

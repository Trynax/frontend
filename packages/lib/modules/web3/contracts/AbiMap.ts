import { FeeDistributorStaticAbi } from './abi/FeeDistributorStaticAbi'
import { LiquidityGaugeAbi } from './abi/LiquidityGaugeAbi'
import { GaugeWorkingBalanceHelperAbi } from './abi/GaugeWorkingBalanceHelperAbi'
import { OmniVotingEscrowAbi } from './abi/OmniVotingEscrowAbi'
import { GaugeControllerAbi } from './abi/GaugeControllerAbi'
import { DelegateRegistryAbi } from './abi/DelegateRegistryAbi'
import {
  balancerMinterAbi,
  balancerV2GaugeV5Abi,
  feeDistributorAbi,
  veBalAbi,
  veDelegationProxyAbi,
} from './abi/generated'
import { VeDelegationProxyL2Abi } from './abi/veDelegationProxyL2'
import { LiquidityGaugeV5Abi } from './abi/LiquidityGaugeV5Abi'
import { permit2Abi } from '@frontier-fi/sdk'
import { merklClaimsAbi } from './abi/merklClaimsAbi'

export const AbiMap = {
  'balancer.gaugeV5': balancerV2GaugeV5Abi,
  'balancer.minter': balancerMinterAbi,
  'balancer.feeDistributorStatic': FeeDistributorStaticAbi,
  'balancer.gaugeWorkingBalanceHelperAbi': GaugeWorkingBalanceHelperAbi,
  'balancer.feeDistributor': feeDistributorAbi,
  'balancer.veDelegationProxy': veDelegationProxyAbi,
  'balancer.veDelegationProxyL2': VeDelegationProxyL2Abi,
  'balancer.veBAL': veBalAbi,
  'balancer.LiquidityGauge': LiquidityGaugeAbi,
  'balancer.omniVotingEscrowAbi': OmniVotingEscrowAbi,
  'balancer.gaugeControllerAbi': GaugeControllerAbi,
  'balancer.liquidityGaugeV5Abi': LiquidityGaugeV5Abi,
  'snapshot.delegateRegistry': DelegateRegistryAbi,
  permit2: permit2Abi,
  'merkl.claims': merklClaimsAbi,
}

export type AbiMapType = keyof typeof AbiMap | undefined

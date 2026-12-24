import type { NetworkConfig, TokenConfig } from '@oasisprotocol/privana-sdk'
import {
  createPublicClient,
  encodeFunctionData,
  erc20Abi,
  http,
  isAddressEqual,
  parseAbi,
  parseTransaction,
  recoverTransactionAddress,
  zeroAddress,
  type Address,
  type Hex,
  type TransactionSerializedLegacy,
} from 'viem'
import { base, baseSepolia } from 'viem/chains'
import { estimateL1Fee } from 'viem/op-stack'
import { APP_CHAINS } from '@/config/chains'

const abi = parseAbi([
  'function requestEmergencyWithdraw(bytes32 tokenId, address toAddress, uint256 version) returns (bytes32)',
  'function executeEmergencyWithdraw(address beneficiary, bytes32 tokenId, uint256 version, uint64 sourceChainNonce, uint256 amount, uint256 gasPrice) returns (bytes)',
])

export function withdrawalAmounts(
  native: boolean,
  original: bigint,
  balance: bigint,
  gasBalance: bigint,
  fee: bigint,
) {
  const available = native ? balance - fee : balance
  const amount = available <= 0n ? 0n : available < original ? available : original
  return { amount, shortfall: !native && fee > gasBalance ? fee - gasBalance : 0n }
}

export async function previewWithdrawal(
  network: NetworkConfig,
  token: TokenConfig,
  owner: Address,
  intake: Address,
  original: bigint,
) {
  const chain = APP_CHAINS.find(c => c.id === token.chainId)
  const sapphire = APP_CHAINS.find(c => c.id === network.chainId)
  if (!chain || !sapphire) throw new Error('Unsupported chain')
  const source = createPublicClient({ chain, transport: http() })
  const vault = createPublicClient({ chain: sapphire, transport: http() })
  const native = token.contract === zeroAddress
  // Match EVMSignerAndVerifier's fixed limits for emergency transfers.
  const gas = native ? 50000n : 100000n
  const request = {
    address: network.accountingContract,
    abi,
    functionName: 'requestEmergencyWithdraw',
    args: [token.id, owner, 0n],
    account: owner,
  } as const
  const [requestGas, rosePrice, gasPrice, gasBalance, tokenBalance, nonce, confirmedNonce] =
    await Promise.all([
      vault.estimateContractGas(request),
      vault.getGasPrice(),
      source.getGasPrice(),
      source.getBalance({ address: intake }),
      native
        ? null
        : source.readContract({
            address: token.contract,
            abi: erc20Abi,
            functionName: 'balanceOf',
            args: [intake],
          }),
      source.getTransactionCount({ address: intake, blockTag: 'pending' }),
      source.getTransactionCount({ address: intake, blockTag: 'latest' }),
    ])
  if (nonce !== confirmedNonce) throw new Error('Deposit address has a pending transaction')
  const balance = tokenBalance ?? gasBalance
  const to = native ? owner : token.contract
  const dataFor = (amount: bigint) =>
    native ? '0x' : encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [owner, amount] })
  const l1 =
    chain.id === base.id || chain.id === baseSepolia.id
      ? await estimateL1Fee(source, {
          account: intake,
          to,
          gas,
          nonce,
          value: native ? balance : 0n,
          data: dataFor(original),
          maxFeePerGas: gasPrice,
        })
      : 0n
  const fee = gas * gasPrice + l1
  const { amount, shortfall } = withdrawalAmounts(native, original, balance, gasBalance, fee)
  const value = native ? amount : 0n
  const data = dataFor(amount)
  return {
    chain,
    sapphire,
    request,
    owner,
    intake,
    amount,
    shortfall,
    fee,
    rose: requestGas * rosePrice,
    balance,
    async execute(hash: Hex) {
      const receipt = await vault.waitForTransactionReceipt({ hash, confirmations: 2 })
      if (receipt.status !== 'success') throw new Error('Request reverted')
      const { result } = await vault.simulateContract({
        address: network.accountingContract,
        abi,
        functionName: 'executeEmergencyWithdraw',
        args: [owner, token.id, 0n, BigInt(nonce), amount, gasPrice],
      })
      // A newer request can replace the destination in this contract slot.
      const tx = parseTransaction(result)
      if (
        tx.type !== 'legacy' ||
        !tx.to ||
        !isAddressEqual(tx.to, to) ||
        tx.chainId !== chain.id ||
        tx.nonce !== nonce ||
        (tx.value ?? 0n) !== value ||
        (tx.data ?? '0x') !== data ||
        tx.gas !== gas ||
        tx.gasPrice !== gasPrice ||
        !isAddressEqual(
          await recoverTransactionAddress({ serializedTransaction: result as TransactionSerializedLegacy }),
          intake,
        )
      )
        throw new Error('Unexpected signed transfer')
      await source.call({ account: intake, to, data, value, gas, gasPrice }).then(res => {
        if (!native && res.data && res.data !== '0x' && BigInt(res.data) === 0n)
          throw new Error('Token transfer refused')
      })
      const sent = await source.sendRawTransaction({ serializedTransaction: result })
      return sent
    },
    wait: (hash: Hex) => source.waitForTransactionReceipt({ hash }),
  }
}

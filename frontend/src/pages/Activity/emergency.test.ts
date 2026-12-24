import { describe, expect, it, vi } from 'vitest'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { encodeFunctionData, erc20Abi, zeroAddress, type Address } from 'viem'
import { previewWithdrawal, withdrawalAmounts } from './emergency'

const rpc = vi.hoisted(() => ({
  estimateContractGas: vi.fn(async () => 50000n),
  getGasPrice: vi.fn(async () => 2n),
  readContract: vi.fn(async () => 9n),
  getBalance: vi.fn(async () => 120000n),
  getTransactionCount: vi.fn(async () => 0),
  waitForTransactionReceipt: vi.fn(async () => ({ status: 'success' })),
  simulateContract: vi.fn(),
  call: vi.fn(async () => ({ data: '0x' })),
  sendRawTransaction: vi.fn(async () => '0xab'),
}))
vi.mock('viem', async original => ({
  ...(await original<typeof import('viem')>()),
  createPublicClient: () => rpc,
}))

describe('emergency withdrawal', () => {
  it('reserves native gas and never exceeds the original transfer', () => {
    expect(withdrawalAmounts(true, 10n, 9n, 9n, 2n)).toEqual({ amount: 7n, shortfall: 0n })
    expect(withdrawalAmounts(true, 10n, 2n, 2n, 2n).amount).toBe(0n)
    expect(withdrawalAmounts(true, 10n, 100n, 100n, 2n).amount).toBe(10n)
  })
  it('only asks for missing native gas for an ERC20', () => {
    expect(withdrawalAmounts(false, 10n, 7n, 3n, 5n)).toEqual({ amount: 7n, shortfall: 2n })
    expect(withdrawalAmounts(false, 10n, 7n, 6n, 5n).shortfall).toBe(0n)
  })
  const owner = '0x1111111111111111111111111111111111111111'
  const intake = privateKeyToAccount(generatePrivateKey())
  const network = { chainId: 23295, accountingContract: owner, name: 'testnet', apiUrl: '' } as const
  const token = {
    id: '0x1234',
    symbol: 'ETH',
    name: 'Ether',
    contract: zeroAddress,
    chainId: 11155111,
    decimals: 18,
  } as const
  async function prepare(to: Address) {
    const q = await previewWithdrawal(network, token, owner, intake.address, 120000n)
    const result = await intake.signTransaction({
      type: 'legacy',
      to,
      value: 20000n,
      nonce: 0,
      gas: 50000n,
      gasPrice: 2n,
      chainId: token.chainId,
    })
    rpc.simulateContract.mockResolvedValueOnce({ result })
    return q
  }
  it('waits one more Sapphire block and broadcasts the reviewed transfer', async () => {
    const q = await prepare(owner)
    await expect(q.execute('0x01')).resolves.toBe('0xab')
    expect(rpc.waitForTransactionReceipt).toHaveBeenCalledWith({ hash: '0x01', confirmations: 2 })
    expect(rpc.sendRawTransaction).toHaveBeenCalledOnce()
  })
  it('checks a token transfer against the live balance and destination', async () => {
    const contract = '0x2222222222222222222222222222222222222222'
    rpc.getBalance.mockResolvedValueOnce(200000n)
    const q = await previewWithdrawal(network, { ...token, contract }, owner, intake.address, 20n)
    expect(q.amount).toBe(9n)
    const result = await intake.signTransaction({
      type: 'legacy',
      to: contract,
      nonce: 0,
      gas: 100000n,
      gasPrice: 2n,
      chainId: token.chainId,
      data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [owner, 9n] }),
    })
    rpc.simulateContract.mockResolvedValueOnce({ result })
    await expect(q.execute('0x03')).resolves.toBe('0xab')
  })
  it('does not broadcast a different destination after a replaced request', async () => {
    rpc.sendRawTransaction.mockClear()
    const q = await prepare(intake.address)
    await expect(q.execute('0x02')).rejects.toThrow('Unexpected signed transfer')
    expect(rpc.sendRawTransaction).not.toHaveBeenCalled()
  })
})
